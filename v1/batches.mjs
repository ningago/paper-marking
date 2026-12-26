import {randomUUID} from 'node:crypto';
import {requireThat} from './store.mjs';
import {prepare} from './batch-input.mjs';
import {accept,requestFor} from './scoring/batch.mjs';
import {scoreSheet,scoreUnit} from './scoring/index.mjs';

const active=j=>j?.status==='grading'||j?.status==='partial';
const pending=r=>r.stage&&!r.failure;
const save=s=>({data:s,cost:s.cost,status:s.rows.some(pending)?'grading':'partial'});
function closeBatch(s,end){
  const {rows,...batch}=s;
  const units=rows.map(r=>{
    const u=r.unit;
    if(r.stage&&r.stage!=='explain')u.review='TECHNICAL';
    return u;
  });
  batch.rows=rows.map(({unit,...r})=>r);
  batch.end=end;
  batch.finished=Date.now();
  batch.charged=end==='complete'&&rows.some(r=>!r.reused&&r.attempts.length&&scoreUnit(r.unit).findings[0].score!==null)?s.cost:0;
  return {status:'done',cost:batch.charged,data:scoreSheet({schema:1,pipeline:'math-batch/1.2-C',units,batch})};
}
function advance(s){
  if(s.rows.some(pending))return save(s);
  if(!s.rows.some(r=>r.failure))return closeBatch(s,'complete');
  return s.retried?closeBatch(s,'failed'):save(s);
}
function interrupt(s,reason){
  if(s.flight){
    for(const r of s.rows.filter(x=>s.flight.labels.includes(x.label))){
      r.failure='上次调用结果未知';r.attempts.at(-1).status='unknown';
    }
    delete s.flight;
  }
  s.step++;
  if(reason==='restart')return advance(s);
  for(const r of s.rows)if(pending(r))r.failure=reason==='expired'?'恢复期限已过':'用户结束批阅';
  return closeBatch(s,reason);
}
function status(j){
  const {rid,mode,title,cost}=j;
  if(!active(j))return {rid,status:'done'};
  const s=JSON.parse(j.result);
  const rows=s.rows.map(r=>{
    const running=s.flight?.labels.includes(r.label);
    const f=!r.stage||r.stage==='explain'?scoreUnit(r.unit).findings[0]:null;
    return {label:r.label,stage:r.stage,attempts:r.attempts.length,score:f?.score??null,max:r.unit.question.max,
      state:r.failure?'failed':running?'running':r.stage?'queued':f.score===null?'pending':'graded',
      reason:r.failure||r.issues.join('、')||f?.reason||''};
  });
  return {rid,mode,title,cost,status:j.status,step:s.step,busy:!!s.flight,retried:s.retried,expires:s.expires,rows};
}

