import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,readdirSync,unlinkSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {application} from '../server.mjs';
import {store,digest} from '../store.mjs';
import {batches} from '../batches.mjs';
import {evaluatePilot,markdown,recognition} from '../evaluation/pilot.mjs';
import {evaluateLayouts} from '../evaluation/layouts.mjs';

const data='data:image/jpeg;base64,/9j/AA==';
const classic=()=>({rid:randomUUID(),compare:true,engine:'classic',subject:'math',mode:'quick',title:'private-title',pages:[{type:'answer',data}]});
const plan=()=>({action:'start',subject:'math',rid:randomUUID(),mode:'quick',cost:1,title:'private-title',manual:12840,edits:2,
  pages:[{id:'p',type:'mixed',rotation:0,fingerprint:digest(data),regions:['question','answer'].map((role,i)=>({
    id:role,role,box:[0,.4*i,1,.4],labels:['9'],source:i?'ACD':'private-stem'}))}],options:[{label:'9',max:6,kind:'multi',state:'confirm'}]});
const response=req=>{
  req.onUsage?.({total_tokens:20,cost:0.012,currency:'CNY',secret:'sensitive'});
  if(req.stage)return {items:[{id:'q9',key:'ACD',max:6}]};
  return {items:[{id:'9',max:6,score:3,evidence:'AD',page:1,reason:'private-reason'}],tips:[]};
};
const capacity={available:()=>true,take(){},release(){}};
function temporary(t){
  const dir=mkdtempSync(join(tmpdir(),'pilot-'));
  t.after(()=>{for(const f of readdirSync(dir))unlinkSync(join(dir,f));rmdirSync(dir);});
  return join(dir,'test.sqlite');
}
async function clients(t,mark=response){
  const password=randomUUID();
  const s=application({env:{ADMIN_PASSWORD:password},mark,knowledge:{catalog:[],select:()=>null}});
  await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));t.after(()=>s.close());
  const origin='http://127.0.0.1:'+s.address().port;
  function client(){let cookie='';return async(path,body,status=200)=>{
    const r=await fetch(origin+'/api/'+path,{method:body?'POST':'GET',headers:{origin,cookie,'content-type':'application/json'},body:JSON.stringify(body)});
    cookie=r.headers.get('set-cookie')?.split(';')[0]??cookie;
    const out=await r.json();assert.equal(r.status,status,JSON.stringify(out));return out;
  };}
  const admin=client(),user=client();await admin('login',{name:'admin',password});await user('signup',{name:'student',password});
  const {codes}=await admin('issue',{amount:10,days:1,count:1});await user('redeem',{code:codes[0]});
  return {admin,user,grant:()=>admin('pilot',{op:'grant',name:'student'})};
}
test('1.2-D 普通账号需单独开通，暂停阻断新建、修订和对照，保留旧任务和报告',async t=>{
  const {admin,user,grant}=await clients(t),b=plan();
  assert.equal((await user('me')).pilot,false);assert.equal((await admin('me')).pilot,true);
  await user('pilot',undefined,403);await user('pilot',{op:'grant',name:'student'},403);
  await user('batch',{...b,action:'preview'},403);await user('batch',b,403);await user('mark',classic(),403);
  assert.equal((await user('me')).user.balance,10);
  const opened=await grant();assert.deepEqual(opened.accounts,['student']);
  const p=await user('batch',b);
  const paused=await admin('pilot',{op:'pause',reason:'paper',revision:0});
  assert.equal((await admin('me')).pilot,false);assert.equal((await user('me')).pilot,false);
  await user('batch',plan(),403);await user('mark',classic(),403);await user('mark',{...classic(),compare:false});
  await user('batch',{rid:b.rid,step:p.step,action:'step'});
  const saved=await user('report?rid='+b.rid);assert.equal(saved.result.summary.score,6);
  await user('batch',{...plan(),parent:b.rid,reason:'更正'},403);
  await admin('pilot',{op:'enable',checked:true,revision:0},409);
  await admin('pilot',{op:'enable',checked:true,revision:paused.state.id});
  assert.equal((await user('me')).pilot,true);
  await admin('pilot',{op:'revoke',name:'student'});await user('batch',plan(),403);
  assert.deepEqual(await user('report?rid='+b.rid),saved);assert.equal((await user('me')).user.balance,8);
});
test('1.2-D 同一用户、页序、模式与一次性配对，逐题差异仅汇总，重复推进不新增统计',async t=>{
  let calls=0;
  const {admin,user,grant}=await clients(t,req=>{calls++;return response(req);});await grant();
  const old=classic();await user('mark',old);await user('mark',old);assert.equal(calls,1);
  const b={...plan(),compareRid:old.rid};
  await admin('batch',{...b,action:'preview'},409);
  await user('batch',{...b,mode:'detail',cost:3},409);
  await user('batch',{...b,pages:[{...b.pages[0],fingerprint:digest('other')}]},409);
  await user('batch',{...b,action:'preview'});assert.equal(calls,1);
  const p=await user('batch',b);await user('batch',{...b,rid:randomUUID()},409);
  const step={action:'step',rid:b.rid,step:p.step};await user('batch',step);await user('batch',step);
  assert.equal(calls,2);
  const personal=await user('report?rid='+b.rid);
  assert.equal(personal.comparison.rid,old.rid);assert.equal(personal.comparison.delta,3);
  await admin('report?rid='+b.rid,undefined,404);
  const out=await admin('pilot');
  assert.doesNotMatch(JSON.stringify(out),/private-|sensitive|base64|fingerprint|requestId/);
  const {batch,classic:base,paired}=out.metrics;
  assert.equal(base.calls,1);assert.equal(batch.calls,1);assert.equal(batch.manual.mean,12840);assert.equal(batch.edits.total,2);
  assert.equal(batch.tokens,20);assert.equal(batch.first.n,1);assert.deepEqual(batch.amounts,[{unit:'CNY',amount:0.012}]);
  assert.equal(paired.complete,1);assert.equal(paired.diff.choiceDiff,1);assert.equal(paired.diff.choices,1);
  assert.equal(paired.diff.delta,3);assert.equal(paired.diff.both,1);assert.equal(paired.diff.same,0);
  await user('delete',{rid:old.rid});assert.equal((await user('report?rid='+b.rid)).comparison,undefined);
  await user('delete',{rid:b.rid});assert.deepEqual((await admin('pilot')).metrics,out.metrics);
});
test('1.2-D 取消在途请求保留迟到用量，失败请求未知费用不记为零，分单位汇总',async t=>{
  const db=store(':memory:',randomUUID());const uid=1;db.redeem(uid,db.issue(uid,4,1,1)[0]);
  let release,n=0;
  const service=batches(db,async req=>{
    n++;if(n===1){await new Promise(resolve=>release=resolve);return response(req);}
    if(n===2)throw Error('offline');
    req.onUsage({cost:0.5,currency:'USD'});throw Error('invalid');
  },capacity);
  t.after(()=>{service.stop();db.close();});
  const run=b=>service.run(uid,b),b=plan();await run(b);
  const flight=run({action:'step',rid:b.rid,step:0});await run({action:'cancel',rid:b.rid});release();await flight;
  let p=await run(plan());for(const action of ['step','resume','step'])p=await run({action,rid:p.rid,step:p.step});
  const {batch}=db.pilot.admin(uid).metrics;
  assert.equal(batch.cancelled,1);assert.equal(batch.failed,1);assert.equal(batch.calls,3);assert.equal(batch.missing,1);
  assert.equal(batch.points,0);assert.equal(db.user(uid).balance,4);assert.equal(batch.tokenCalls,1);
  assert.deepEqual(batch.amounts,[{unit:'CNY',amount:.012},{unit:'USD',amount:.5}]);
});
test('1.2-D 对账拦截漏题、错卷与异常扣点，原报告仍可用，重启保持暂停',async t=>{
  const path=temporary(t),password=randomUUID(),uid=1;
  let db=store(path,password);db.redeem(uid,db.issue(uid,10,1,1)[0]);
  const service=batches(db,response,capacity);
  const old=plan();await service.run(uid,old);await service.run(uid,{action:'step',step:0,rid:old.rid});
  const saved=db.job(uid,old.rid).result;
  for(const reason of ['paper','missing','billing']){
    const b=plan();await service.run(uid,b);
    if(reason==='billing'){
      const sql=new DatabaseSync(path);sql.prepare('UPDATE users SET balance=balance-1 WHERE id=?').run(uid);
      sql.prepare('INSERT INTO ledger(uid,delta,kind,ref,ts) VALUES(?,?,?,?,?)').run(uid,-1,'意外扣点',b.rid,Date.now());sql.close();
    }
    const record=JSON.parse(saved);record.input.batch.rid=b.rid;
    if(reason==='paper')record.report.items[0].versions.answer='wrong';
    if(reason==='missing')record.report.items=[];
    db.batch(uid,b.rid,()=>({status:'done',cost:1,data:record}));
    assert.equal(db.user(uid).balance,9);assert.equal(db.job(uid,b.rid).status,'failed');assert.equal(db.job(uid,old.rid).result,saved);
    const {state}=db.pilot.admin(uid);assert.equal(state.reason,reason);assert.equal(db.pilot.allowed(uid),false);
    if(reason!=='billing')db.pilot.admin(uid,{op:'enable',revision:state.id,checked:true});
  }
  service.stop();db.close();db=store(path,password);try{assert.equal(db.pilot.allowed(uid),false);assert.equal(db.job(uid,old.rid).result,saved);}finally{db.close();}
});
test('1.2-D 离线 50 份同题双流程与 12 组版面对照，遗漏、重复和无样本不混入成功率',()=>{
  const report=evaluatePilot();assert(report.ok);assert.equal(report.groups,10);assert.equal(report.pairs.length,50);
  assert.equal(report.requests,0);assert.equal(report.manualMs,null);assert.equal(report.raw.single.rate,null);
  assert.equal(report.raw.multi.n,4);assert.equal(report.raw.multi.total,6);assert.equal(report.raw.extraHolds,7);
  assert.equal(report.raw.scoreChanges,5);assert.equal(report.corrected.same.n,28);assert.match(markdown(report),/无法推断/);
  const runs=evaluateLayouts();runs[2].raw.rows.shift();runs[1].raw.rows.push(runs[1].raw.rows[0]);
  const r=recognition(runs,'raw');assert.equal(r.multi.n,4);assert.equal(r.multi.total,6);assert.equal(r.duplicate,1);assert.equal(r.checklist.n,26);
});
