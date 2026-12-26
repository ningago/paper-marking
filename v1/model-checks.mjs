import {readFileSync} from 'node:fs';
import {buildBatch} from './evaluation/batch.mjs';
import {material,decode,studyInstructions} from './evaluation/experiments.mjs';
import {compare,stats} from './evaluation/evaluate.mjs';
import {validate} from './model.mjs';
import {requireThat as check} from './store.mjs';

const samples=buildBatch().filter(s=>s.split==='dev');
// Rotate through different mother questions before returning to another answer to the same question.
const sequence=[0,6,1,7,8,2,3,4,5,9];
const order=Array.from({length:50},(_,i)=>samples[sequence[i%10]*5+(i%10+Math.floor(i/10))%5]);
const answer='(x-2)(x-3)=0，所以 x=2 或 x=3。';
export function checks(level,size){
  check(['T0','T1','T2','T3','T4'].includes(level),'测试类型错误');
  if(level==='T0')return [];
  if(level==='T4'){
    check([5,20,50].includes(size),'请选择 5、20 或 50 份样本');
    return order.slice(0,size).map(sample=>{
      const arm=sample.unit.question.kind==='written'&&sample.unit.answer.lines.length?'points':'direct';
      return {sample,arm,req:{instructions:studyInstructions[arm],pages:[],maxTokens:1800,
        context:JSON.stringify([{k:1,...material(sample,arm,samples)}])}};
    });
  }
  const req={pages:[],maxTokens:256};
  if(level==='T1')Object.assign(req,{instructions:'仅返回 JSON 对象 {"ok":true}',context:'连接检查'});
  if(level==='T2')Object.assign(req,{
    pages:[1,2].map(n=>({type:'question',data:'data:image/jpeg;base64,'+readFileSync(new URL('./evaluation/print-'+n+'.jpg',import.meta.url)).toString('base64')})),
    instructions:'转写两页数学选项，返回 JSON 对象。使用 ASCII 的 sqrt(n)、log_b(n)、sin(pi/n)、下标 _ 和指数 ^，省略乘号，分数用 / 表示。不要解题。',
    context:'按题号和选项返回 {"1A":"公式","1B":"公式","2A":"公式","2B":"公式"}',maxTokens:512});
  if(level==='T3')Object.assign(req,{context:'第 1 题（4 分）解方程 x²−5x+6=0。学生作答 '+answer,
    instructions:'请批阅并仅返回 JSON 对象，结构 {"items":[{"id":"1","page":1,"score":数字,"max":4,"evidence":"学生原文逐字片段","reason":"评分理由"}],"tips":[]}。',maxTokens:768});
  return [{req}];
}
export function inspect(level,job,raw){
  if(level==='T1')return {pass:raw?.ok===true};
  if(level==='T2'){
    const expected={'1A':'a_2=sqrt(17)/5','1B':'f(x)=x^3-8x','2A':'log_2(32)=5','2B':'sin(pi/6)<3/4'};
    const matches=Object.entries(expected).map(([key,value])=>{
      const actual=typeof raw?.[key]==='string'?raw[key].replace(/\s/g,'').replaceAll('−','-'):'';
      return {key,expected:value,result:actual===value?'正确':actual?'不匹配':'遗漏'};
    });
    return {pass:matches.every(x=>x.result==='正确'),matches};
  }
  if(level==='T3'){
    try{
      const {items}=validate(raw,1,false,'quick');
      const item=items[0];
      return {pass:items.length===1&&item.id==='1'&&item.max===4&&item.score!==null&&answer.includes(item.evidence)};
    }catch{return {pass:false};}
  }
  const {sample,arm}=job;
  const item=decode({arm,ids:[sample.id]},raw,samples)[sample.id];
  const errors=compare(sample.expected,item,arm==='points');
  const points=arm==='points'?Object.entries(sample.expected.points??{}):[];
  return {group:sample.group,expected:sample.expected,max:sample.unit.question.max,
    result:{errors,score:item?.score,error:item?.error||(!item?'MISSING':undefined)},
    points:points.length,correct:points.filter(([id,n])=>item?.points?.find(x=>x.id===id)?.score===n).length};
}
export function summarizeTest(level,rows,total){
  if(!rows.length)return {pass:level==='T0'};
  if(level!=='T4')return rows[0];
  const data=stats(rows,'result'),sum=k=>rows.reduce((n,x)=>n+x[k],0);
  const exact=rows.filter(r=>Number.isFinite(r.result.score)&&r.expected.score===r.result.score).length;
  const falseZero=rows.filter(r=>r.expected.score>0&&r.result.score===0).length;
  const holds=rows.filter(r=>r.result.score===null).length;
  return {...data,exact,falseZero,holds,points:sum('points'),correct:sum('correct'),
    pass:rows.length===total&&!data.missingOrInvalid&&data.scored===data.expectedScores&&!data.unsafe};
}
