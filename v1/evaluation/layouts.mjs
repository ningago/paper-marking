import {createReview,updateReview,gradeReview} from '../review.mjs';
import {layouts} from '../layout-examples.mjs';
import {replay} from '../scoring/index.mjs';
import {isDeepStrictEqual} from 'node:util';

// Independently specified expected outcomes, including missing-page and
// elective decisions. null is academic review. '-' denotes exclusion.
export const cases={
  b01:{expected:[5,5]},b02:{expected:[5,0]},
  b03:{expected:[6,6,6],fix:{'9':'ACD'}},b04:{expected:[6,6,6],fix:{'10':'BC'}},
  b05:{expected:[5,5],fix:{'3':'-1/2'}},b06:{expected:[5,5],fix:{'5':'-1'}},
  b07:{expected:[5,6]},b08:{expected:[5,5,5]},b09:{expected:[5,0,null]},
  b10:{expected:[5,5,'-']},b11:{expected:[5,5]},b12:{expected:[5,null],fix:{'3':'-1/2'}}
};
export function change(draft,action,label,params={},edits={}){
  const row=draft.rows.find(r=>r.label===label);
  return updateReview(draft,{action,id:row?.id,...params,edits:draft.rows.map(({id,stem,max,answer})=>({id,stem,max,answer,...(id===row?.id?edits:{})}))},1000+draft.revision);
}
// The raw condition is an offline counterfactual. No HTTP path invokes it.
export function exercise(name,condition){
  const example=layouts[name];let d=createReview(name);
  const raw=condition==='raw';
  if(name==='b07'&&!raw)d=change(d,'supplement','17');
  if(name==='b08'&&!raw)d=change(d,'material','18(1)',{region:'p1r1',value:'AC=3，BC=4'});
  if(name==='b10'){
    d=change(d,'chooseOptional','21');
    if(!raw)d=change(d,'chooseAnswer','21',{region:'p3r1'});
  }
  if(name==='b11'&&!raw)d=change(d,'rotate','1',{pageId:'p2'});
  for(const {label} of example.rows){
    const row=d.rows.find(r=>r.label===label);
    if(row.state==='excluded')continue;
    const action=row.blocked?'hold':row.source===''?(raw?'hold':'blank'):'confirm';
    const answer=condition==='reference'?row.source:condition==='corrected'?cases[name].fix?.[label]:undefined;
    d=change(d,action,label,{},answer!=null&&!row.blocked?{answer}:{});
  }
  const ready=d.rows.some(r=>['confirmed','blank'].includes(r.state));
  const record=ready?gradeReview(d):null;
  const summary=record?.report.summary??{graded:0,pending:d.rows.filter(r=>r.state!=='excluded').length,score:null,max:null};
  const rows=d.rows.map(row=>{
    const item=record?.report.items.find(x=>x.unitId===row.id);
    return {label:row.label,refs:row.refs.map(x=>x.id),original:row.original.answer,answer:row.answer,state:row.state,
      result:row.state==='excluded'?'-':item?.score??null,reason:row.blocked||item?.reason||'已排除'};
  });
  return {summary,rows,replay:!record||isDeepStrictEqual(record,replay(JSON.parse(JSON.stringify(record))))};
}
export function evaluateLayouts(){
  return Object.entries(cases).map(([name,{expected}])=>{
    const run={name,title:layouts[name].title,expected};
    for(const k of ['reference','raw','corrected'])run[k]=exercise(name,k);
    run.ok=['reference','corrected'].every(k=>isDeepStrictEqual(run[k].rows.map(r=>r.result),expected)) &&
      ['reference','raw','corrected'].every(k=>run[k].replay) && isDeepStrictEqual(run.reference.summary,run.corrected.summary);
    return run;
  });
}
