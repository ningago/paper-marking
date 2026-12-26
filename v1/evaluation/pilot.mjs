import {buildBatch} from './batch.mjs';
import {evaluate} from './evaluate.mjs';
import {evaluateLayouts} from './layouts.mjs';
import {layouts} from '../layout-examples.mjs';
import {prepare} from '../batch-input.mjs';
import {accept,requestFor} from '../scoring/batch.mjs';
import {scoreUnit} from '../scoring/index.mjs';

// Use fixed rule & observation fixtures as provider replies. No expected score,
// variant identifier or student text is passed to the rules stage.
function replayBatch({question:q,rule,answer,judgment}){
  const {label,kind,max}=q,blank=answer.status==='blank';
  const region=(role,source)=>({id:role,labels:[label],role,source,box:[0,0,1,1]});
  const page=(type,...regions)=>({type,id:type,rotation:0,regions});
  const blankQuote=rule.blankIsZero?'空白记 0 分':'',partialQuote=rule.partial!=null?`漏选得 ${rule.partial} 分`:'',
    multipleQuote=rule.multipleIsWrong?'多涂记 0 分':'';
  const material=[blankQuote,partialQuote,multipleQuote,rule.key].filter(Boolean).join('，');
  const {rows}=prepare({title:'离线对照',subject:'math',mode:'quick',options:[{label,kind,max,state:blank?'blank':'confirm'}],
    pages:[page('mixed',region('question',q.stem),region('answer',answer.lines.map(x=>x.text).join('\n'))),page('rubric',region('rubric',material))]});
  const [row]=rows,stages=[];
  while(row.stage&&stages.length<4){
    const {stage,context}=requestFor(rows,rows,row.stage);
    const [{id}]=JSON.parse(context);stages.push(stage);
    const reply=stage.endsWith('rules')?{...rule,id,blankQuote,partialQuote,multipleQuote}:{id,paths:judgment?.paths};
    accept(row,reply,'quick');
  }
  const item=scoreUnit(row.unit).report.items[0];
  return {score:item.score,code:item.code??null,stages};
}
const ratio=(n,total)=>({n,total,rate:total?n/total:null});
const count=(xs,p)=>ratio(xs.filter(p).length,xs.length);
const choice=s=>[...s].sort().join('');
// Explicit answer region targets for the development layouts. A missing page
// stays unmatched. Excluded options do not enter any grading denominator.
const targets={b01:['p1r2','p1r4'],b02:['p2r2','p2r1'],b03:['p2r1','p2r2','p2r3'],b04:['p2r1','p2r2','p2r3'],
  b05:['p2r1','p2r2'],b06:['p2r1','p2r2'],b07:['p2r1','p2r2,p3r1'],b08:['p2r1','p2r2','p2r3'],
  b09:['p2r1','p2r2',''],b10:['p2r1','p3r1'],b11:['p2r1','p2r2'],b12:['p2r1','p2r2']};
