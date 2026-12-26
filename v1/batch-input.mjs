import {associate,roles} from './public/regions.js';
import {compileRule} from './scoring/index.mjs';
import {validMax} from './scoring/common.mjs';
import {bind,stamp,short} from './scoring/pipeline.mjs';
import {requireThat,costs} from './store.mjs';

// Only retain the text and the coordinates of manual annotations. Original
// images, filenames, model answers and client-supplied scores are never copied.
function cleanPages(pages){
  requireThat(Array.isArray(pages)&&pages.length>0&&pages.length<=8,'请标注 1 至 8 页');
  return pages.map(p=>{
    requireThat(Array.isArray(p?.regions)&&p.regions.length<=100,'标注区域数量异常');
    const {id,type,rotation}=p;
    requireThat(typeof type==='string','材料类型有误');
    const fingerprint=typeof p.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(p.fingerprint)?p.fingerprint:null;
    const regions=p.regions.map(r=>{
      requireThat(typeof r?.role==='string'&&typeof r?.source==='string'&&r.source.length<=2000&&Array.isArray(r.labels)&&r.labels.length<=30,'请核对标注和转写长度');
      const {id,labels,role,box,part=1,total=1}=r;
      return {id,labels,role,box,part,total,source:r.source.trim(),chosen:r.chosen===true,obscured:r.obscured===true};
    });
    return {id,type,rotation,regions,fingerprint};
  });
}
const rootOf=label=>label.split('(')[0];
const join=refs=>refs.map(x=>x.source).join('\n');
const refsOf=row=>Object.keys(roles).flatMap(role=>row[role]);
function buildUnit(row,option,pages,dependencies){
  const {label}=row,{kind,max,state}=option;
  const refs=refsOf(row).map(({id,page,pageId,role,box,part,total})=>({id,page,pageId,role,box,part,total,rotation:pages[page-1].rotation}));
  const stem=join([...row.shared,...row.question]);
  const material=row.rubric.length?{text:join(row.rubric),page:row.rubric[0].page}:undefined;
  const id='q'+label.replace('(','_').replace(')','');
  const question=stamp({id,label,stem,kind,max,source:'人工核对',material,refs:refs.filter(r=>r.role!=='answer'),
    dependencies:dependencies.map(d=>({id:d.question.id,version:d.question.version}))});
  const blank=state==='blank';
  const lines=row.answer.flatMap(r=>r.source.split('\n').filter(t=>t.trim()).map(text=>({type:'answer',page:r.page,region:r.id,text}))).map((l,i)=>({...l,id:'L'+(i+1)}));
  const answer=stamp({...bind(question),confirmed:state==='confirm'||blank,status:blank?'blank':'complete',lines,
    refs:refs.filter(r=>r.role==='answer'),dependencies:dependencies.map(d=>d.answer.version)});
  const unit={question,answer,material};
  const issues=row.issues.filter(x=>!(blank&&x==='未找到作答'));
  if(refsOf(row).some(r=>!r.source&&(!blank||r.role!=='answer')))issues.push('片段缺少转写');
  if(blank&&lines.length)issues.push('空白与现有作答冲突');
  if(!validMax(max))issues.push('请核对满分');
  if(dependencies.some(d=>d.review))issues.push('依赖的小问尚未核对');
  if(state==='hold'||issues.length)unit.review=issues.length?'INCOMPLETE':'USER_HOLD';
  return {unit,refs,issues};
}
export function prepare(b,previous){
  requireThat(b.subject==='math'&&['quick','detail'].includes(b.mode)&&short(b.title,70),'请核对科目、模式和名称');
  const pages=cleanPages(b.pages);
  let mapped;
  try{mapped=associate(pages);}catch(e){requireThat(false,e instanceof TypeError?'标注格式有误':e.message);}
  requireThat(mapped.length&&mapped.length<=30&&new Set(mapped.map(r=>rootOf(r.label))).size<=12,'每批支持 1 至 12 道大题，最多 30 个计分项');
  requireThat(Array.isArray(b.options)&&b.options.length===mapped.length,'请逐题核对本批范围');
  requireThat(b.parent==null||typeof b.parent==='string'&&/^[a-f0-9-]{36}$/.test(b.parent),'修订批次无效');
  const old=b.parent?previous(b.parent):null;
  const reason=short(b.reason,200);
  if(old){
    requireThat(old.batch.pages.every((page,i)=>page.id===pages[i]?.id&&page.fingerprint===pages[i].fingerprint),'请保留原页内容及顺序，补页可追加到末尾');
    requireThat(reason&&b.mode===old.batch.mode,'修订须说明原因并沿用原批阅模式');
    requireThat(old.units.every(u=>mapped.some(r=>r.label===u.question.label)),'修订不能移除原题号');
  }
  const options=[],rows=[];
  for(const row of mapped.sort((a,b)=>a.label.localeCompare(b.label,'en',{numeric:true}))){
    const {label}=row;
    const opt=b.options.find(o=>o?.label===label);
    requireThat(opt&&['confirm','hold','blank'].includes(opt.state)&&['multi','single','fill','written'].includes(opt.kind),'请核对每个题号的题型和确认状态');
    const {state,kind,depends=[]}=opt;
    requireThat(Array.isArray(depends)&&new Set(depends).size===depends.length&&depends.every(d=>rows.some(x=>x.label===d&&x.group===rootOf(label))),'仅可引用同题的前序小问');
    const option={label,kind,state,depends,max:validMax(opt.max)?opt.max:null};
    options.push(option);
    const dependencies=depends.map(d=>rows.find(x=>x.label===d).unit);
    const {unit,refs,issues}=buildUnit(row,option,pages,dependencies);
    const prior=old?.units.find(u=>u.question.id===unit.question.id);
    const same=prior&&prior.question.version===unit.question.version;
    const meta=old?.batch.rows.find(r=>r.label===label);
    if(same&&prior.answer.version===unit.answer.version&&meta.state===state&&!meta.failure&&JSON.stringify(meta.issues)===JSON.stringify(issues)){
      rows.push({...meta,unit:prior,reused:b.parent});continue;
    }
    if(same&&prior.rule&&!prior.review&&!unit.review&&!meta.failure){
      try{compileRule(unit.question,prior.rule);unit.rule=prior.rule;}catch{/* Rebuild invalid rules. */}
    }
    const stage=unit.review?null:!unit.rule?'rules':state!=='blank'&&kind==='written'?'judge':null;
    if(unit.rule&&kind!=='written'&&prior.notes?.solution)unit.notes={solution:prior.notes.solution};
    rows.push({label,group:rootOf(label),state,refs,unit,issues,stage,attempts:[],changed:!!prior});
  }
  requireThat(rows.some(r=>!r.reused&&!r.unit.review),'没有新增或已修改的可批题目，请检查转写、满分、缺页和确认状态');
  const compareRid=b.compareRid??null;
  requireThat(compareRid===null||typeof compareRid==='string'&&/^[a-f0-9-]{36}$/.test(compareRid),'对照任务编号无效');
  const bounded=(n,max)=>Number.isSafeInteger(n)&&n>=0&&n<=max?n:null;
  const manual=bounded(b.manual,86400000),edits=bounded(b.edits,1000);
  const cost=rows.some(r=>r.stage)?costs[b.mode]:0;
  return {manual,edits,compareRid,title:b.title.trim(),mode:b.mode,rid:b.rid,root:old?.batch.root??b.rid,parent:old?b.parent:null,reason:old?reason:'',
    created:Date.now(),expires:Date.now()+86400000,cost,step:0,retried:false,pages,options,rows};
}
