import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,mkdtempSync,readdirSync,unlinkSync,rmdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {application} from '../server.mjs';
import {provider} from '../model.mjs';
import {store} from '../store.mjs';
import {replay,scoreUnit} from '../scoring/index.mjs';
import {markPoints,pipeline} from '../scoring/pipeline.mjs';

const [sample]=JSON.parse(readFileSync(new URL('fixtures/extrema.json',import.meta.url),'utf8')).units;
const page=type=>({type,data:'data:image/jpeg;base64,/9j/AA=='});
const pages=[page('question'),page('answer')];
function mock(){
  const {question:{label,stem,max,kind},answer:{lines},rule,judgment}=structuredClone(sample);
  judgment.paths[0].firstError='B';
  const read={label,stem,max,kind,lines,status:'complete',confirmed:true};
  const rules={id:'u1',max,source:'attached',points:rule.points,paths:rule.paths};
  const judge={id:'u1',score:6,paths:judgment.paths,equivalent:'比较端点或直接估计平方项。',advice:'补算左端点。'};
  const explain={id:'u1',score:0,points:[],solution:'比较两端点与顶点，最小值为 $1$，最大值为 $5$。'};
  const rows={read:[read],rules:[rules],judge:[judge],explain:[explain]}, calls=[];
  async function mark(request){calls.push(request);return {items:rows[request.stage]};}
  return {read,rules,judge,explain,rows,calls,mark,run:(mode='quick',options={})=>markPoints({mark,pages,mode,...options})};
}

test('1.1-D 两种模式共用同一评分输入，隔离答案与解法，版本可重放',async()=>{
  const a=mock(),b=mock();
  const quick=await a.run(),detail=await b.run('detail');
  assert.deepEqual(a.calls.map(x=>x.stage),['read','rules','judge']);
  assert.deepEqual(b.calls.slice(0,3),a.calls);
  assert.equal(b.calls[3].stage,'explain');
  assert.deepEqual(b.calls.map(x=>x.pages.length),[2,0,0,0]);
  assert.deepEqual(JSON.parse(a.calls[1].context),[{id:'u1',label:'2',stem:sample.question.stem,max:6}]);
  assert(!b.calls[3].context.includes('最大值为 2。'));
  const item=quick.report.items[0],full=detail.report.items[0];
  assert.equal(quick.report.pipeline,pipeline);
  assert.equal(item.transcription,'未经用户核对的转写');
  assert.equal(item.basis,'模拟评分');assert.equal(item.firstError,'B');
  assert.equal(item.score,3);assert.equal(item.solution,'');assert.equal(full.solution,b.explain.solution);
  assert.deepEqual({...full,solution:''},item);assert.deepEqual(quick.findings,detail.findings);
  assert.deepEqual(item.points.map(x=>x.score),[2,0,1,0]);
  assert.deepEqual(item.points[0].evidence[0],{page:1,region:null,line:'L1',quote:'f(x)=(x-2)²+1，x=2 时最小值为 1'});
  assert.equal(item.equivalent,a.judge.equivalent);assert.equal(item.advice,a.judge.advice);
  assert.deepEqual(Object.keys(item.versions),['question','rule','answer','judgment']);
  assert(!Object.hasOwn(quick.input.units[0].judgment,'score'));
  assert(!JSON.stringify(quick).includes('data:image'));
  for(const r of [quick,detail]){
    assert.deepEqual(replay(JSON.parse(JSON.stringify(r))),r);
    assert.deepEqual(scoreUnit(r.input.units[0]).report.items[0],r.report.items[0]);
    assert(Object.isFrozen(r.input.units[0].judgment));
  }
  const changed=mock();changed.read.lines[1].text+=' 再检查';
  const versions=(await changed.run()).report.items[0].versions;
  assert.equal(versions.rule,item.versions.rule);assert.notEqual(versions.answer,item.versions.answer);
  assert.notEqual(versions.judgment,item.versions.judgment);
});

test('1.1-D 自拟规则、上传细则和混合评分依据分开标识',async()=>{
  const m=mock();m.read.rubricPage=1;m.read.rubric='按点分配，左端点须计算。';
  for(const p of m.rules.points){p.source='attached';p.quote=m.read.rubric;}
  assert.equal((await m.run()).report.items[0].code,'SOURCE');
  const options={pages:[...pages,page('rubric')]};
  const attached=(await m.run('quick',options)).report.items[0];
  assert.equal(attached.basis,'按所附细则');assert.match(attached.source,/第 1 页/);
  m.rules.points[2].quote='并不存在的细则';
  const mixed=(await m.run('quick',options)).report.items[0];
  assert.equal(mixed.basis,'模拟评分');assert.equal(mixed.points[0].source,'attached');
  assert.equal(mixed.points[2].source,'simulated');
});

test('1.1-D 混排、空白、缺页、客观题转写和错卷均待核，已判题独立合计',async()=>{
  const m=mock();const variants=[{status:'mixed'},{status:'blank'},{status:'incomplete'},{status:'selection'},
    {kind:'multi',confirmed:true},{kind:'fill'},{max:null},{lines:[{page:2,text:'不在答卷'}]},
    {lines:[{page:1,text:'参考页',type:'rubric'}]},{status:'conflict'}];
  variants.forEach((fields,i)=>m.rows.read.push({...m.read,...fields,label:String(i+3)}));
  const {report}=await m.run('detail');
  assert.deepEqual(report.summary,{graded:1,pending:10,score:3,max:6});
  assert(!JSON.stringify(report).includes('参考页'));
  assert.deepEqual(report.items.slice(1).map(x=>x.code),['MIXED','BLANK','INCOMPLETE','SELECTION','UNCONFIRMED','UNCONFIRMED','MAX','LOCATION','LOCATION','CONFLICT']);
  for(const c of m.calls.slice(1))assert.equal(JSON.parse(c.context).length,1);
  const n=mock();const reference={paper:{title:'合成卷',questions:[{n:2,multi:true,max:6,answer:'ABD'}]}};
  assert.equal((await n.run('quick',{reference})).report.items[0].code,'CONFLICT');
  assert.equal(n.calls.length,1);assert(!n.calls[0].context.includes('ABD'));
  n.read.kind='multi';assert.equal((await n.run('quick',{reference})).report.items[0].code,'UNCONFIRMED');
});