const formulaCases={'b05/3':'-1/2','b05/4':'12','b06/5':'-1','b06/6':'8','b12/3':'-1/2'};
export function recognition(runs,key){
  const units=[];let duplicate=0,extra=0;
  for(const run of runs){
    const expected=run.reference.rows.filter(x=>x.state!=='excluded');
    const rows=run[key].rows.filter(x=>x.state!=='excluded');
    const layout=layouts[run.name],regions=layout.pages.flatMap(p=>p.regions);
    extra+=rows.filter(x=>!expected.some(y=>x.label===y.label)).length;
    for(const [i,ref] of expected.entries()){
      const found=rows.filter(r=>r.label===ref.label),row=found[0];
      duplicate+=Math.max(0,found.length-1);
      const def=layout.rows.find(q=>q.label===ref.label),identified=found.length===1;
      const ids=role=>row?.refs.filter(id=>regions.some(r=>r.role===role&&r.id===id))??[];
      const located=identified&&ids('question').length===1&&ids('question')[0]===ref.refs[0];
      const links=ids('answer'),target=targets[run.name][i],formula=formulaCases[run.name+'/'+ref.label];
      units.push({layout:run.name,label:ref.label,group:def.stem,kind:def.kind,identified,located,linked:links.length>0,
        matched:located&&links.join(',')===target,expectedLink:!!target,transcribed:identified&&choice(row.answer)===choice(ref.answer),
        formula:formula?identified&&row.answer===formula:null,reference:ref.result,result:row?.result??null,
        same:identified&&ref.result===row.result,answerChanged:row?.answer!==ref.answer});
    }
  }
  const choices=k=>count(units.filter(u=>u.kind===k),u=>u.transcribed);
  return {groups:new Set(units.map(u=>u.group)).size,units,duplicate,extra,located:count(units,u=>u.located),
    match:count(units.filter(u=>u.linked),u=>u.matched),unmatched:units.filter(u=>u.expectedLink&&!u.linked).length,
    single:choices('single'),multi:choices('multi'),formula:count(units.filter(u=>u.formula!==null),u=>u.formula),
    checklist:count(units,u=>u.identified),same:count(units,u=>u.same),
    scoreChanges:units.filter(u=>!u.same&&u.result!==null&&u.reference!==null).length,
    extraHolds:units.filter(u=>u.result===null&&u.reference!==null).length,
    unsafe:units.filter(u=>u.result!==null&&u.reference===null).length};
}
export function evaluatePilot(){
  const samples=buildBatch(),{report}=evaluate({samples});
  const pairs=samples.filter(x=>x.split==='dev').map(sample=>{
    const base=report.rows.find(r=>r.id===sample.id),next=replayBatch(sample.unit);
    return {id:sample.id,group:sample.group,expected:sample.expected.score,classic:base.direct.score,batch:next.score,
      steps:next.stages,ok:!base.direct.errors.length&&next.score===sample.expected.score&&next.code===(sample.expected.code??null)};
  });
  const runs=evaluateLayouts(),raw=recognition(runs,'raw'),corrected=recognition(runs,'corrected');
  const ok=pairs.every(p=>p.ok)&&runs.every(r=>r.ok)&&!corrected.extra&&!corrected.duplicate&&!corrected.unsafe&&corrected.same.rate===1;
  return {version:'math-pilot/1.2-D',source:'offline-fixtures',requests:0,costYuan:0,manualMs:null,ok,
    pairs,groups:new Set(pairs.map(x=>x.group)).size,layouts:runs.length,raw,corrected};
}
export function markdown(p){
  const ratio=x=>x.total?`${x.n}/${x.total}`:'无样本';
  const show=x=>x??'待核';
  const lines=['# v1.2-D 数学逐题试用对照','',`离线回归${p.ok?'通过':'有差异'}。模型请求 0 次，新增费用 0 元。自动回放没有人工耗时数据。`,
    '整题使用固定快批响应，逐题使用预设规则和证据判定。版面使用自拟标注与模拟错读。这些结果仅检查流程，无法推断真实 OCR 或模型准确率。','',
    `## ${p.layouts} 组版面与 ${p.raw.groups} 道不同题干`, '',
    '|指标|原始模拟转写|核对后|','|---|---:|---:|'];
  for(const [key,name] of Object.entries({located:'题干定位',match:'作答关联匹配',single:'单选集合一致',multi:'多选集合一致',formula:'预标数值或分式原文一致',checklist:'清单对账',same:'与人工基线同分或同待核'})){
    lines.push(`|${name}|${ratio(p.raw[key])}|${ratio(p.corrected[key])}|`);
  }
  for(const [key,name] of Object.entries({duplicate:'重复',extra:'误检',unmatched:'应有作答但未匹配',scoreChanges:'已判分数变化',extraHolds:'新增待核',unsafe:'应待核却出分'}))lines.push(`|${name}|${p.raw[key]}|${p.corrected[key]}|`);
  lines.push('','按版面中的计分项统计，重复题干不视为独立母题。未标注指数和范围的语义保真，不能据此判断达标。','',
    '|版面|题号|人工基线|模拟转写|核对后|','|---|---|---:|---:|---:|');
  p.raw.units.forEach((x,i)=>lines.push(`|${x.layout}|${x.label}|${show(x.reference)}|${show(x.result)}|${show(p.corrected.units[i].result)}|`));
  lines.push('',`## ${p.groups} 道母题的 ${p.pairs.length} 份快批对照`, '',`两流程均符合临时标注 ${p.pairs.filter(x=>x.ok).length}/${p.pairs.length}。`, '',
    '|作答|临时标注|整题|逐题|','|---|---:|---:|---:|');
  for(const x of p.pairs)lines.push(`|${x.id}|${show(x.expected)}|${show(x.classic)}|${show(x.batch)}|`);
  return lines.join('\n')+'\n';
}