// A browser requests one stage at a time. Its connection is not the transaction
// boundary. A persisted flight token guards against stale responses and restarts.
export function batches(db,mark,capacity,models){
  let stopped=false;
  const transition=(uid,rid,fn)=>db.batch(uid,rid,(j,previous)=>{
    if(!j)return fn(null,null,previous);
    if(!active(j))return;
    const s=JSON.parse(j.result);
    return s.expires<=Date.now()?interrupt(s,'expired'):fn(s,j,previous);
  });
  function sweep(restart=false){
    for(const {uid,rid} of db.openBatches(restart?Number.MAX_SAFE_INTEGER:Date.now())){
      transition(uid,rid,s=>s.flight?interrupt(s,'restart'):undefined);
    }
  }
  sweep(true);
  const timer=setInterval(()=>sweep(),60000);timer.unref();
  function read(uid,rid,edit=false){
    const j=db.job(uid,rid);
    requireThat(j?.status!=='failed','本批对账异常，已暂停新任务并退回已收点数，请联系管理员',409);
    requireThat(active(j)||j?.status==='done'&&JSON.parse(j.result)?.input?.batch,'逐题批次不存在',404);
    if(edit){
      requireThat(j.status==='done','请先结束当前批次',409);
      const {pages,options,mode,title}=JSON.parse(j.result).input.batch;
      return {pages,options,mode,title,parent:rid};
    }
    const out=status(j);
    if(models&&active(j)&&out.rows.some(r=>r.stage)&&!models.snapshot(uid,rid)){
      const {ready,destinations,consent}=models.quote(j.mode,'batch');
      out.legacy={ready,destinations,consent};
    }
    if(models&&out.status==='partial'&&!out.retried){
      const offer=models.backupFor(uid,rid,out.rows.filter(r=>r.state==='failed').map(r=>r.stage));
      if(offer)out.backup={destinations:offer.destinations,consent:offer.consent};
    }
    return out;
  }
  async function run(uid,b){
    const {action,rid}=b;
    requireThat(typeof rid==='string'&&/^[a-f0-9-]{36}$/.test(rid)&&['preview','start','step','resume','cancel','bind'].includes(action),'批次参数无效');
    let task,preview;
    transition(uid,rid,(s,j,previous)=>{
      if(action==='start'||action==='preview'){
        if(j)return;
        requireThat(db.pilot.allowed(uid),'逐题批阅当前仅向已开通的试用账号开放，或管理员已暂停新任务',403);
        const plan=prepare(b,previous);
        if(plan.cost)plan.cost=db.prices()[plan.mode];
        db.pilot.partner(uid,plan);
        preview={cost:plan.cost,send:plan.rows.filter(pending).map(r=>r.label),
          reuse:plan.rows.filter(r=>r.reused).map(r=>r.label),hold:plan.rows.filter(r=>!r.reused&&r.unit.review).map(r=>({label:r.label,reason:r.issues.join('、')||'保留待核'}))};
        if(models&&preview.send.length){
          const q=models.quote(plan.mode,'batch');
          preview.destinations=q.destinations;preview.consent=q.consent;
          const entries=[];
          for(const group of Object.values(Object.groupBy(plan.rows.filter(pending),r=>r.group))){
            for(const stage of ['rules','judge',...(plan.mode==='detail'?['explain']:[])]){
              const targets=group.filter(r=>stage==='rules'?r.stage==='rules':
                stage==='judge'?r.unit.question.kind==='written'&&r.state!=='blank':true);
              if(targets.length)entries.push({version:q.plan.primary[stage],req:requestFor(plan.rows,targets,stage)});
            }
          }
          preview.estimate={...q.estimate,...models.preview(entries)};
          if(action==='start')models.savePlan(uid,rid,models.confirm(q,b.consent));
        }
        if(action==='preview')return;
        requireThat(b.cost===plan.cost,'请重新确认点数',409);
        requireThat(!plan.rows.some(pending)||models||mark,'部署者尚未启用云端批改',503);
        const {mode,title,root,parent,expires,cost}=plan;
        return {mode,title,root,parent,expires,cost,status:'grading',data:plan};
      }
      requireThat(j,'批次不存在',404);
      if(action==='cancel')return interrupt(s,'cancelled');
      if(s.step!==b.step||s.flight)return;
      if(action==='bind'){
        requireThat(models&&!models.snapshot(uid,rid)&&s.rows.some(r=>r.stage),'该批次无需重新分配',409);
        models.savePlan(uid,rid,models.confirm(models.quote(j.mode,'batch'),b.consent));
        return;
      }
      if(models&&s.rows.some(r=>r.stage))requireThat(models.snapshot(uid,rid),'升级前批次需要先确认接收方',409);
      if(action==='resume'){
        if(j.status!=='partial'||s.retried)return;
        requireThat(models||mark,'云端尚未配置',503);
        if(models)models.resume(uid,rid,s.rows.filter(r=>r.failure).map(r=>r.stage),b.consent);
        s.retried=true;s.step++;
        for(const r of s.rows)delete r.failure;
        return save(s);
      }
      if(j.status==='partial')return;
      const first=s.rows.find(pending);
      if(!first)return advance(s);
      requireThat(models||mark,'云端尚未配置',503);
      requireThat(capacity.available(),'批改队列繁忙，请稍后继续',429);
      const targets=s.rows.filter(r=>pending(r)&&r.group===first.group&&r.stage===first.stage);
      const id=randomUUID(),stage=first.stage;
      task={id,request:requestFor(s.rows,targets,stage)};
      s.flight={id,labels:targets.map(x=>x.label)};s.step++;
      for(const r of targets)r.attempts.push({id,stage,at:Date.now(),status:'sent'});
      return save(s);
    });
    if(action==='preview'&&preview)return preview;
    if(task){
      capacity.take();
      let raw,usage,reason,blocked,sent;
      try{const capture=models?null:db.track(uid,rid,task.request.stage);
        if(!models)db.pilot.sent(uid,rid,task.id);
        const call=models?req=>models.dispatch(uid,rid,req):mark;
        raw=await call({...task.request,onUsage:info=>{usage=info;capture?.(info);if(!models&&!stopped)db.pilot.usage(uid,rid,task.id,info);}});}
      catch(e){if(models)reason=models.reason(e);blocked=e.kind?.startsWith('budget_');sent=e.sent;}
      finally{capacity.release();}
      if(stopped)return;
      transition(uid,rid,s=>{
        if(s?.flight?.id!==task.id)return;
        const {labels}=s.flight;
        if(blocked){
          delete s.flight;s.step++;
          for(const r of s.rows){
            if(labels.includes(r.label)){
              if(sent)r.attempts.at(-1).status='failed';
              else r.attempts.pop();
            }
            if(pending(r))r.failure=reason;
          }
          return closeBatch(s,'failed');
        }
        const items=Array.isArray(raw?.items)?raw.items:[];
        for(const r of s.rows.filter(r=>labels.includes(r.label))){
          const attempt=r.attempts.at(-1),stage=r.stage;
          const matches=items.filter(x=>x?.id===r.unit.question.id);
          if(usage)attempt.usage=usage;
          try{
            if(matches.length!==1)throw Error('invalid response');
            const copy=structuredClone(r);
            accept(copy,matches[0],s.mode);
            attempt.status='received';copy.attempts=r.attempts;
            Object.assign(r,copy);
            if(!s.firstScore&&(!r.stage||r.stage==='explain')&&scoreUnit(r.unit).findings[0].score!==null)s.firstScore=true;
          }catch{
            if(raw)models?.invalid(uid,rid,stage);
            attempt.status='failed';r.failure=raw?'返回项缺失、重复或格式错误':reason||'云端调用失败或结果未知';r.stage=stage;
          }
        }
        delete s.flight;s.step++;
        return advance(s);
      });
    }
    return read(uid,rid);
  }
  return {run,read,sweep,stop(){stopped=true;clearInterval(timer);}};
}