test('1.1-D 缺项、伪造引用、规则错误、存疑与未知档位不出分，不发起解法请求',async()=>{
  for(const [code,change] of [
    ['MISSING_RULE',m=>m.rows.rules=[]],['MISSING_JUDGMENT',m=>m.rows.judge=[]],
    ['CONFLICT',m=>m.rules.conflict=true],['UNCERTAIN',m=>m.judge.uncertain=true],
    ['TOTAL',m=>m.rules.max=7],['EVIDENCE',m=>m.judge.paths[0].marks[0].evidence[0].quote='并未写出'],
    ['UNKNOWN_LEVEL',m=>m.judge.paths[0].marks[0].level='invented']]){
    const m=mock();change(m);const record=await m.run('detail');
    assert.equal(record.report.items[0].code,code);assert.deepEqual(record.report.summary,{graded:0,pending:1,score:null,max:null});
    assert(!m.calls.some(c=>c.stage==='explain'));assert.deepEqual(replay(record),record);
  }
  const m=mock();m.rows.read.push({...m.read,label:'2（1）'});await assert.rejects(m.run(),{status:422});
  const n=mock();n.rows.judge.push(n.judge);await assert.rejects(n.run(),{status:422});
});

test('1.1-D 模拟供应商请求只在转写时发送图片，评分阶段无模式提示',async t=>{
  const m=mock(),requests=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const stage=['read','rules','judge','explain'][requests.length];
    requests.push(JSON.parse(options.body));
    return Response.json({choices:[{message:{content:JSON.stringify({items:m.rows[stage]})}}]});
  });
  const mark=provider({MARK_URL:'https://example.test/mark',MARK_MODEL:'fixture',MARK_KEY:'fixture'});
  assert.equal((await m.run('detail',{mark})).report.summary.score,3);
  assert.deepEqual(requests.map(r=>r.messages[1].content.filter(c=>c.type==='image_url').length),[2,0,0,0]);
  assert.equal(new Set(requests.map(r=>r.messages[0].content)).size,4);
  assert(!JSON.stringify(requests).includes('批改模式'));
});

test('1.1-D 真实 HTTP 和 SQLite 只扣一次，历史重开不重判，全待核和模型失败退款',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'points-')),path=join(dir,'jobs.sqlite'),password=randomUUID();
  let m=mock(),calls=0;
  const s=application({env:{ADMIN_PASSWORD:password},path,knowledge:{catalog:[],select:()=>null},mark:req=>{calls++;return m.mark(req)}});
  await new Promise(r=>s.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+s.address().port;
  t.after(async()=>{if(s.listening)await new Promise(r=>s.close(r));for(const f of readdirSync(dir))unlinkSync(join(dir,f));rmdirSync(dir)});
  function client(){let cookie='';return async(route,body,status=200)=>{
    const r=await fetch(origin+'/api/'+route,{method:body?'POST':'GET',body:JSON.stringify(body),headers:{origin,cookie,'Content-Type':'application/json'}});
    if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];
    const out=await r.json();assert.equal(r.status,status,JSON.stringify(out));return out;
  }}
  const admin=client(),learner=client();await admin('login',{name:'admin',password});
  const {id}=await learner('signup',{name:'learner',password});
  const job={rid:randomUUID(),engine:'points',mode:'quick',pages,title:'自拟题',subject:'math',score:6,rule:{},confirmed:true};
  await learner('mark',job,409);assert.equal(calls,0);
  const {codes}=await admin('issue',{days:1,count:1,amount:10});await learner('redeem',{code:codes[0]});
  await learner('mark',job);await learner('mark',{...job,mode:'detail'});
  const view='report?rid='+job.rid;const report=await learner(view);
  assert.equal(report.cost,1);assert.equal(report.mode,'quick');assert.equal(report.result.summary.score,3);
  assert.equal(report.result.input,undefined);assert.equal(report.result.findings,undefined);
  assert(!JSON.stringify(report).includes('questionVersion'));assert.deepEqual(await learner(view),report);
  await admin(view,undefined,404);assert.equal(calls,3);
  const detail={...job,rid:randomUUID(),mode:'detail'};await learner('mark',detail);
  const full=await learner('report?rid='+detail.rid);assert.equal(full.cost,3);
  assert.deepEqual(full.result.summary,report.result.summary);assert.equal(calls,7);
  m=mock();m.read.status='mixed';const pending={...detail,rid:randomUUID()};
  await learner('mark',pending);await learner('mark',pending);
  const reviewed=await learner('report?rid='+pending.rid);assert.equal(reviewed.cost,0);
  assert.equal(reviewed.result.items[0].code,'MIXED');assert.equal(calls,8);
  m=mock();m.rows.explain=[];await learner('mark',{...detail,rid:randomUUID()},422);
  assert.equal((await learner('me')).user.balance,6);
  assert.deepEqual((await learner('ledger')).map(x=>x.delta).sort((a,b)=>a-b),[-3,-3,-3,-1,3,3,10]);
  await new Promise(r=>s.close(r));const db=store(path,password);
  try{const record=JSON.parse(db.job(id,detail.rid).result);assert.deepEqual(replay(record).report,full.result);assert.equal(db.user(id).balance,6)}finally{db.close()}
});
