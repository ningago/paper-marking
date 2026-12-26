import {compileRule,scoreUnit} from './index.mjs';
import {ScoringError} from './common.mjs';
import {bind,makeRule,makeJudgment,short,stamp,stagePrompt} from './pipeline.mjs';

const objective=`对 single 单选、multi 多选、fill 填空，仅返回 id、max、key（字符串）、source 和依据 quote。选项用连续大写字母。填空附 compare（number 精确有理数、set 数集、literal 原样）。多选仅在细则明示统一漏选分时附 partial 和逐字引用 partialQuote，禁止猜测。仅在细则明示单选多涂零分时附逐字引用 multipleQuote。仅在明示空白零分时附 blankQuote。`;
const repairable=new Set(['MARKS','UNKNOWN_LEVEL','FIRST_ERROR','EVIDENCE','REASON','MISSING','DUPLICATE_ID','UNKNOWN_PATH','TOTAL','LEVEL','POINT','BAD_PATH','BAD_KEY','PATH_CONFLICT']);
const finding=u=>scoreUnit(u).findings[0];
const inputFor=({question:{id,stem,label,max,kind},material})=>({id,label,kind,stem,max,material});
const baseStage=stage=>stage.replace('check-','');
export function requestFor(rows,targets,stage){
  const base=baseStage(stage);
  const items=targets.map(r=>{
    const u=r.unit, item=inputFor(u);
    if(base!=='rules')item.rule=u.rule;
    if(base==='judge')item.lines=u.answer.lines;
    if(stage!==base)item.check=r.check.reason;
    item.prior=u.question.dependencies.map(d=>{
      const dep=rows.find(x=>x.unit.question.id===d.id).unit;
      return {...inputFor(dep),...(base==='judge'?{lines:dep.answer.lines}:{})};
    });
    return item;
  });
  const instructions=stagePrompt(base)+(base==='rules'?objective:'')+' prior 仅为依赖小问的上下文，不另作答或计分。'+(stage!==base?'仅针对 check 中的异常独立复核，不猜测缺失内容。':'');
  return {stage,instructions,pages:[],context:JSON.stringify(items),maxTokens:8192};
}
function buildRule(u,row){
  const {question:q,material}=u;
  const quoted=s=>!!(short(s)&&material?.text.includes(s.trim()));
  const blankIsZero=quoted(row.blankQuote)&&/(?:空白|未作答|未答)(?:题|卷)?[，、\s]*(?:记|计|为|得|给)?\s*(?:0\s*分|零分|不得分)/.test(row.blankQuote);
  if(q.kind==='written'){
    const {version,...rule}=makeRule(u,row);
    return stamp({...rule,blankIsZero});
  }
  const attached=row.source==='attached'&&quoted(row.quote)&&short(row.key)&&row.quote.includes(row.key);
  const rule={...bind(q),max:row.max,key:short(row.key),source:attached?'attached':'simulated',blankIsZero,
    ref:attached?`上传材料第 ${material.page} 页 · 第 ${q.label} 题`:'依据题干拟定'};
  if(attached)rule.quote=row.quote;
  if(q.kind==='single'&&quoted(row.multipleQuote)&&/多涂(?:记|计|得)?\s*(?:0\s*分|零分|不得分)/.test(row.multipleQuote)){
    rule.multipleIsWrong=true;rule.multipleQuote=row.multipleQuote;
  }
  if(q.kind==='fill')rule.compare=short(row.compare);
  const partial=quoted(row.partialQuote)&&/(?:漏选|部分选对|选对但不全)[，、\s]*(?:记|计|为|得|给)?\s*(\d+(?:\.\d+)?)\s*分/.exec(row.partialQuote);
  if(q.kind==='multi'&&partial&&Number(partial[1])===row.partial){
    rule.partial=row.partial;rule.partialQuote=row.partialQuote;
  }
  return stamp(rule);
}
const levels=judgment=>new Map((judgment?.paths??[]).flatMap(p=>p.marks.map(m=>[JSON.stringify([p.id,m.id]),m.level])));
function describe(u,f){
  if(f.code==='PATH_CONFLICT')return f.reason+' '+f.alternatives.map(a=>`${a.id} ${a.score} 分`).join('、');
  const marks=u.judgment?.paths.flatMap(p=>p.marks.map(m=>`${p.id}/${m.id} ${m.level}`));
  return [f.reason,...(marks??[])].join(' · ').slice(0,500);
}
// A review is limited to one suspect unit. Do not replace conflicting evidence
// with a plausible-looking second answer or average two incompatible paths.
export function accept(r,row,mode){
  const u=r.unit,stage=r.stage,base=baseStage(stage);
  r.stage=null;
  if(base==='explain'){
    const solution=short(row.solution,5000);
    if(!solution||solution==='数学推导及结论')throw Error('missing solution');
    u.notes={...u.notes,solution};return;
  }
  if(row.conflict||row.uncertain){
    u.review=row.conflict?'CONFLICT':'UNCERTAIN';
    if(r.check)r.check.outcome='仍无法确认';
    return;
  }
  if(base==='rules')u.rule=buildRule(u,row);
  else{
    u.judgment=makeJudgment(u,row);
    u.notes={advice:short(row.advice),equivalent:short(row.equivalent)};
  }
  let f;
  if(base==='rules'&&u.question.kind==='written'&&u.answer.status!=='blank'){
    try{compileRule(u.question,u.rule);}
    catch(e){if(!(e instanceof ScoringError))throw e;f=finding(u);}
  }else f=finding(u);
  if(stage!==base){
    const old=levels(r.check.judgment),next=levels(u.judgment);
    const changed=[...old].some(([k,v])=>v!=null&&next.get(k)!==v);
    r.check.outcome=f?describe(u,f):'评分规则校验通过';
    if(changed||r.check.code==='PATH_CONFLICT'||(r.check.rule?.key&&r.check.rule.key!==u.rule.key)){
      u.review='CONFLICT';return;
    }
  }
  if(!f){
    r.stage='judge';return;
  }
  if(f.score===null&&repairable.has(f.code)&&!r.check){
    r.check={code:f.code,reason:f.reason,initial:describe(u,f),rule:u.rule,judgment:u.judgment};
    r.stage='check-'+base;return;
  }
  if(f.score!==null&&mode==='detail')r.stage='explain';
}
