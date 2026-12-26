import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {store} from '../store.mjs';
import {deployment,standard} from '../deployment.mjs';
import {validateLibrary,libraryAdmin} from '../library-admin.mjs';
import {markPoints} from '../scoring/pipeline.mjs';
import {application} from '../server.mjs';
import {setup,makeDir,pass,classic,base,reply,result,secret,details} from './model-fixture.mjs';

const seed=()=>({schema:1,scope:'national-math',papers:[{id:'p',title:'自拟测试',questions:[
  {n:1,answer:'A',max:5},{n:2,answer:'CA',max:6,multi:true,topic:'数列'}]}]});
const csv='卷号,卷名,题号,答案,满分,漏选分,考点,题干\r\np,"测试,卷",1,A,5,,向量,\r\np,"测试,卷",2,AD,6,2,,';
const publish=async(admin,revision,data)=>{
  const input={data,name:'自拟库',revision};
  const q=await admin('library',{...input,op:'preview'});
  return admin('library',{...input,op:'publish',checksum:q.checksum});
};

test('1.3.6 新库网页快速接入不出网，自动分配，重启保留设置，旧配置不能被覆盖',async t=>{
  const path=join(makeDir(t),'paper.sqlite');
  let code,calls=0;
  async function open(){
    const server=application({env:{},path,onSetup:c=>code=c,transport:async(url,o)=>{
      assert.equal(url,details.url);assert.equal(o.headers.Authorization,'Bearer '+secret);
      calls++;return reply(result);
    }});
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const origin='http://127.0.0.1:'+server.address().port;
    let cookie='';
    const api=async(part,b,status=200)=>{
      const r=await fetch(origin+'/api/'+part,{method:b?'POST':'GET',body:b?JSON.stringify(b):undefined,headers:{origin,cookie,'Content-Type':'application/json'}});
      cookie=r.headers.get('set-cookie')?.split(';')[0]??cookie;
      const data=await r.json();assert.equal(r.status,status,JSON.stringify(data));return data;
    };
    return {api,close:()=>new Promise(r=>server.close(r))};
  }
  const login={name:'admin',password:pass};
  let h=await open();
  try{
    await h.api('setup',{...login,code,mode:'personal',quota:false,redeem:false});
    const config={url:details.url,model:'vision-test',key:secret,multi:true};
    await h.api(base+'quick-setup',{...config,model:' '},400);
    await h.api(base+'quick-setup',{...config,key:' '},400);
    assert.equal((await h.api(base+'models')).providers.length,0);
    await h.api(base+'quick-setup',config);
    await h.api(base+'quick-setup',config,409);
    assert.equal(calls,0);
    const state=await h.api(base+'deploy');
    assert(state.health.online);assert.equal(state.health.models,1);assert(!JSON.stringify(state).includes(secret));
    assert.deepEqual((await h.api('me')).costs,{local:0,quick:0,detail:0});
  }finally{await h.close();}
  h=await open();
  try{
    await h.api('login',login);
    const q=(await h.api('model-offers?pages=1'))['classic-quick'];
    await h.api('mark',{...classic(),cost:0,consent:q.consent});
    assert.equal(calls,1);
    assert(!JSON.stringify(await h.api(base+'models')).includes(secret));
  }finally{await h.close();}
  assert(!readFileSync(path).includes(Buffer.from(secret)));
});
test('1.3.6 超级管理员独享部署、导入和维护，普通管理员无法读取题库',async t=>{
  const {client,admin}=await setup(t);
  const u=client(),login={name:'pupil',password:pass};
  const {id}=await u('signup',login);
  for(const role of ['user','admin']){
    if(role==='admin'){await admin('manage',{op:'role',id,role});await u('login',login);}
    for(const name of ['deploy','library']){
      await u(base+name,undefined,403);await u(base+name,{op:'backup'},403);
    }
    await u(base+'quick-setup',{},403);
  }
});
test('1.3.6 站点设置、版本冲突、服务端功能开关、维护和恢复，不发生计费',async t=>{
  const {api,admin,offer,calls}=await setup(t);
  const cfg=await admin('deploy');
  const update=(config,revision=0,status=200)=>admin('deploy',{op:'settings',revision,config:{...cfg.settings,...config}},status);
  await update({maxPages:9},0,400);
  await update({maxPages:1,points:false,detail:false,site:'我的练习'});
  await update({},0,409);
  const b={...classic(),consent:(await offer()).consent};
  await api('mark',{...b,pages:[...b.pages,...b.pages]},400);
  await api('mark',{...b,engine:'points'},403);
  await api('mark',{...b,mode:'detail'},403);
  await update({maintenance:true},1);
  await api('mark',b,503);
  assert.equal(calls.length,0);assert.equal((await api('me')).user.balance,30);
  const prev=(await admin('deploy')).history[0];
  await admin('deploy',{op:'restore',id:prev.id,revision:2});
  const me=await api('me');assert.equal(me.site.site,'我的练习');assert(!me.site.maintenance);
  await admin('deploy',{op:'reset',revision:3});
  assert.equal((await api('me')).site.maxPages,8);
});
test('1.3.6 维护时结束单个在途任务，迟到回执计费，仅退一次点',async t=>{
  const sent=Promise.withResolvers(),end=Promise.withResolvers();
  const h=await setup(t,()=>{sent.resolve();return end.promise;});
  const b={...classic(),consent:(await h.offer()).consent};
  const resultPromise=h.api('mark',b,409);
  await sent.promise;
  const cancel={op:'cancel',uid:1,rid:b.rid};
  try{
    assert.equal((await h.admin('deploy')).jobs.length,1);
    await h.admin('deploy',cancel);await h.admin('deploy',cancel,409);
  }finally{end.resolve(reply(result,{cost:0.1,currency:'CNY'}));}
  await resultPromise;
  assert.equal((await h.api('me')).user.balance,30);
  assert.equal((await h.admin('costs')).summary.actual,100000);
});
test('1.3.6 CSV 预览、手工修订、旧报价拦截、版本回滚与停用，原报告不变',async t=>{
  const {admin,api}=await setup(t);
  const b={csv:true,text:csv,revision:0,name:'测试卷'};
  const q=await admin('library',{...b,op:'preview'});
  assert.equal(q.summary.keys,2);assert.equal((await api('me')).papers.length,0);
  await admin('library',{...b,op:'publish',checksum:'wrong'},409);
  const {id}=await admin('library',{...b,op:'publish',checksum:q.checksum});
  const me=await api('me');
  assert.equal(me.papers[0].title,'测试,卷');assert(!JSON.stringify(me.papers).includes('AD'));
  const task=()=>({subject:'math',mode:'local',rid:randomUUID(),title:'测验',choices:{2:'A'},libraryRevision:me.libraryRevision,paperId:'p'});
  const first=task();await api('local',first);
  const data=(await admin('library')).data;data.papers[0].questions[1].answer='BC';
  await publish(admin,1,data);await api('local',task(),409);
  const current=task();current.libraryRevision=(await api('me')).libraryRevision;await api('local',current);
  const score=async x=>(await api('report?rid='+x.rid)).result.summary.score;
  assert.equal(await score(first),2);assert.equal(await score(current),0);
  await admin('library',{op:'activate',revision:2,id});
  assert.equal((await admin('library')).data.papers[0].questions[1].answer,'AD');
  await admin('library',{op:'activate',revision:3,id:-1});
  assert.equal((await api('me')).papers.length,0);assert.equal(await score(first),2);
});
test('1.3.6 旧格式、重复题号、冲突答案与评分点校验',()=>{
  assert.equal(validateLibrary(seed()).warnings.length,1);
  for(const mod of [{n:2},{answer:'AA'},{answer:'Z'},{answer:'A',partial:1},{max:0},{answer:'AC'},{rubric:{}}]){
    const data=seed();Object.assign(data.papers[0].questions[0],mod);assert.throws(()=>validateLibrary(data));
  }
  const x=seed();x.papers.push(x.papers[0]);assert.throws(()=>validateLibrary(x),/重复/);
});
test('1.3.6 仅题干和满分一致的已审核规则进入按点评分，冲突保留待核',async()=>{
  const {question,answer,rule,judgment}=JSON.parse(readFileSync(new URL('fixtures/extrema.json',import.meta.url))).units[0];
  const data=seed();const row={n:2,max:6,stem:question.stem,rubric:{...rule,grade:'A',status:'reviewed'}};
  data.papers[0].questions[1]=row;
  const paper=validateLibrary(data).data.papers[0];
  const stages=[];
  async function grade(stem){
    const mark=async({stage})=>{
      stages.push(stage);
      if(stage==='read')return {items:[{...question,stem,status:'complete',lines:answer.lines}]};
      const paths=structuredClone(judgment.paths);paths[0].firstError='B';
      return {items:[{id:'u1',paths}]};
    };
    return markPoints({mark,mode:'quick',pages:classic().pages,reference:{paper}});
  }
  const a=await grade(row.stem);assert.equal(a.report.summary.score,3);
  assert.equal(a.report.basis,'知识库审核规则');assert.deepEqual(stages,['read','judge']);
  assert.equal((await grade('相同题号，改编题干')).report.summary.pending,1);
  row.rubric.grade='C';assert.throws(()=>validateLibrary(data));
  row.rubric.grade='S';row.max=5;assert.throws(()=>validateLibrary(data));
});
test('1.3.6 旧库升级与异常题库隔离、在线快照、定时保留及恢复校验',t=>{
  const dir=makeDir(t),path=join(dir,'paper.sqlite');
  store(path,pass).close();
  const old=new DatabaseSync(path);
  old.exec('DROP TABLE deployment;DROP TABLE knowledge_versions;DROP TABLE setting_revisions;DELETE FROM schema_migrations WHERE version>=136');old.close();
  writeFileSync(join(dir,'national.json'),'{');
  const db=store(path,pass);
  try{
  const kb=libraryAdmin(db,path);assert(kb.view().issue);assert.equal(kb.select({}),null);
  const actor=db.user(1),svc=deployment(db,path,{},kb);
  svc.change(actor,{op:'settings',revision:0,config:{...standard,backupDays:1,keep:1}});
  svc.change(actor,{op:'backup'});
  svc.tick();svc.tick(Date.now()+2*86400000);
  const files=readdirSync(join(dir,'backups'));
  assert(files.some(x=>x.includes('pre136')));
  assert.equal(files.filter(x=>x.includes('-auto-')).length,1);
  const name=files.find(x=>x.includes('-manual-'));
  svc.change(actor,{op:'verify',name});
  assert.throws(()=>svc.change(actor,{op:'verify',name:'../paper.sqlite'}));
  writeFileSync(join(dir,'national.json'),JSON.stringify(seed()));
  svc.change(actor,{op:'settings',revision:1,config:standard});
  kb.change(actor.id,{op:'activate',id:0,revision:0});
  assert.equal(kb.catalog.length,1);
  }finally{db.close();}
});

test('1.3.6 知识库离线对照要求同题四组，未判和未知费用单独统计',async()=>{
  const {compareLibrary}=await import('../tools/library-evaluate.mjs');
  const x={id:'q1',max:5,choice:true,expected:5,A:{score:null},B:{score:0},C:{score:5,yuan:0},D:{score:5,tokens:7}};
  const r=compareLibrary([x]);
  assert.equal(r.A.coverage,0);assert.equal(r.A.mae,null);assert.equal(r.A.yuan.mean,null);
  assert.equal(r.B.severeRate,1);assert.equal(r.C.yuan.mean,0);assert.equal(r.D.tokens.mean,7);
  assert.throws(()=>compareLibrary([x,x]));assert.throws(()=>compareLibrary([{...x,D:null}]));
});
