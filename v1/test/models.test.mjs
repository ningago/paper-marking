import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,writeFileSync,renameSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {store} from '../store.mjs';
import {backupOffline,restoreOffline} from '../tools/admin.mjs';
import {modelManager} from '../model-manager.mjs';
import {checks,inspect,summarizeTest} from '../model-checks.mjs';
import {webURL} from '../model-transport.mjs';
import {pass,secret,base,details,info,data,classic,plan,result,reply,makeDir,setup} from './model-fixture.mjs';
test('1.3.1 服务商地址、密钥边界、模型发现、学生与管理员权限',async t=>{
  const {admin,client,calls,pid}=await setup(t,()=>Response.json({data:[{id:'math'},{id:'math'},{id:'sk-invalid'},{id:secret}]}));
  for(const url of ['http://public.test','https://127.0.0.1','https://[::1]','https://localhost','https://foo:bar@public.test','https://a.example.test/?key=test'])
    assert.throws(()=>webURL(url));
  await admin('providers',{...details,list:'https://elsewhere.test/models'},400);
  await admin('providers/'+pid,{...details,key:'',url:'https://api.example.test/v2'},400,'PATCH');
  await admin('providers/'+pid+'/discover',{},400);assert.equal(calls.length,0);
  assert.deepEqual(await admin('providers/'+pid+'/discover',{confirm:true}),['math']);
  assert.equal(calls[0].key,'Bearer '+secret);
  const u=client(),login={name:'student',password:pass};
  const {id}=await u('signup',login);
  await u(base+'models',undefined,403);await u(base+'models',{},403);
  await admin('manage',{op:'role',id,role:'admin'});await u('login',login);
  assert.equal((await u(base+'models')).providers[0].url,undefined);
  await u(base+'providers/1/credential',{key:'forbidden'},403);
  await u(base+'models/1/test',{level:'T1',confirm:true,version:1},403);
  for(const path of ['models','audit','model-usage'])assert(!JSON.stringify(await admin(path)).includes(secret));
  assert.equal(calls.length,1);
});
test('1.3.1 切换前重新确认接收方，旧报价不扣点，记录实际模型及用量',async t=>{
  const {admin,api,offer,calls,route,pid}=await setup(t,()=>reply(result,{total_tokens:42,prompt_tokens:40,completion_tokens:2,secret}));
  const old=await offer(),job=classic();
  const {id}=await admin('models',{...info,pid,model:'text',images:false,multi:false});
  await admin('model-routes',{main:id},409,'PUT');
  await admin('models/'+id,{...info,model:'vision-b',maxTokens:2048,reasoning:'low'},200,'PATCH');
  await route({main:id});
  await api('mark',{...job,consent:old.consent},409);
  assert.equal(calls.length,0);
  const consent=(await offer()).consent;
  await api('mark',{...job,consent});await api('mark',{...job,consent});
  assert.equal(calls.length,1);
  assert.equal(calls[0].body.model,'vision-b');assert.equal(calls[0].body.max_tokens,2048);
  assert.equal(calls[0].body.reasoning_effort,'low');
  const report=await api('report?rid='+job.rid);
  assert.equal(report.models[0].model,'vision-b');
  assert.equal((await api('me')).user.balance,29);
  const log=await admin('model-usage');
  assert.equal(log.groups[0].input,40);assert.equal(log.groups[0].formatErrors,0);
  assert.equal(log.groups[0].cost,null);assert.equal(log.groups[0].known,0);
  assert(!JSON.stringify(log).includes(secret));assert(!JSON.stringify(log).includes(data));
});
test('1.3.1 逐题任务冻结旧配置，失败后用户手动切换备用服务，一次结算',async t=>{
  const {admin,api,calls,route,id}=await setup(t,(_,n)=>n===1?new Response(null,{status:500}):reply({items:[{id:'q9',max:6,key:'ACD'}]}));
  const {id:pid}=await admin('providers',{...details,name:'备用服务',url:'https://spare.test/chat',list:''});
  const {id:spare}=await admin('models',{...info,pid,model:'fallback'});
  await route({backup:{rules:spare}});
  const b=plan();
  const preview=await api('batch',{...b,action:'preview'});
  const p=await api('batch',{...b,consent:preview.consent});
  await admin('models/'+id,{...info,model:'new-model'},200,'PATCH');
  await route({main:spare});
  const step=state=>api('batch',{rid:b.rid,action:'step',step:state.step});
  const partial=await step(p);
  assert.equal(calls[0].body.model,'vision-a');assert.equal(partial.status,'partial');
  assert.equal(calls.length,1);assert.match(partial.backup.destinations[0],/spare.test/);
  const resume={rid:b.rid,step:partial.step,action:'resume'};
  await api('batch',{...resume,consent:'stale'},409);
  const retry=await api('batch',{...resume,consent:partial.backup.consent});
  assert.equal((await step(retry)).status,'done');assert.equal(calls[1].body.model,'fallback');
  assert.equal((await api('me')).user.balance,29);
  assert.deepEqual((await api('report?rid='+b.rid)).models.map(x=>x.model),['vision-a','fallback']);
});
test('1.3.1 连续异常暂停，不自动重试，鉴权失败可人工解除',async t=>{
  const {admin,api,calls,offer,id}=await setup(t,(_,n)=>new Response('private error',{status:n<4?503:401}));
  const consent=(await offer()).consent;
  for(let i=0;i<3;i++)await api('mark',{...classic(),consent},502);
  await api('mark',{...classic(),consent},503);
  assert.equal(calls.length,3);
  assert.equal((await admin('models')).models[0].health.paused,true);
  await admin('models/'+id+'/restore',{});
  await api('mark',{...classic(),consent},502);
  assert.equal((await admin('models')).models[0].health.blocked,-1);
  assert.equal((await api('me')).user.balance,30);
  assert(!JSON.stringify(await admin('model-usage')).includes('private error'));
});
test('1.3.1 能力测试逐级确认、材料隔离、T2/T3 验证与计费',async t=>{
  const {admin,id,calls}=await setup(t,(_,n)=>reply([null,{ok:true},{'1A':'a_2=sqrt(17)/5','1B':'f(x)=x^3-8x','2A':'log_2(32)=5','2B':'sin(pi/6)<3/4'},result][n],
    {total_tokens:100,cost:0.015,currency:'CNY'}));
  const testUrl='models/'+id+'/test';
  const version=(await admin('models')).models[0].version;
  assert((await admin(testUrl,{version,level:'T0'})).pass);
  await admin(testUrl,{version,level:'T1'},400);
  await admin(testUrl,{version:99,level:'T2',confirm:true},409);
  assert.equal(calls.length,0);
  for(const level of ['T1','T2','T3'])assert((await admin(testUrl,{version,level,confirm:true})).pass);
  assert.equal(calls[1].body.messages[1].content.filter(x=>x.type==='image_url').length,2);
  assert.equal((await admin('model-tests')).length,4);
  assert.equal((await admin('model-usage')).groups[0].purpose,'test');
  assert.equal((await admin('model-usage')).groups[0].known,3);
  const rows=await admin('model-samples?level=T4&size=20');
  assert.equal(rows.length,20);assert(!JSON.stringify(rows).includes('expected'));
});

