import {layouts} from './layout-examples.mjs';
import {associate} from './public/regions.js';
import {digest,requireThat} from './store.mjs';

const fingerprint=value=>digest(JSON.stringify(value));
const normalize=text=>text.normalize('NFKC').replace(/\s/g,'');
const reopen=r=>{r.state='open';r.confirmedAt=null;};
export const layoutNames=Object.fromEntries(Object.entries(layouts).map(([k,v])=>[k,v.title]));
export function initializeLayout(draft,example){
  draft.schema='checklist/1.2-B';
  const pages=structuredClone(example.pages.filter(p=>p.id!==example.supplement));
  const shared=pages.flatMap(p=>p.regions).filter(x=>x.role==='shared');
  draft.layout={pages,selected:{},groups:{},supplement:!!example.supplement,
    materials:Object.fromEntries(shared.map(r=>[r.id,r.read??r.source])),history:[]};
  reconcileLayout(draft,example);
}
function reconcileLayout(draft,example){
  const {pages,selected,groups,materials}=draft.layout;
  const links=associate(pages,example.rows.map(q=>q.label),selected);
  requireThat(links.length===draft.rows.length,'存在未归属的区域，请检查题号');
  for(const [i,row] of draft.rows.entries()){
    const {question,answer,shared,rubric,issues,alternatives}=links[i];
    const {group}=example.rows[i];
    const refs=[...question,...answer,...shared,...rubric].map(({id,pageId,page,role,box,part,total})=>({id,pageId,page,role,box,part,total}));
    const values=shared.map(x=>({id:x.id,text:materials[x.id]}));
    const source=answer.length?answer.map(x=>x.source).join('\n'):null;
    const read=answer.map(x=>x.read??x.source).join('\n');
    const version=fingerprint([refs,values,issues,refs.map(ref=>pages[ref.page-1].rotation),group?groups[group]:null]);
    if(row.linkVersion===version)continue;
    if(row.linkVersion)reopen(row);
    if(!row.linkVersion||row.region!==answer[0]?.id||row.original.answer!==read){
      row.original.answer=read;row.answer=read;
    }
    row.linkVersion=version;
    row.refs=refs;row.materials=values;row.source=source;row.page=answer[0]?.page??null;row.region=answer[0]?.id??null;
    row.alternatives=alternatives.map(x=>({id:x.id,page:x.page,source:x.source}));
    row.missing=issues.some(t=>/缺失|未找到/.test(t));
    row.group=group??null;
    row.unselected=!!group && groups[group]!==row.label;
    if(row.unselected && groups[group])row.state='excluded';
    row.blocked=issues.join('。') || (row.unselected?'请先指定计入哪道选做题':'');
    row.materialConflict=shared.some(x=>normalize(materials[x.id])!==normalize(x.source));
    row.issue=row.blocked || (row.materialConflict?'共享材料与图示不符，按原图修订后才能出分':
      answer.some(x=>x.low)?'低清晰度，请逐字核对':source===''?'疑似空白':source!==read?'转写疑似有误，请对照原页':
      answer.length>1?'请逐页核对推导顺序':group?'选做题请单独确认':alternatives.length?'请核对所选答卷版本':shared.length?'请核对共享材料':'');
  }
}
export const layoutActions=['supplement','chooseAnswer','chooseOptional','material','rotate'];
export function changeLayout(draft,{action,id,region,value,pageId},now){
  const example=layouts[draft.name],layout=draft.layout;
  const row=draft.rows.find(x=>x.id===id);
  requireThat(example&&layout&&row,'题目与版面不匹配');
  const log={at:now,action,id};
  if(action==='supplement'){
    requireThat(layout.supplement,'没有待补的样例页');
    const page=example.pages.find(p=>p.id===example.supplement);
    layout.pages.push(structuredClone(page));layout.supplement=false;log.pageId=page.id;
  }else if(action==='chooseAnswer'){
    requireThat(row.alternatives.some(x=>x.id===region),'请从本题候选作答中选择');
    log.from=layout.selected[row.label]??null;log.to=region;layout.selected[row.label]=region;
  }else if(action==='chooseOptional'){
    requireThat(row.group,'该题不属于选做组');
    log.from=layout.groups[row.group]??null;log.to=row.label;layout.groups[row.group]=row.label;
  }else if(action==='material'){
    requireThat(row.materials.some(x=>x.id===region)&&typeof value==='string'&&value.trim()&&value.length<=160,'共享材料或修订值无效');
    log.region=region;log.from=layout.materials[region];log.to=value.trim();layout.materials[region]=log.to;
  }else if(action==='rotate'){
    const p=layout.pages.find(x=>x.id===pageId);
    requireThat(p && p.regions.some(r=>r.upright!==undefined),'该页无需校正方向');
    log.pageId=p.id;log.from=p.rotation;log.to=p.rotation=(p.rotation+90)%360;
  }
  layout.history.push(log);
  reconcileLayout(draft,example);
}

export function validateLayout(draft,example){
  const next=structuredClone(draft);
  const pages=example.pages.filter(p=>!draft.layout.supplement||p.id!==example.supplement);
  requireThat(fingerprint(pages)===fingerprint(next.layout.pages.map(p=>({...p,rotation:0}))), '样例版面已变更，请重置',409);
  reconcileLayout(next,example);
  for(const [i,r] of draft.rows.entries()){
    requireThat(next.rows[i].linkVersion===r.linkVersion,'区域关联已过期，请重新核对',409);
    requireThat(!r.blocked || ['hold','excluded'].includes(r.state),'异常区域未核对');
    if(r.group && r.state!=='excluded')requireThat(draft.layout.groups[r.group]===r.label,'请指定一道选做题，或排除整组');
  }
}

// This is a regression fixture with a fixed judgment, never a general proof grader.
export function proofUnit(row,q,question,binding,held){
  const refs=row.refs.filter(x=>x.role==='answer');
  const values=row.answer.split('\n');
  const lines=refs.map((r,i)=>({type:'answer',id:r.id,region:r.id,page:r.page,text:q.proof[i],
    ...(values[i]!==q.proof[i]&&!held?{corrected:values[i]??''}:{})}));
  const answer={...binding,confirmed:!held,status:held?'incomplete':'complete',lines};
  answer.version=fingerprint([answer,row.answer]);
  if(held||row.answer!==q.proof.join('\n'))return {question,answer,review:row.missing?'INCOMPLETE':held?'USER_HOLD':'UNCERTAIN'};
  const points=['配成完全平方','应用平方的非负性'].map((target,i)=>({id:`s${i}`,target,max:3,
    levels:[{id:'none',condition:'未给出依据',score:0},{id:'full',condition:target,score:3}]}));
  const rule={...binding,max:q.max,source:'simulated',ref:'固定证明样例 · 预设判定',points,paths:[{id:'proof',points:points.map(p=>p.id)}]};
  rule.version=fingerprint(rule);
  const marks=points.map((p,i)=>({id:p.id,level:'full',reason:p.target,evidence:[{line:lines[i].id,quote:q.proof[i]}]}));
  return {question,rule,answer,judgment:{...binding,answerVersion:answer.version,ruleVersion:rule.version,paths:[{id:'proof',marks}]}};
}
