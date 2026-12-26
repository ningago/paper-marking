import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {library,localReport,optionScore,classify} from '../knowledge.mjs';
import {validate} from '../model.mjs';
import {application} from '../server.mjs';
import {settings} from '../config.mjs';
const single={n:1,answer:'A',max:5};
const multi={n:2,answer:'ACD',max:5,multi:true,partial:2};
const later={...multi,n:3,max:6,partial:null};
const ref={paper:{questions:[single,multi,later,{n:4}]},source:'合成卷'};
test('manual scoring only uses the chosen paper and its explicit rules',()=>{
  for(const [s,n] of [['DCA',5],['AB',0],['C',2],['CC',null],['',null]])assert.equal(optionScore(multi,s),n);
  assert.equal(optionScore(later,'AC'),null);assert.equal(optionScore(later,'ADBC'),0);
  assert.deepEqual(localReport(ref,{1:'A',2:'ac',3:'D'}).items.map(q=>q.score),[5,2,null]);
  for(const answers of [{},{1:'BA'},{2:'CC'},{4:'C'},{1:5},{'01':'B'}])assert.throws(()=>localReport(ref,answers));
});
test('unverified outputs and conflicting options cannot become scores',()=>{
  const item={id:'2',score:2,max:5,evidence:'AD',reason:'漏选',page:1,correctOption:'ACD',ticks:'1001'};
  const check=(fields={})=>validate({items:[{...item,...fields}],tips:[]},1,false,'quick',ref).items[0];
  assert.equal(check().score,2);assert.equal(check().correctOption,undefined);
  for(const fields of [{correctOption:'AD'},{ticks:'0101'},{ticks:undefined},{score:5},{max:6},{id:'3',max:6}])assert.equal(check(fields).score,null);
  for(const fields of [{id:'5'},{evidence:'可见作答原文或缺失情况'},{reason:'评分依据或需复核处'}])assert.throws(()=>check(fields));
});
test('classifier abstains on weak matches, missing library and conflicting relay configuration fail safely',()=>{
  const model={idf:{'数列':1},centers:{'数列':{'数列':1},'向量':{}}};
  assert.equal(classify('已知数列',model),'数列');assert.equal(classify('123',model),null);
  assert.equal(library(null).select({hint:'数列'}),null);assert.throws(()=>library(null).select({paperId:'fake'}));
  assert.throws(()=>settings({GPT_CONFIG:'unused',MARK_URL:'https://example.test'}));
});
test('local mode is authenticated, free, isolated, idempotent and never calls a provider',async t=>{
  const password=randomUUID();const knowledge={catalog:[],select:({paperId})=>paperId==='p'?ref:null};
  const s=application({env:{ADMIN_PASSWORD:password},mark:null,knowledge});
  await new Promise(r=>s.listen(0,'127.0.0.1',r));t.after(()=>s.close());
  const origin='http://127.0.0.1:'+s.address().port;let cookie='';
  async function req(path,body,status=200){const r=await fetch(origin+'/api/'+path,{method:body?'POST':'GET',headers:{origin,cookie,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});assert.equal(r.status,status);if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];return r.json()}
  const job={rid:randomUUID(),title:'样例',mode:'local',subject:'math',paperId:'p',choices:{1:'C',2:'D',3:'AD'}};
  await req('local',job,401);await req('signup',{name:'student',password});await req('local',{...job,mode:'detail'},400);await req('local',{...job,paperId:'other'},400);
  await req('local',job);await req('local',job);assert.equal((await req('history')).length,1);assert.deepEqual(await req('ledger'),[]);
  const {result}=await req('report?rid='+job.rid);
  assert.deepEqual(result.items.map(x=>x.score),[0,2,null]);
  assert.deepEqual(result.summary,{graded:2,pending:1,score:2,max:10});
  assert.equal(result.basis,'本地选项核分');
  assert.equal(result.items[2].code,'NO_PARTIAL');
  assert.equal(result.input,undefined);
  assert.equal(result.findings,undefined);
  await req('signup',{name:'learner',password});await req('report?rid='+job.rid,null,404);
});