test('1.3.1 T4 内置五十份模拟答卷，复用评分点证据和评测指标',()=>{
  const jobs=checks('T4',50);
  const rows=jobs.map(job=>{
    const {sample,arm}=job;
    const path=sample.unit.judgment?.paths[0];
    const item=arm==='points'?{firstError:path.firstError,marks:path.marks.map(m=>[m.id,m.level,m.evidence.map(x=>+x.line.slice(1)),m.reason])}:
      {score:sample.expected.score,evidence:'学生作答',reason:'按细则判定',max:sample.unit.question.max};
    return inspect('T4',job,[{k:1,...item}]);
  });
  const stats=summarizeTest('T4',rows,50);
  assert.equal(stats.meanAbsoluteError,0);assert.equal(stats.correct,stats.points);
  assert.equal(stats.exact,stats.expectedScores);assert.equal(stats.samples,50);assert.equal(stats.pass,true);
  assert.equal(summarizeTest('T4',[inspect('T4',jobs[0],[])],1).pass,false);
});
test('1.3.1 取消多题评测阻止后续请求，未返回用量不伪造费用',async t=>{
  const sent=Promise.withResolvers(),done=Promise.withResolvers();
  const {admin,calls,id}=await setup(t,()=>{sent.resolve();return done.promise;});
  const version=(await admin('models')).models[0].version;
  const wait=admin('models/'+id+'/test',{version,level:'T4',size:5,confirm:true});
  await sent.promise;
  await admin('models/'+id+'/cancel',{});
  done.resolve(reply([]));const r=await wait;
  assert.equal(r.error,'cancelled');assert.equal(r.pass,false);
  assert.equal(calls.length,1);assert.equal((await admin('model-usage')).groups[0].cost,null);
});
test('1.3.1 加密保存、停机备份恢复、主密钥丢失时保持离线',t=>{
  const dir=makeDir(t),path=join(dir,'paper.sqlite');
  const keyFile=join(dir,'secrets','models.key');
  const open=()=>{
    const db=store(path,pass);
    const models=modelManager(db,{path,env:{}});
    const admin=(op,method='GET',b)=>models.admin(db.user(1),method,op,new URLSearchParams(),b);
    return {db,models,admin};
  };
  let h=open();
  const {id:pid}=h.admin('providers','POST',details);
  const {id}=h.admin('models','POST',{...info,pid});
  h.admin('model-routes','PUT',{main:id});
  assert(h.models.online());h.db.close();
  const file=backupOffline(path);
  assert(!readFileSync(file).includes(Buffer.from(secret)));
  assert(!readFileSync(file).includes(readFileSync(keyFile)));
  restoreOffline(path,file);
  h=open();assert(!h.models.online());
  assert(h.admin('providers').providers[0].pending);
  h.admin('providers/'+pid+'/confirm','POST',{});
  assert(h.models.online());h.db.close();
  renameSync(keyFile,keyFile+'.lost');
  h=open();
  try{
    assert(!h.models.online());
    h.admin('providers/'+pid+'/credential','POST',{key:randomUUID()});assert(h.models.online());
  }finally{h.db.close();}
});
test('1.3.1 本地文件配置只读，重排模型列表不改变分阶段的选择',t=>{
  const dir=makeDir(t),path=join(dir,'paper.sqlite'),file=join(dir,'models.txt');
  const env={GPT_CONFIG:file,MARK_MODEL:'gpt-primary'};
  const open=()=>{
    const db=store(path,pass),service=modelManager(db,{path,env});
    return {db,admin:(part,method='GET',b)=>service.admin(db.user(1),method,part,new URLSearchParams(),b)};
  };
  const write=names=>writeFileSync(file,'BASE_URL=https://www.airelay.pro\nsk-'+secret+'\ngpt-primary\n'+names);
  write('gpt-other\ngpt-third');
  let h=open();
  const {models}=h.admin('models');assert.equal(models.length,3);
  h.admin('model-routes','PUT',{main:models[0].id,overrides:{judge:models[1].id}});
  assert.throws(()=>h.admin('models/1','PATCH',info),/只读/);h.db.close();
  write('gpt-third\ngpt-other');
  h=open();
  try{
    const view=h.admin('models');
    assert.equal(view.models.find(m=>m.id===view.routes.overrides.judge).model,'gpt-other');
    assert(!JSON.stringify(view).includes(secret));
  }finally{h.db.close();}
});
test('1.3.1 旧版 130 快照升级保留用量和用户，重复启动不重复迁移',t=>{
  const dir=makeDir(t),path=join(dir,'old.sqlite');
  const seed=store(path,pass);seed.close();
  const db=new DatabaseSync(path);
  db.exec(`DELETE FROM schema_migrations WHERE version>=131;
    DROP TABLE api_costs; DROP TABLE model_prices; DROP TABLE cost_policy;
    DROP TABLE model_capabilities; DROP TABLE model_tests; DROP TABLE model_health; DROP TABLE job_model_snapshots;
    DROP TABLE model_routes; DROP TABLE model_versions; DROP TABLE models;
    DROP TABLE model_credentials; DROP TABLE model_providers; DROP TABLE api_usage;
    CREATE TABLE api_usage(id INTEGER PRIMARY KEY,uid INTEGER,rid TEXT,stage TEXT,ts INTEGER,tokens INTEGER,cost REAL,unit TEXT,model TEXT);
    INSERT INTO api_usage VALUES(1,1,'old','classic',0,100,NULL,NULL,'old-model');`);db.close();
  for(let i=0;i<2;i++){
    const next=store(path,pass);
    assert.equal(next.login('admin',pass),1);
    assert.equal(next.storage.get('SELECT tokens FROM api_usage WHERE id=1').tokens,100);next.close();
  }
  assert.equal(readdirSync(join(dir,'backups')).filter(x=>x.includes('pre131')).length,1);
});


