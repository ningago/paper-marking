import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {digest} from '../store.mjs';
import {compileRule, format} from '../scoring/index.mjs';
import {buildBatch} from './batch.mjs';
import {originals} from './originals.mjs';

export const studyVersion = 'math-study/1.1-C.1';
export const readJSON = file => JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
export const hash = value => digest(JSON.stringify(value));
const categories = ['written','fill','single','multi'];
const quotas = {dev:[15,4,3,3], calibration:[6,2,1,1], blind:[9,2,2,2]};
const tags = {
  written:['标准解','等价解','缺少关键步骤','首错后继续推导','明确空白'],
  fill:['标准值','等价值','符号或元素错误','漏填','明确空白'],
  single:['正确','干扰项一','干扰项二','明确多涂','明确空白'],
  multi:['全对','漏选','混入错项','仅选错项','明确空白']
};
const rubricIds = ['A','B','C'];
// Independent template targets. The engine must map observed levels and apply follow-through itself.
const targets = [
  {score:6,points:{A:2,B:2,C:2}}, {score:6,points:{A:2,B:2,C:2}},
  {score:4,points:{A:2,B:0,C:2},firstError:'B'}, {score:2,points:{A:0,B:2,C:0},firstError:'A'}, {score:0}
];
function written([method, alternative, criteria, standard, equivalent, wrong]) {
  for (const row of [criteria, standard, equivalent, wrong]) assert(row.length===3 && row.every(s=>s?.trim()), '解答题须有三条完整证据或条件');
  const points = criteria.map((condition,i) => ({id:rubricIds[i], max:2, target:condition,
    levels:[{id:'none',score:0,condition:'未展示或错误'}, {id:'full',score:2,
      condition:condition + (i===1?'，允许沿用前项错误独立给方法分':'')}],
    ...(i===1 && {requires:['A'],followThrough:true})}));
  return {methods:[method,alternative], reference:standard[2], max:6,
    rule:{points,paths:[{id:'common',points:rubricIds}]},
    responses:[standard,equivalent,[standard[0],standard[2]],wrong,[]], expected:targets};
}
function observe(rule, answer, variant) {
  const map = [[1,2,3],[1,2,3],[1,0,2],[-1,2,-3]][variant];
  const marks = map.map((n,i) => {
    const line = answer.lines[Math.abs(n)-1];
    return {id:rubricIds[i], level:n>0?'full':'none',
      reason: n===0?'缺少中间论证': n<0?'该步与给分条件不符': variant===3?'沿用前值，方法正确':'满足给分条件',
      evidence:line?[{line:line.id,quote:line.text}]:[]};
  });
  return {questionId:answer.questionId,questionVersion:answer.questionVersion,ruleVersion:rule.version,
    answerVersion:answer.version,paths:[{id:'common',marks,firstError:[null,null,'B','A'][variant]}]};
}
function objective(kind, [method, values], source) {
  const fill=kind==='fill', multi=kind==='multi', max=fill?5:source.max;
  const key=fill?values[0]:source.answer;
  assert(key && (fill || (Boolean(source.multi)===multi && [...values[0]].sort().join('')===key)), '原卷题型或选项不匹配');
  const rule=fill?{key,compare:key.startsWith('{')?'set':'number'}:multi?{key,partial:source.partial}:{key,multipleIsWrong:true};
  const scores=fill?[max,max,0,rule.compare==='set'?0:'EQUIVALENCE',0]:[max,multi?source.partial??'NO_PARTIAL':0,0,0,0];
  return {methods:[method],reference:key,max,rule,responses:[...values.map(v=>[v]),[]],
    expected:scores.map(n=>typeof n==='string'?{score:null,code:n}:{score:n})};
}
function expand(id, kind, [split,topic,stem,...details], paper, source) {
  const isWritten=kind==='written';
  const p=isWritten?written(details):objective(kind,details,source);
  const origin=paper?'national':'original';
  const ref=paper?`${paper.title} 第${source.n}题${isWritten?'（1）':''}`:'知卷自拟练习';
  const question={id,label:String(source?.n??Number(id.slice(1))),kind,stem,max:p.max,version:'q1',source:ref};
  const rule={questionId:id,questionVersion:'q1',version:'r1',max:p.max,blankIsZero:true,
    source:isWritten?'simulated':kind==='fill'?'key':'national',ref:ref+(isWritten?' · 模拟步骤分':''),...p.rule};
  return p.responses.map((texts,i)=>{
    const lines=texts.map((text,j)=>({id:`L${j+1}`,type:'answer',text}));
    const answer={questionId:id,questionVersion:'q1',version:'a-'+hash(lines).slice(0,16),confirmed:true,
      status:lines.length?'complete':'blank',lines};
    const unit={question,answer,rule};
    if(isWritten && lines.length) unit.judgment=observe(rule,answer,i);
    return {id:`${id}-${i+1}`,group:paper?`${paper.id}/${source.n}`:id,split,topic,origin,
      rights:paper?'本地材料，仅私有评测':'自拟，允许公开回归测试',methods:p.methods,reference:p.reference,
      tag:tags[kind][i],expected:p.expected[i],unit};
  });
}

