import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,readdirSync,rmdirSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {application} from '../server.mjs';
import {createReview,updateReview,gradeReview} from '../review.mjs';
import {counts} from '../public/review-state.js';
import {replay} from '../scoring/index.mjs';

function request(draft,action,i,edit={}){
  const {name,rid,revision,rows}=draft;
  const edits=rows.map(({id,stem,max,answer},index)=>({id,stem,max,answer,...(index===i?edit:{})}));
  return {action,name,rid,revision,id:rows[i]?.id,edits};
}
const apply=(d,...args)=>updateReview(d,request(d,...args));

test('1.2-A 第 9 题修订并单独确认，漏选待核、错选为零，清单与复算一致',()=>{
  let draft=createReview('choices');
  assert.equal(draft.rows[0].answer,'AD');assert.equal(draft.rows[0].source,'ACD');
  draft=apply(draft,'bulk');assert.equal(counts(draft.rows).open,3);
  assert.throws(()=>gradeReview(draft),/待确认/);
  draft=apply(draft,'confirm',0,{answer:'dca'});
  assert.equal(draft.rows[0].answer,'ACD');assert.equal(draft.rows[0].original.answer,'AD');
  assert.equal(draft.rows[0].changes[0].source,'user');assert(draft.rows[0].confirmedAt);
  draft=apply(apply(draft,'confirm',1),'confirm',2);
  const record=gradeReview(draft);
  assert.deepEqual(record.report.summary,{graded:2,pending:1,score:6,max:12});
  assert.deepEqual(record.report.items.map(x=>[x.id,x.score,x.code]),[['9',6,undefined],['10',null,'NO_PARTIAL'],['11',0,undefined]]);
  assert.equal(record.report.items[0].transcription,'按用户修订内容评分');
  assert.equal(record.report.audit[0].changes[0].from,'AD');
  assert.equal(record.report.audit[0].changes[0].to,'ACD');
  assert.deepEqual(replay(JSON.parse(JSON.stringify(record))),record);
  const edited=apply(draft,'save',0,{answer:'AD'});
  assert.equal(edited.rows[0].state,'open');assert.equal(edited.rows[0].confirmedAt,null);
  assert.equal(edited.rows[1].state,'confirmed');assert.throws(()=>gradeReview(edited),/待确认/);
  assert.equal(record.report.items[0].score,6);
});

test('1.2-A 普通项批量确认，修订、空白及缺页单独核对，缺页不能记零',()=>{
  let d=createReview('gaps');assert.equal(counts(d.rows).matched,3);
  d=apply(d,'bulk');assert.deepEqual(d.rows.map(x=>x.state),['confirmed','open','open','open']);
  assert.throws(()=>apply(d,'confirm',3),/未找到/);
  assert.throws(()=>apply(d,'blank',3),/未找到/);
  assert.throws(()=>apply(d,'confirm',3,{answer:'1'}),/缺页/);
  assert.throws(()=>apply(d,'blank',0),/明确留空/);
  assert.throws(()=>apply(d,'confirm',2),/请填写/);
  d=apply(d,'confirm',1,{answer:'-3'});d=apply(d,'blank',2);d=apply(d,'hold',3);
  const {report}=gradeReview(d);
  assert.deepEqual(report.summary,{graded:3,pending:1,score:10,max:15});
  assert.deepEqual(report.items.map(i=>i.score),[5,5,0,null]);assert.equal(report.items[3].code,'INCOMPLETE');
  const excluded=gradeReview(apply(d,'exclude',3));
  assert.equal(excluded.report.excluded[0].id,'15');assert.equal(excluded.report.items.length,3);
  assert.equal(excluded.report.summary.pending,0);assert.deepEqual(replay(excluded),excluded);
});

