import {layouts} from './layout-examples.mjs';
import {initializeLayout,layoutActions,changeLayout,validateLayout,proofUnit} from './layout.mjs';
import {randomUUID} from 'node:crypto';
import {digest,requireThat} from './store.mjs';
import {scoreSheet} from './scoring/index.mjs';
import {conflict,counts,eligible,fields} from './public/review-state.js';

// Self-authored mock sheets. The source is what was printed on the student's
// page. The transcription is deliberately imperfect. Keys stay on this server.
const examples = {
  ...layouts,
  choices:{title:'多选题核对', rows:[
    {label:'9',kind:'multi',max:6,stem:'下列数中，哪些是有理数？',options:['$-2$','$\\sqrt{2}$','$0$','$1/3$'],source:'ACD',read:'AD',key:'ACD',partial:3},
    {label:'10',kind:'multi',max:6,stem:'下列函数中，哪些是偶函数？',options:['$y=x$','$y=x^2$','$y=|x|$','$y=x^3$'],source:'C',key:'BC',partial:null},
    {label:'11',kind:'multi',max:6,stem:'哪些数满足 $x^2<4$？',options:['$-1$','$0$','$3$','$2$'],source:'AD',key:'AB',partial:3}
  ]},
  gaps:{title:'填空题与缺页', rows:[
    {label:'12',kind:'fill',max:5,stem:'计算 $\\sqrt{25}+1$。',source:'6',key:'6'},
    {label:'13',kind:'fill',max:5,stem:'若 $2x+6=0$，求 $x$。',source:'-3',read:'3',issue:'负号可能漏读',key:'-3'},
    {label:'14',kind:'fill',max:5,stem:'计算 $2^3$。',source:'',issue:'疑似空白',key:'8'},
    {label:'15',kind:'fill',max:5,stem:'求 $\\frac{1}{2}+1$ 的值。',source:null,issue:'缺少答卷页',key:'3/2'}
  ]}
};
const hash = data => digest(JSON.stringify(data));
const schema = 'checklist/1.2-A';
const sample = name => {
  requireThat(typeof name==='string' && Object.hasOwn(examples,name),'核对样例不存在');
  return examples[name];
};
export function createReview(name) {
  const {title,rows}=sample(name);
  const draft={schema,name,title,rid:randomUUID(),revision:0,rows:rows.map((q,i)=>{
    const original={stem:q.stem,max:String(q.max),answer:q.read??q.source??''};
    return {id:`${name}-${i+1}`,label:q.label,kind:q.kind,original,...original,options:q.options??[],
      page:1,region:`row-${i+1}`,source:q.source,missing:q.source===null,issue:q.issue??'',
      state:'open',confirmedAt:null,changes:[]};
  })};
  if(Object.hasOwn(layouts,name))initializeLayout(draft,layouts[name]);
  return draft;
}

function checkEdits(rows,edits,now) {
  requireThat(Array.isArray(edits) && edits.length===rows.length,'请提交完整题目清单');
  const byId=new Map(edits.map(x=>[x?.id,x]));
  for (const row of rows) {
    const edit=byId.get(row.id);
    requireThat(edit && fields.every(k=>typeof edit[k]==='string') && edit.stem.length<=300 &&
      edit.max.length<=6 && edit.answer.length<=80, '核对内容不完整、题号重复或文字过长');
    const next={stem:edit.stem.trim(),max:edit.max.trim(),answer:edit.answer.trim()};
    if(row.kind==='multi') {
      const letters=next.answer.toUpperCase().replace(/\s/g,'');
      requireThat(/^[A-D]{0,4}$/.test(letters)&&new Set(letters).size===letters.length,'选项须为不重复的 A 至 D');
      next.answer=[...letters].sort().join('');
    }
    requireThat(!row.missing || next.answer===row.answer,'缺页时请保留待核或排除本题');
    for (const k of fields) if(row[k]!==next[k]) {
      row.changes.push({field:k,from:row[k],to:next[k],at:now,source:'user'});
      row[k]=next[k];row.state='open';row.confirmedAt=null;
    }
  }
}
function confirm(row,blank,now) {
  requireThat(!row.missing,'未找到作答，不能确认或记零');
  requireThat(!row.blocked,row.blocked);
  requireThat(!conflict(row),
    '题干或满分与样例不符，请对照题目还原，或保留待核');
  if(blank) requireThat(row.source===''&&!row.answer,'仅可确认原页中明确留空的题');
  else {
    requireThat(row.answer,'请填写作答、确认未答或保留待核');
    if(row.kind==='fill')requireThat(/^[+−-]?\d+(?:\.\d+|\/[1-9]\d*)?$/.test(row.answer),'请核对数值或分数，无法辨认时保留待核');
  }
  row.state=blank?'blank':'confirmed';row.confirmedAt=now;
}
export function updateReview(draft,request,now=Date.now()) {
  const next=structuredClone(draft);
  checkEdits(next.rows,request.edits,now);
  const {action,id}=request;
  if(layoutActions.includes(action))changeLayout(next,request,now);
  else if(action==='bulk') {
    for(const row of next.rows.filter(eligible))confirm(row,false,now);
  }else if(action!=='save') {
    const row=next.rows.find(x=>x.id===id);
    requireThat(row && ['confirm','blank','hold','exclude','reopen'].includes(action),'请选择有效的题目和核对操作');
    requireThat(!(row.unselected && next.layout.groups[row.group] && action!=='exclude'),'请先切换选做题');
    if(action==='confirm'||action==='blank')confirm(row,action==='blank',now);
    else {row.state={hold:'hold',exclude:'excluded',reopen:'open'}[action];row.confirmedAt=null;}
  }
  next.revision++;
  return next;
}