export function publicSamples() {
  return [...buildBatch().map(s=>({...s,origin:'original'})),
    ...originals.flatMap((row,i)=>expand('Q'+(11+i),'written',row))];
}
export function buildStudy(national=readJSON(new URL('../data/study-national.json',import.meta.url)),
  library=readJSON(new URL('../data/national.json',import.meta.url))) {
  assert(library.scope==='national-math' && national.length===30, '需要30道私有全国卷题和数学索引');
  const rows=national.flatMap(({paper,n,kind,row},i)=>{
    const entry=library.papers.find(p=>p.id===paper);
    const question=entry?.questions.find(q=>q.n===n);
    assert(question, `全国卷索引中未找到 ${paper}/${n}`);
    return expand('N'+(i+21),kind,row,entry,question);
  });
  const samples=structuredClone([...publicSamples(),...rows]);
  audit(samples);
  return samples;
}

export function audit(samples) {
  const ids=new Set(),groups=new Map(),stems=new Set(),questions=new Set();
  const counts=Object.fromEntries(Object.keys(quotas).map(split=>[split,[0,0,0,0]]));
  let national=0, exceptions=0, observed=0;
  for (const s of samples) {
    const {question:q,answer:a,rule,judgment}=s.unit;
    assert(!ids.has(s.id) && s.group && s.rights && s.reference && s.topic && s.methods.length, `标识重复或材料不完整 ${s.id}`);
    ids.add(s.id);
    if(s.split==='exceptions') {assert(s.expected.score===null && s.expected.code);exceptions++;continue;}
    assert(Object.hasOwn(counts,s.split) && categories.includes(q.kind) && ['original','national'].includes(s.origin));
    const signature=hash([q,rule,s.split,s.origin,s.reference]);
    if(!groups.has(s.group)) {
      const stem=q.stem.normalize('NFKC').replace(/\s/g,'');
      assert(!stems.has(stem) && !questions.has(q.id),'重复母题');
      stems.add(stem);questions.add(q.id);
      compileRule(q,rule);
      groups.set(s.group,{signature,answers:new Set(),variants:new Set()});
      counts[s.split][categories.indexOf(q.kind)]++;
      if(s.origin==='national') national++;
    }
    const group=groups.get(s.group);
    assert.equal(group.signature,signature,`母题跨组或版本冲突 ${s.group}`);
    group.answers.add(hash(a.lines.map(l=>l.text)));group.variants.add(s.tag);
    assert(a.confirmed && (a.status==='blank'?a.lines.length===0 && s.expected.score===0:a.status==='complete' && a.lines.length));
    const t=s.expected;
    assert(t.score===null?t.code:Number.isFinite(t.score)&&t.score>=0&&t.score<=q.max&&Number.isInteger(2*t.score));
    if(q.kind==='written' && a.status!=='blank') {
      assert(judgment && t.points && rule.points.every(p=>p.levels.some(l=>l.score===t.points[p.id])));
      assert.equal(Object.values(t.points).reduce((a,b)=>a+b,0),t.score);
      observed++;
    }
  }
  for(const g of groups.values()) assert(g.answers.size===5 && g.variants.size===5,'每道母题必须包含五种独立作答');
  assert.deepEqual(counts,quotas);assert.equal(national,30);assert.equal(exceptions,4);assert.equal(samples.length,254);
  return {counts, national, original:groups.size-national, samples:samples.length-exceptions, exceptions,
    observed, annotated:samples.length-exceptions,teacherAdjudicated:0};
}

// A separate, write-once private manifest. A changed dataset cannot silently create a new blind run.
export function manifest(samples) {
  const summary=audit(samples);
  const splits=Object.fromEntries([...Object.keys(quotas),'exceptions'].map(k=>[k,hash(samples.filter(s=>s.split===k))]));
  return {version:studyVersion,engine:format,summary,splits,id:hash([studyVersion,format,splits])};
}
export function lockStudy(samples, file, create=false) {
  const current=manifest(samples);
  if(create) writeFileSync(file,JSON.stringify(current,null,2)+'\n',{flag:'wx'});
  const locked=readJSON(file);
  assert.deepEqual(current,locked,'冻结集或规则已改变，停止评测，请另立版本并复核分组');
  return current;
}