test('1.2-A 禁止用户覆盖规则和原转写，清单不可漏项、重号或全待核',()=>{
  let d=createReview('choices');
  for(const alter of [x=>x.edits.pop(),x=>x.edits[0].id=x.edits[1].id,x=>x.edits[1].id='bogus']){
    const req=request(d,'save');alter(req);assert.throws(()=>updateReview(d,req),/清单|题号/);
  }
  d=apply(d,'save',0,{state:'confirmed',key:'AD',original:{answer:'AD'},score:6,source:'AD'});
  assert.equal(d.rows[0].state,'open');assert.equal(d.rows[0].source,'ACD');
  assert.throws(()=>apply(d,'confirm',0,{answer:'ACCA'}),/不重复/);
  assert.throws(()=>apply(d,'confirm',0,{stem:'修改题干'}),/题干/);
  assert.throws(()=>apply(d,'confirm',0,{max:'100'}),/满分/);
  d=apply(apply(apply(d,'hold',0),'hold',1),'exclude',2);
  assert.throws(()=>gradeReview(d),/没有可批/);
  d=apply(d,'confirm',0,{answer:'ACD'});
  const r=gradeReview(d).report;
  assert.equal(r.items[1].code,'USER_HOLD');assert.equal(r.excluded.length,1);
  assert.deepEqual(counts(d.rows),{total:2,matched:2,ready:1,open:0,hold:1,excluded:1});
});

async function setup(t){
  const dir=mkdtempSync(join(tmpdir(),'review-')),path=join(dir,'review.sqlite');
  const password=randomUUID();let server,origin,calls=0;
  async function restart(){
    if(server)await new Promise(r=>server.close(r));
    server=application({path,env:{ADMIN_PASSWORD:password},knowledge:{catalog:[]},mark:()=>{calls++;throw Error('unexpected model')}});
    await new Promise(r=>server.listen(0,'127.0.0.1',r));origin='http://127.0.0.1:'+server.address().port;
  }
  t.after(async()=>{
    await new Promise(r=>server.close(r));
    for(const file of readdirSync(dir))unlinkSync(join(dir,file));rmdirSync(dir);assert.equal(calls,0);
  });
  await restart();
  function client(){let cookie='';return async(route,body,status=200)=>{
    const r=await fetch(origin+'/api/'+route,{method:body?'POST':'GET',headers:{origin,cookie,'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];
    const out=await r.json();assert.equal(r.status,status,JSON.stringify(out));return out;
  }}
  return {restart,client,password};
}

test('1.2-A 草稿按账号隔离，重启恢复，拒绝过期版本，重复提交只生成一份免费报告',async t=>{
  const {restart,client,password}=await setup(t),a=client(),b=client();
  const open={name:'choices',action:'open'};
  await a('review',open,401);await a('signup',{name:'learner',password});await b('login',{name:'admin',password});
  const first=await a('review',open);assert.doesNotMatch(JSON.stringify(first),/"(key|partial|score|rule|correctOption)"/);
  const saved=await a('review',request(first,'save',0,{answer:'ACD'}));
  await a('review',request(first,'hold',0),409);
  await b('review',request(saved,'confirm',0),409);const other=await b('review',open);
  assert.notEqual(other.rid,first.rid);assert.equal(other.rows[0].answer,'AD');
  await restart();let d=await a('review',open);assert.deepEqual(d,saved);
  await a('review',request(d,'submit'),400);assert.deepEqual(await a('history'),[]);
  for(const i of [0,1,2])d=await a('review',request(d,'confirm',i));
  const submit=request(d,'submit');const result=await Promise.all([a('review',submit),a('review',submit)]);
  assert.deepEqual(result,[{rid:d.rid},{rid:d.rid}]);
  const path='report?rid='+d.rid;await b(path,undefined,404);
  const report=await a(path);assert.equal(report.cost,0);assert.equal(report.result.summary.score,6);
  assert.equal(report.result.input,undefined);assert.equal(report.result.findings,undefined);
  assert.equal(report.result.audit[0].changes.length,1);assert.equal((await a('history')).length,1);
  assert.deepEqual(await a('ledger'),[]);assert.equal((await a('me')).user.balance,0);
  assert.notEqual((await a('review',open)).rid,d.rid);
  await a('delete',{rid:d.rid});await a(path,undefined,404);await a('review',submit,409);
});

test('1.2-A 重置或草稿到期后，旧请求不能影响新清单',async t=>{
  const {client,password}=await setup(t),a=client();await a('signup',{name:'reader',password});
  const open={name:'gaps',action:'open'},first=await a('review',open);
  const second=await a('review',request(first,'reset'));assert.notEqual(second.rid,first.rid);
  await a('review',request(first,'bulk'),409);
  const now=Date.now();t.mock.method(Date,'now',()=>now+86400001);
  await a('login',{name:'reader',password});await a('review',request(second,'save'),409);
  const third=await a('review',open);assert.notEqual(third.rid,second.rid);
});