test('1.3.1 按评分点详批分四阶段调用，只有识别模型收到原图',async t=>{
  const {question,rule,answer,judgment}=JSON.parse(readFileSync(new URL('fixtures/extrema.json',import.meta.url))).units[0];
  judgment.paths[0].firstError='B';
  const responses=[
    [{...question,status:'complete',lines:answer.lines}],
    [{id:'u1',max:6,source:'attached',points:rule.points,paths:rule.paths}],
    [{id:'u1',paths:judgment.paths,equivalent:'等价解法',advice:'补算端点'}],
    [{id:'u1',solution:'比较端点与顶点。'}]
  ];
  const {admin,api,pid,route,calls}=await setup(t,(_,n)=>reply({items:responses[n-1]}));
  const textModel=async model=>(await admin('models',{pid,model,name:model})).id;
  await route({overrides:{rules:await textModel('rules'),judge:await textModel('judge'),explain:await textModel('solution')}});
  const {consent}=(await api('model-offers?pages=1'))['points-detail'];
  const b={...classic(),mode:'detail',engine:'points',cost:3,consent};
  await api('mark',b);
  assert.deepEqual(calls.map(x=>x.body.model),['vision-a','rules','judge','solution']);
  assert.deepEqual(calls.map(x=>JSON.stringify(x.body).includes(data)),[true,false,false,false]);
  assert.equal((await api('report?rid='+b.rid)).result.summary.score,3);
  assert.equal((await api('me')).user.balance,27);
});
test('1.3.1 仅手动选择备用整题模型，超时后保留未知状态并退回点数',async t=>{
  const {admin,api,calls,offer,route,pid}=await setup(t,(_,n)=>{
    if(n===1)throw new DOMException('timeout','TimeoutError');
    return reply(result);
  });
  const {id}=await admin('models',{...info,pid,model:'fallback'});
  await route({backup:{quick:id}});
  const q=await offer();
  await api('mark',{...classic(),consent:q.consent},502);
  assert.equal(calls.length,1);
  assert.equal((await admin('model-usage')).recent[0].status,'unknown');
  await api('mark',{...classic(),alternate:true,consent:q.consent},409);
  await api('mark',{...classic(),alternate:true,consent:q.alternate.consent});
  assert.equal(calls[1].body.model,'fallback');assert.equal((await api('me')).user.balance,29);
});
test('1.3.1 模型停用、重新启用和归档，失败测试不会误报可用',async t=>{
  const {admin,api,id,pid,offer}=await setup(t,()=>reply({}));
  await admin('models/'+id+'/toggle',{});assert.equal((await api('me')).online,false);
  await admin('models/'+id+'/toggle',{});assert((await offer()).ready);
  const version=(await admin('models')).models[0].version;
  assert.equal((await admin('models/'+id+'/test',{version,level:'T3',confirm:true})).pass,false);
  assert.equal((await offer()).ready,false);
  await admin('models/'+id,{...info,maxTokens:2048},200,'PATCH');
  assert((await offer()).ready);
  await admin('providers/'+pid,{},200,'DELETE');
  assert.equal((await api('me')).online,false);assert.equal((await admin('providers')).providers.length,0);
});


