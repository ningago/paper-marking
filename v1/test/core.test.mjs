import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {application} from '../server.mjs';
import {validate} from '../model.mjs';
import {example} from '../public/example.js';
import {store} from '../store.mjs';
const password=randomUUID();
test('registration, roles, code races, identity, billing, refund and report isolation',async t=>{
  let calls=0;
  const s=application({env:{ADMIN_PASSWORD:password},mark:async()=>{calls++;if(calls===2)throw Error('mock');return example.result}});
  await new Promise(r=>s.listen(0,'127.0.0.1',r));t.after(()=>s.close());const origin='http://127.0.0.1:'+s.address().port;
  function client(){let cookie='';return async(path,body,status=200)=>{const r=await fetch(origin+'/api/'+path,{method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,headers:{origin,cookie,'Content-Type':'application/json'}});const j=await r.json();assert.equal(r.status,status,JSON.stringify(j));if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];return j;}}
  const a=client(),u=client(),v=client();const issue={amount:5,days:1,count:2};
  await a('login',{name:'admin',password});assert.equal((await u('signup',{name:'alice',password,role:'admin'})).role,'user');await v('signup',{name:'bob',password});
  await u('issue',issue,403);await u('codes',null,403);await u('revoke',{id:1},403);await a('issue',{...issue,amount:-1},400);
  const {codes}=await a('issue',issue);assert.equal(codes.length,2);assert.equal((await a('codes'))[0].hash,undefined);
  await u('redeem',{code:codes[0]});await v('redeem',{code:codes[0]},409);
  await a('revoke',{id:2});await u('redeem',{code:codes[1]},409);await u('redeem',{code:codes[0]},409);
  const job={rid:randomUUID(),subject:'math',title:'test',mode:'detail',pages:[{type:'answer',data:'data:image/jpeg;base64,/9j/AA=='}]};
  await v('mark',job,409);await u('mark',{...job,subject:'english'},400);await u('mark',{...job,pages:[]},400);assert.equal(calls,0);
  await u('mark',job);await u('mark',job);assert.equal(calls,1);assert.equal((await u('me')).user.balance,2);
  await v('report?rid='+job.rid,null,404);await a('report?rid='+job.rid,null,404);
  assert.equal((await u('report?rid='+job.rid)).result.items.length,2);
  await u('mark',{...job,mode:'quick',rid:randomUUID()},502);assert.equal((await u('me')).user.balance,2);assert.equal((await u('ledger')).length,4);
  await u('delete',{rid:job.rid});await u('report?rid='+job.rid,null,404);
  await u('password',{old:password,next:randomUUID()});assert.equal((await u('me')).user,null);
});
test('uncertain scores stay pending, malformed output cannot be reported',()=>{
  const x=structuredClone(example.result);x.items[0].score=null;assert.equal(validate(x,1,false,'detail').items[0].score,null);
  for(const score of [5,-1,2.2,'4']){x.items[0].score=score;assert.throws(()=>validate(x,1,true,'detail'));}
  x.items[0].score=4;x.items[0].id=x.items[1].id;assert.throws(()=>validate(x,1,true,'detail'));
});
test('credits and an interrupted job are settled exactly once after restart',async t=>{
  const fs=await import('node:fs');const dir=fs.mkdtempSync('test/job-');const f=dir+'/paper.sqlite';let d=store(f,password);const uid=d.create('learner',password);d.redeem(uid,d.issue(1,7,1,1)[0]);d.hold(uid,'one','detail','math');d.close();
  d=store(f,password);assert.equal(d.user(uid).balance,7);assert.throws(()=>d.finish(uid,'one',null));d.close();
  for(const name of [f,f+'-wal',f+'-shm'])if(fs.existsSync(name))fs.unlinkSync(name);fs.rmdirSync(dir);
});

import {trainingBudget,stages,ceilingFen} from '../training-budget.mjs';
test('training caps, unbilled calls and unexpected charges fail closed',()=>{
  const b=trainingBudget(':memory:');const reserve=(rid,stage,worstFen,subject='math')=>b.reserve({rid,stage,worstFen,subject});
  assert.throws(()=>reserve('x','read',1,'english'));assert.throws(()=>reserve('x','read',null));
  for(const [stage,n] of Object.entries(stages))reserve(stage,stage,n);
  assert.equal(b.used(),ceilingFen);assert.throws(()=>reserve('overflow','read',1));assert.throws(()=>b.settle('read',null));assert.equal(b.used(),10000);
  b.settle('read',1000);assert.equal(b.used(),9500);assert.throws(()=>b.settle('read',0));reserve('next','read',50);b.settle('next',51);assert(b.blocked());assert.throws(()=>reserve('stop','read',1));b.close();
});
test('concurrent redemption gives one success regardless of winner; expired code cannot be spent',async t=>{
  const s=application({env:{ADMIN_PASSWORD:password}});await new Promise(r=>s.listen(0,'127.0.0.1',r));t.after(()=>s.close());const origin='http://127.0.0.1:'+s.address().port;
  const post=(path,payload,cookie='')=>fetch(origin+'/api/'+path,{method:'POST',headers:{origin,cookie,'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const session=async (name,path='signup')=>(await post(path,{name,password})).headers.get('set-cookie').split(';')[0];
  const admin=await session('admin','login'),a=await session('alice'),b=await session('bob');
  const {codes}=await (await post('issue',{amount:10,days:1,count:2},admin)).json();
  const results=await Promise.all([a,b].map(c=>post('redeem',{code:codes[0]},c)));assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
  assert.equal((await post('mark',{},a)).status,503);
  const d=store(':memory:',password);const code=d.issue(1,10,1,1)[0];const now=Date.now;t.mock.method(Date,'now',()=>now()+86400001);assert.throws(()=>d.redeem(1,code));assert.equal(d.user(1).balance,0);d.close();
});