export function gradeReview(draft) {
  const example=sample(draft.name);
  if(example.pages)validateLayout(draft,example);
  const stats=counts(draft.rows);
  requireThat(!stats.open,'仍有待确认题目，请逐题处理或保留待核');
  requireThat(stats.ready,'没有可批题目，请至少确认一道题');
  const units=[],excluded=[];
  const audit=[];
  for(const [i,q] of example.rows.entries()) {
    const row=draft.rows[i];
    requireThat(row?.id===`${draft.name}-${i+1}` && row.label===q.label,'核对清单与样例不一致');
    requireThat(row.original.stem===q.stem && row.original.max===String(q.max) &&
      (example.pages || row.source===q.source && row.original.answer===(q.read??q.source??'')),'样例已更新，请重置后重新核对',409);
    const {id,label,state,original,answer,changes,confirmedAt}=row;
    audit.push({unitId:id,id:label,state,original,answer,changes,confirmedAt,
      ...(row.refs?{refs:row.refs,materials:row.materials,linkVersion:row.linkVersion,group:row.group}:{} )});
    if(state==='excluded'){excluded.push({unitId:id,id:label,reason:'用户主动排除'});continue;}
    const held=state==='hold',blank=state==='blank';
    requireThat(held || (confirmedAt && !row.missing && !conflict(row) && (state==='confirmed'||blank)),'该题尚未确认');
    const question={id,label,kind:q.kind,max:q.max,stem:q.stem,source:example.title,version:hash([draft.schema,id,q.stem,q.options,q.max,...(row.materials??[])])};
    const binding={questionId:id,questionVersion:question.version};
    if(q.kind==='written'){
      units.push(proofUnit(row,q,question,binding,held));continue;
    }
    const rule={...binding,key:q.key,max:q.max,source:'key',ref:`自拟练习 · 第 ${label} 题`,blankIsZero:true,
      ...(q.kind==='multi'?{partial:q.partial}:{compare:'number'})};
    rule.version=hash(rule);
    const line={id:row.region,type:'answer',page:row.page,region:row.region,text:original.answer||answer};
    if(answer!==original.answer && !held)line.corrected=answer;
    const response={...binding,status:held?'incomplete':blank?'blank':'complete',confirmed:!held,
      lines:blank||row.missing||!line.text?[]:[line]};
    response.version=hash(response);
    const review=row.missing?'INCOMPLETE':row.blocked||row.materialConflict||conflict(row)?'CONFLICT':held?'USER_HOLD':null;
    units.push({question,rule,answer:response,...(review?{review}:{})});
  }
  const checklist={schema:draft.schema,revision:draft.revision,audit,excluded};
  if(draft.layout)checklist.layout=draft.layout;
  const record=scoreSheet({schema:1,units,checklist});
  const {items,summary}=record.report;
  const all=[...items,...excluded].map(x=>x.unitId);
  requireThat(all.length===draft.rows.length && new Set(all).size===all.length &&
    draft.rows.every(row=>all.includes(row.id)) && summary.graded+summary.pending===stats.total,
    '清单与批阅结果不一致，未生成报告');
  return record;
}