test('1.3.1 旧批次升级后明确确认接收方才能继续，不重复预留',async t=>{
  const {batches}=await import('../batches.mjs');
  const dir=makeDir(t),path=join(dir,'old-batch.sqlite'),b=plan();
  const slots={available:()=>true,take(){},release(){}};
  let db=store(path,pass),svc=batches(db,()=>assert.fail(),slots);
  db.redeem(1,db.issue(1,5,1,1)[0]);
  await svc.run(1,b);svc.stop();db.close();
  let calls=0;
  db=store(path,pass);
  const models=modelManager(db,{path,env:{MARK_MODEL:'text',MARK_KEY:secret,MARK_URL:details.url},
    transport:()=>{calls++;return reply({items:[{id:'q9',max:6,key:'ACD'}]});}});
  svc=batches(db,undefined,slots,models);
  try{
    const old=svc.read(1,b.rid);
    assert(old.legacy.ready);
    const step={rid:b.rid,action:'step',step:old.step};
    await assert.rejects(svc.run(1,step),/接收方/);
    assert.equal(calls,0);
    const bound=await svc.run(1,{...step,action:'bind',consent:old.legacy.consent});
    assert(!bound.legacy);
    await svc.run(1,step);
    assert.equal(calls,1);assert.equal(db.quota(1).spent,1);
  }finally{svc.stop();db.close();}
});
test('1.3.1 服务商并发上限有效，模型请求处理中不可越过停用开关',async t=>{
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  const {api,admin,calls,pid,offer}=await setup(t,async()=>{entered.resolve();await release.promise;return reply(result);});
  await admin('providers/'+pid,{...details,parallel:1},200,'PATCH');
  const consent=(await offer()).consent;
  const first=api('mark',{...classic(),consent});
  await entered.promise;
  try{
    await api('mark',{...classic(),consent},502);
    await admin('providers/'+pid+'/toggle',{});
    await api('mark',{...classic(),consent},503);
    assert.equal(calls.length,1);
  }finally{release.resolve();await first;}
  assert.equal((await api('me')).user.balance,29);
});
