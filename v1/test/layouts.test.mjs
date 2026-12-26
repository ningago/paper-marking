import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {associate,labelsOf,rotateBox} from '../public/regions.js';
import {layouts} from '../layout-examples.mjs';
import {createReview,gradeReview} from '../review.mjs';
import {change,evaluateLayouts} from '../evaluation/layouts.mjs';
import {application} from '../server.mjs';

test('1.2-B 十二组自拟版面逐题对照、待核与排除，保存的计分记录可复算',()=>{
  const runs=evaluateLayouts();assert.equal(runs.length,12);
  assert.deepEqual(runs.map(x=>x.name),Object.keys(layouts));
  for(const run of runs){
    assert(run.ok,run.name);
    assert.deepEqual(run.corrected.rows.map(x=>x.result),run.expected);
    assert.deepEqual(run.reference.rows.map(x=>x.result),run.expected);
    assert.doesNotMatch(JSON.stringify(createReview(run.name)),/"(key|proof|rule|score|partial)":/);
  }
  assert.equal(runs[2].raw.summary.score,15);assert.equal(runs[2].corrected.summary.score,18);
  assert.equal(runs[7].raw.summary.pending,2);assert.equal(runs[10].raw.summary.graded,0);
});
test('1.2-B 区域和页标识唯一，混排与细则分离，旋转和重排保留关联',()=>{
  assert.deepEqual(labelsOf('18（1）， 18(2)'),['18(1)','18(2)']);
  for(const bad of ['0','09','1,1','x','2(0)'])assert.throws(()=>labelsOf(bad));
  const box=[.1,.2,.4,.3];
  for(const angle of [0,90,180,270])rotateBox(rotateBox(box,angle),(360-angle)%360).forEach((v,i)=>assert(Math.abs(v-box[i])<1e-8));
  const mixed=associate(layouts.b01.pages);
  assert.equal(mixed[1].question[0].pageId,mixed[1].answer[0].pageId);
  const pages=structuredClone(layouts.b02.pages);
  const [a,b]=associate(pages);
  assert.equal(a.answer[0].source,'5');assert.equal(b.answer[0].source,'8');assert.equal(b.rubric.length,1);
  assert.equal(associate([...pages].reverse(),['1','2'])[0].answer[0].id,a.answer[0].id);
  for(const mutate of [p=>p[0].id=p[1].id,p=>p[0].regions[0].id=p[1].regions[0].id,
    p=>p[2].regions[0].role='answer',p=>p[1].regions[0].box=[0,.9,.5,.5],p=>p[1].regions[0].labels=['1','2'],
    p=>p[1].regions[0].part=2,p=>p[1].rotation=60]){
    const v=structuredClone(pages);mutate(v);assert.throws(()=>associate(v));
  }
  assert(associate(pages,['1','2','3'])[2].issues.includes('未找到作答'));
  assert(associate(pages,['1','1(1)'])[0].issues.includes('父题与小问混列'));
});
test('1.2-B 跨页缺段不算零，补页后按段序定位证据，保留其他确认状态',()=>{
  let d=change(createReview('b07'),'confirm','16');
  const first=structuredClone(d.rows[0]);
  assert(d.rows[1].missing);assert.throws(()=>change(d,'confirm','17'));
  d=change(d,'hold','17');const partial=gradeReview(d).report;
  assert.deepEqual(partial.summary,{score:5,max:5,graded:1,pending:1});
  d=change(d,'supplement','17');assert.deepEqual(d.rows[0],first);assert.equal(d.rows[1].state,'open');
  assert.throws(()=>change(d,'supplement','17'));
  const full=gradeReview(change(d,'confirm','17')).report;
  assert.deepEqual(partial.items[0],full.items[0]);assert.equal(full.summary.score,11);
  assert.deepEqual(full.items[1].points.map(p=>p.evidence[0].page),[2,3]);
  const other=gradeReview(change(d,'confirm','17',{},{answer:'另一种证明'})).report;
  assert.equal(other.items[1].score,null);assert.equal(other.items[1].code,'UNCERTAIN');
  const reversed=associate([...layouts.b07.pages].reverse()).find(r=>r.label==='17');
  assert.deepEqual(reversed.answer.map(x=>x.pageId),['p2','p3']);
  const wrong=structuredClone(layouts.b07.pages);wrong[2].regions[0].part=1;
  assert.match(associate(wrong)[1].issues.join(''),/重复.*缺失/);
});
test('1.2-B 共享材料的修订只影响关联小问，保留修订前后及版本差异',()=>{
  let d=createReview('b08');for(const r of d.rows)d=change(d,'confirm',r.label);
  const initial=gradeReview(d);assert.equal(initial.report.summary.pending,2);
  assert.throws(()=>change(d,'material','19',{region:'p1r1',value:'错误引用'}));
  const updated=change(d,'material','18(2)',{region:'p1r1',value:'AC=3，BC=4'});
  assert.deepEqual(updated.rows.map(r=>r.state),['open','open','confirmed']);
  assert.deepEqual(updated.rows[2],d.rows[2]);assert.notEqual(updated.rows[0].linkVersion,d.rows[0].linkVersion);
  assert.throws(()=>gradeReview(updated));
  const final=gradeReview(change(change(updated,'confirm','18(1)'),'confirm','18(2)'));
  assert.equal(final.report.summary.score,15);assert.equal(final.report.layoutChanges[0].from,'AC=8，BC=4');
  assert.notEqual(final.report.items[1].versions.question,initial.report.items[1].versions.question);
  assert.deepEqual(final.report.items[2],initial.report.items[2]);
});
test('1.2-B 重复作答只能选一个版本，未选组不得计分，切换后禁止沿用上次结果',()=>{
  let d=change(createReview('b10'),'confirm','20');
  assert.throws(()=>change(d,'confirm','22'));assert.throws(()=>change(d,'chooseAnswer','21',{region:'p2r1'}));
  assert.throws(()=>gradeReview(change(change(d,'hold','21'),'hold','22')));
  d=change(d,'chooseOptional','21');assert.throws(()=>change(d,'confirm','21'));
  d=change(d,'chooseAnswer','21',{region:'p2r2'});d=change(d,'confirm','21');
  assert.equal(gradeReview(d).report.summary.score,5);
  d=change(d,'chooseAnswer','21',{region:'p3r1'});assert.equal(d.rows[1].state,'open');
  d=change(d,'confirm','21');assert.equal(gradeReview(d).report.summary.score,10);
  d=change(d,'chooseOptional','22');assert.deepEqual(d.rows.map(r=>r.state),['confirmed','excluded','open']);
  assert.throws(()=>change(d,'confirm','21'));const report=gradeReview(change(d,'confirm','22')).report;
  assert.equal(report.excluded[0].id,'21');assert.equal(report.summary.max,10);
});
test('1.2-B 遮挡与侧向页面不能直接给分，低清晰度必须人工核对',()=>{
  const d=change(createReview('b12'),'bulk');assert.deepEqual(d.rows.map(x=>x.state),['open','open']);
  assert.throws(()=>change(d,'confirm','4',{},{answer:'12'}));
  assert.throws(()=>change(createReview('b11'),'confirm','1'));
  assert.throws(()=>change(createReview('b11'),'rotate','1',{pageId:'p1'}));
  const rotated=change(createReview('b11'),'rotate','1',{pageId:'p2'});
  assert(!rotated.rows[0].blocked);assert.equal(gradeReview(change(rotated,'bulk')).report.summary.score,10);
});
test('1.2-B 共享修订后拒绝两个迟到的旧版本请求，历史仅含核对摘要，无需 API',async t=>{
  const password=randomUUID(),s=application({env:{ADMIN_PASSWORD:password},mark:null,knowledge:{catalog:[]}});
  await new Promise(r=>s.listen(0,'127.0.0.1',r));t.after(()=>s.close());const origin='http://127.0.0.1:'+s.address().port;
  let cookie='';const api=async(path,data,status=200)=>{
    const res=await fetch(origin+'/api/'+path,{method:data?'POST':'GET',headers:{origin,cookie,'Content-Type':'application/json'},body:JSON.stringify(data)});
    if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
    const body=await res.json();assert.equal(res.status,status,JSON.stringify(body));return body;
  };
  await api('signup',{name:'reader',password});
  const open={action:'open',name:'b08'};let draft=await api('review',open);
  const message=(action,i)=>({action,id:draft.rows[i].id,rid:draft.rid,revision:draft.revision,name:draft.name,
    edits:draft.rows.map(({id,stem,max,answer})=>({id,stem,max,answer}))});
  const old=[message('confirm',0),message('save',1)];
  draft=await api('review',{...message('material',0),region:'p1r1',value:'AC=3，BC=4'});
  await Promise.all(old.map(req=>api('review',req,409)));assert.deepEqual(await api('review',open),draft);
  for(const i of [0,1,2])draft=await api('review',message('confirm',i));
  await api('review',message('submit',0));const {result}=await api('report?rid='+draft.rid);
  assert.equal(result.summary.score,15);assert.equal(result.audit[0].refs.find(r=>r.role==='shared').id,'p1r1');
  assert.equal(result.input,undefined);assert.equal(result.layout,undefined);assert.deepEqual(await api('ledger'),[]);
});
