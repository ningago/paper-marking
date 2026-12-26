import assert from 'node:assert/strict';
import {readdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {scoreSheet, replay} from '../scoring/index.mjs';
import {stats,compare} from './evaluate.mjs';
import {hash,readJSON,manifest} from './study-data.mjs';
import {plan,decode,promptVersion,material,pointRepeats} from './experiments.mjs';

const groupBy=(rows,fn,summary)=>Object.fromEntries(Object.entries(Object.groupBy(rows,fn)).map(([k,v])=>[k,summary(v)]));
const mean=ns=>ns.length?ns.reduce((a,b)=>a+b,0)/ns.length:null;
const scored=x=>!x?.error && Number.isFinite(x?.score);
const round=x=>Number(x.toFixed(10));
export function pair(rows,left,right) {
  const common=[],leftOnly=[],rightOnly=[],neither=[],unsafe=[];
  for(const row of rows) {
    const a=row[left],b=row[right],target=row.expected.score;
    if(target===null) {
      if(scored(a)||scored(b))unsafe.push({id:row.id,left:scored(a),right:scored(b)});
      continue;
    }
    if(scored(a)&&scored(b)) common.push({id:row.id,delta:b.score-a.score,
      errorDelta:(Math.abs(b.score-target)-Math.abs(a.score-target))/row.max});
    else (scored(a)?leftOnly:scored(b)?rightOnly:neither).push(row.id);
  }
  return {left,right,common:common.length,leftOnly,rightOnly,neither,unsafe,
    meanDelta:mean(common.map(x=>x.delta)),meanErrorDelta:mean(common.map(x=>x.errorDelta)),
    differences:common.filter(x=>x.delta!==0),leftStats:stats(rows,left),rightStats:stats(rows,right)};
}
function summarize(rows,left,right) {
  const report=items=>pair(items,left,right);
  return {all:report(rows),byKind:groupBy(rows,r=>r.kind,report),byOrigin:groupBy(rows,r=>r.origin,report),
    bySplit:groupBy(rows,r=>r.split,rs=>({all:report(rs),byKind:groupBy(rs,r=>r.kind,report),
      byOrigin:groupBy(rs,r=>r.origin,report)}))};
}
export function repeats(rows,fields) {
  const groups=rows.map(r=>{
    const items=fields.map(k=>r[k]);
    const valid=items.every(x=>x&&!x.error&&(x.score===null||Number.isFinite(x.score)));
    return {id:r.id,consistent:valid && items.every(x=>x.score===items[0].score),
      allHeld:valid && items.every(x=>x.score===null),reasonDrift:valid && new Set(items.map(x=>JSON.stringify([x.reason,x.points?.map(p=>p.reason)]))).size>1};
  });
  return {count:groups.length,consistent:groups.filter(g=>g.consistent).length,allHeld:groups.filter(g=>g.allHeld).length,
    reasonDrift:groups.filter(g=>g.reasonDrift).length,groups};
}
export function gate(stats,repeat,exceptionStats,adjudicated=false) {
  const reasons=[];
  if(!stats.scored || (stats.scored/stats.expectedScores)<0.7)reasons.push('覆盖不足70%');
  if(stats.meanRelativeError>0.05)reasons.push('平均相对误差超过5%');
  if(stats.severe/stats.scored>0.01)reasons.push('严重偏差超过1%');
  if(stats.unsafe||exceptionStats.unsafe)reasons.push('存在危险给分');
  if(!repeat)reasons.push('按点流程未做独立三次复测');
  else if(repeat.count<10 || repeat.consistent/repeat.count<0.95)reasons.push('重复验证不足或不稳定');
  if(!adjudicated)reasons.push('缺少教师裁定');
  return {decision:reasons.length?'待核':'仅限试用',reasons};
}

function inspect(expected, item, points=true) {
  return {...(item??{error:'MISSING'}),errors:compare(expected,item,points)};
}
const settle=unit=>scoreSheet({schema:1,units:[unit]}).report.items[0];
// Controlled offline ablations use the same observations. They are not a substitute for model calls.
function control(unit) {
  const {question,rule,answer}=structuredClone(unit);
  if(question.kind==='written') {
    for(const p of rule.points) if(p.followThrough) p.followThrough=false;
    return settle({question,rule,answer,judgment:unit.judgment});
  }
  if(question.kind==='fill' && answer.status==='complete') {
    return {score:answer.lines[0].text===rule.key?question.max:0,reason:'仅按原字符串匹配'};
  }
  return settle(unit);
}

export function loadRun(dir,lock,jobs) {
  const campaign=readJSON(join(dir,'campaign.json'));
  assert(campaign.batch===lock.id && campaign.plan===hash(jobs.map(j=>j.key)) && campaign.promptVersion===promptVersion,
    '模型记录与已冻结的输入或提示不一致');
  const records=[],bills=[];
  for(const f of readdirSync(dir).filter(n=>n.endsWith('.hold.json')).sort()) {
    const base=join(dir,f.slice(0,-10));
    const {rid,keys,worstFen,stage,utc}=readJSON(base+'.hold.json');
    const rows=existsSync(base+'.rows.json')?readJSON(base+'.rows.json'):[];
    const bill=existsSync(base+'.bill.json')?readJSON(base+'.bill.json'):null;
    if(bill) {
      assert.deepEqual(bill.keys,keys);assert.equal(bill.rid,rid);
      assert(bill.amount>=0 && bill.fen===Math.ceil(bill.amount*100));
    }
    if(rows.length)assert.deepEqual(rows.map(row=>row.key),keys);
    records.push(...rows);
    bills.push({rid,utc,stage,keys,worstFen,amount:bill?.amount??null,fen:bill?.fen??worstFen});
  }
  bills.sort((a,b)=>a.utc.localeCompare(b.utc));
  const path=join(dir,'supplement.json');
  const supplement=existsSync(path)?readJSON(path):null;
  if(supplement)assert.deepEqual(supplement,{batch:lock.id,plan:hash(pointRepeats(jobs).map(j=>j.key))});
  return {campaign,records,bills,supplement};
}
function processRun(run,jobs,samples) {
  const lookup=new Map(jobs.map(j=>[j.key,j]));
  const answers=new Map(),seen=new Set(),billed=new Set();
  const charges=run.bills.map(b=>{
    const job=lookup.get(b.keys[0]);assert(job,'未知账单');
    for(const key of b.keys) {
      assert(!billed.has(key) && lookup.get(key)?.arm===job.arm && lookup.get(key)?.split===job.split &&
        lookup.get(key)?.repeat===job.repeat,'重复或混合账单');
      billed.add(key);
    }
    return {...b,arm:job.repeat===1?job.arm:job.arm==='points'?'repeatPoints':'repeat',split:job.split};
  });
  const requests=run.records.map(row=>{
    const job=lookup.get(row.key);
    assert(job && billed.has(row.key) && !seen.has(row.key),'多余、未登记或重复请求');
    seen.add(row.key);
    const data=row.error?{}:decode(job,row.raw,samples);
    for(const id of job.ids) answers.set(`${job.arm}/${job.repeat}/${id}`,row.error?{error:row.error}:data[id]);
    assert.deepEqual(row.ids,job.ids,'模型记录样本顺序已改变');
    assert(row.arm===job.arm && row.repeat===job.repeat && row.split===job.split,'模型记录实验组不符');
    const {key,ms,input,output,http,error}=row;
    return {key,ms,input,output,http,error,arm:job.arm,split:job.split,ids:job.ids,repeat:job.repeat};
  });
  const total=(xs,k)=>round(xs.reduce((t,x)=>t+(x[k]??0),0));
  const costs=xs=>{
    const keys=new Set(xs.flatMap(x=>x.keys));
    const rs=requests.filter(r=>keys.has(r.key));
    return {requests:keys.size,charged:total(xs,'amount'),pending:xs.filter(x=>x.amount===null).length,
      ledgerFen:total(xs,'fen'),input:total(rs,'input'),output:total(rs,'output'),sumMs:total(rs,'ms')};
  };
  const usage={...costs(charges),byArm:groupBy(charges,c=>c.arm,costs),bySplit:groupBy(charges,c=>c.split,costs)};
  return {answers,usage,requests,charges};
}

export function reportStudy(samples,lock,run) {
  assert.deepEqual(manifest(samples),lock,'评测输入与冻结批次不匹配');
  const jobs=plan(samples,lock);
  const extra=run?.supplement?pointRepeats(jobs):[];
  const repeated=new Set(extra.flatMap(j=>j.ids));
  jobs.push(...extra);
  const live=run && processRun(run,jobs,samples);
  const focus=new Set(jobs.filter(j=>j.arm==='key').flatMap(j=>j.ids));
  const rows=[],exceptions=[];
  for(const s of samples) {
    const {unit,id,split,origin,tag,group,expected}=s;
    const {kind,max}=unit.question;
    const fixed=inspect(expected,settle(unit));
    const r={id,split,origin,group,kind,max,tag,expected,fixed,source:unit.question.source,
      versions:fixed.versions,answerStatus:unit.answer.status};
    if(split==='exceptions'){exceptions.push(r);continue;}
    r.control=inspect(expected,control(unit),kind==='written');
    if(live) {
      const get=(arm,n=1)=>live.answers.get(`${arm}/${n}/${id}`);
      r.direct=inspect(expected,get('direct'),false);
      r.automated=kind==='written' && unit.answer.status!=='blank'?inspect(expected,get('points')):{...fixed,local:true};
      if(repeated.has(id)) {
        r.points2=inspect(expected,get('points',2));r.points3=inspect(expected,get('points',3));
      }
      if(focus.has(id)) {
        r.methods=material(s,'hint',samples).同考点方法;
        r.keyOnly=inspect(expected,get('key'),false);r.hint=inspect(expected,get('hint'),false);
        r.repeat2=inspect(expected,get('direct',2),false);r.repeat3=inspect(expected,get('direct',3),false);
      }
    }
    rows.push(r);
  }
  const exceptionStats=stats(exceptions,'fixed');
  const local=summarize(rows,'control','fixed');
  const selected=rows.filter(r=>focus.has(r.id));
  const fixedRuns=selected.map(r=>{
    const unit=samples.find(s=>s.id===r.id).unit;
    const record=scoreSheet({schema:1,units:[unit]});
    const again=()=>replay(JSON.parse(JSON.stringify(record))).report.items[0];
    return {id:r.id,one:record.report.items[0],two:again(),three:again()};
  });
  const report={lock,local,exceptionStats,exceptions,rows,offlineRepeat:repeats(fixedRuns,['one','two','three']),
    newRequests:0,model:null};
  if(live) {
    const {usage,requests,charges}=live;
    const grading=summarize(rows,'direct','automated');
    const repeat=repeats(selected,['direct','repeat2','repeat3']);
    const pointRows=rows.filter(r=>repeated.has(r.id));
    const pointRepeat=repeats(pointRows,['automated','points2','points3']);
    const drift=project=>pointRows.filter(r=>[r.points2,r.points3].some(x=>
      JSON.stringify(project(x))!==JSON.stringify(project(r.automated)))).map(r=>r.id);
    pointRepeat.markDrift=drift(x=>[x.firstError,x.points?.map(p=>[p.id,p.score])]);
    pointRepeat.evidenceDrift=drift(x=>x.points?.map(p=>[p.id,p.evidence.map(e=>e.line)]));
    const review=rows.filter(r=>r.split==='blind' && (r.automated.errors.length || r.direct.errors.length))
      .map(r=>({id:r.id,tag:r.tag,source:r.source,expected:r.expected.score,direct:r.direct.score,automated:r.automated.score,
        answer:r.fixed.evidence,concern:r.tag==='缺少关键步骤'?'结论可否兼作省略步骤的证据':
          r.tag==='首错后继续推导'?'跟随给分是否仍需排除多余解':r.tag==='漏填'?'最终答案缺失应待核还是零分':'核查证据与分值'}));
    report.model={campaign:run.campaign,usage,requests,charges,planned:jobs.length,grading,repeat,pointRepeat,review,
      materials:pair(selected,'keyOnly','direct'),retrieval:pair(selected,'keyOnly','hint'),
      retrievalHits:selected.filter(r=>r.methods.length).length,
      nonblankWritten:summarize(rows.filter(r=>r.kind==='written'&&r.answerStatus==='complete'),'direct','automated'),
      decisions:Object.fromEntries(Object.entries(grading.bySplit.blind.byKind).map(([k,p])=>[k,gate(p.rightStats,k==='written'?pointRepeat:report.offlineRepeat,exceptionStats)]))};
  }
  return report;
}
