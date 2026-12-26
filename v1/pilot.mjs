import {createHash} from 'node:crypto';

const hash=value=>createHash('sha256').update(value).digest('hex');
const reasons=['manual','billing','paper','missing'];
const finite=n=>Number.isFinite(n)&&n>=0;
const signature=(pages,classic)=>hash(JSON.stringify(pages.map(p=>[
  p.type==='mixed'?'answer':p.type,classic?hash(p.data):p.fingerprint
])));

// Freeze a second, compact copy of the accepted scope outside the mutable job.
const scope=plan=>hash(JSON.stringify([plan.rid,plan.mode,plan.options,plan.pages,
  plan.rows.map(r=>[r.label,r.unit.question.version,r.unit.answer.version,r.refs])]));
function auditResult(plan,record,signature){
  const {input,report}=record,items=report?.items;
  if(!Array.isArray(items)||!Array.isArray(input?.units)||items.length!==plan.options.length||input.units.length!==items.length||
     new Set(items.map(x=>x?.id)).size!==items.length)return 'missing';
  if(input.batch?.rid!==plan.rid||input.batch.mode!==plan.mode||signature&&scope(plan)!==signature)return 'paper';
  for(const [i,opt] of plan.options.entries()){
    const row=plan.rows[i],item=items[i],unit=input.units[i];
    if(!row||opt.label!==row.label||item?.id!==opt.label||unit?.question?.label!==opt.label)return 'missing';
    if(item.unitId!==row.unit.question.id||item.versions?.question!==row.unit.question.version||
       item.versions.answer!==row.unit.answer.version||unit.question.version!==item.versions.question||
       unit.answer?.version!==item.versions.answer||JSON.stringify(item.refs)!==JSON.stringify(row.refs)||
       item.refs.some(r=>plan.pages[r.page-1]?.id!==r.pageId))return 'paper';
    if((row.issues.length||row.state==='hold')&&item.score!==null)return 'missing';
  }
  return null;
}

function compare(old,record){
  const result={both:0,same:0,delta:0,oldOnly:0,newOnly:0,unscored:0,fullMismatch:0,choices:0,choiceDiff:0};
  const before=new Map(old.items.map(x=>[x.id,x]));
  for(const [i,item] of record.report.items.entries()){
    const other=before.get(item.id);before.delete(item.id);
    if(!other){result.newOnly++;continue;}
    const u=record.input.units[i];
    if(['single','multi'].includes(u.question.kind)&&u.answer.confirmed&&u.answer.lines.length===1){
      const options=s=>/^(?!.*([A-D]).*\1)[A-D]{1,4}$/.test(s)?[...s].sort().join(''):null;
      const a=options(other.evidence.trim().toUpperCase()),b=options(u.answer.lines[0].text.trim().toUpperCase());
      if(a&&b){result.choices++;if(a!==b)result.choiceDiff++;}
    }
    if(other.max!==item.max){result.fullMismatch++;continue;}
    if(!finite(other.score)||!finite(item.score)){result.unscored++;continue;}
    result.both++;result.delta+=Math.abs(other.score-item.score);
    if(other.score===item.score)result.same++;
  }
  result.oldOnly=before.size;
  return result;
}

// Keep unknown usage separate from zero. Amounts are grouped by the unit the
// provider explicitly supplied. Each dispatch is counted even after cancellation.
export function summarize(jobs,calls){
  const sum=ns=>ns.reduce((n,x)=>n+x,0);
  function group(rows){
    const ids=new Set(rows.map(j=>j.id)),requests=calls.filter(c=>ids.has(c.job));
    const totals=field=>{
      const known=rows.map(x=>x[field]).filter(finite);
      return {n:known.length,total:sum(known),mean:known.length?Math.round(sum(known)/known.length):null};
    };
    const amounts=new Map();let missing=0;
    for(const c of requests){
      if(!finite(c.amount)){missing++;continue;}
      amounts.set(c.unit,(amounts.get(c.unit)??0)+c.amount);
    }
    const known=requests.filter(c=>finite(c.tokens));
    return {jobs:rows.length,complete:rows.filter(j=>j.outcome==='complete').length,
      failed:rows.filter(j=>j.outcome==='failed').length,cancelled:rows.filter(j=>['cancelled','expired'].includes(j.outcome)).length,
      active:rows.filter(j=>!j.outcome).length,points:sum(rows.map(j=>j.charged??0)),
      edits:totals('edits'),manual:totals('manual'),first:totals('first'),elapsed:totals('elapsed'),
      calls:requests.length,tokens:sum(known.map(c=>c.tokens)),tokenCalls:known.length,missing,
      amounts:[...amounts].map(([unit,amount])=>({unit,amount:Number(amount.toFixed(10))}))};
  }
  const paired=jobs.filter(j=>j.paired!=null),ids=new Set(paired.map(j=>j.paired));
  const complete=paired.filter(j=>j.diff!=null);
  const diff={};
  for(const row of complete)for(const [key,value] of Object.entries(JSON.parse(row.diff)))diff[key]=(diff[key]??0)+value;
  return {classic:group(jobs.filter(j=>j.flow==='classic')),batch:group(jobs.filter(j=>j.flow==='batch')),
    paired:{classic:group(jobs.filter(j=>ids.has(j.id))),batch:group(paired),complete:complete.length,diff}};
}

export function createPilot({db,get,run,all,atomic,requireThat,audit:recordAudit}){
  db.exec(`CREATE TABLE IF NOT EXISTS pilot_access(uid INTEGER PRIMARY KEY REFERENCES users);
    CREATE TABLE IF NOT EXISTS pilot_log(id INTEGER PRIMARY KEY,action TEXT,reason TEXT,ts INTEGER);
    CREATE TABLE IF NOT EXISTS pilot_jobs(id INTEGER PRIMARY KEY,uid INTEGER,rid TEXT,flow TEXT,started INTEGER,signature TEXT,
      paired INTEGER UNIQUE,manual INTEGER,edits INTEGER,first INTEGER,elapsed INTEGER,outcome TEXT,charged INTEGER,diff TEXT,UNIQUE(uid,rid));
    CREATE TABLE IF NOT EXISTS pilot_calls(id INTEGER PRIMARY KEY,job INTEGER REFERENCES pilot_jobs,request TEXT,tokens INTEGER,amount REAL,unit TEXT,UNIQUE(job,request));`);
  const state=()=>get('SELECT * FROM pilot_log ORDER BY id DESC LIMIT 1')??{id:0,action:'enable'};
  const allowed=uid=>state().action==='enable'&&!!get("SELECT 1 FROM users WHERE id=? AND status='active' AND (role IN ('admin','owner') OR id IN (SELECT uid FROM pilot_access))",uid);
  const log=(action,reason)=>run('INSERT INTO pilot_log(action,reason,ts) VALUES(?,?,?)',action,reason,Date.now());
  const stop=reason=>{log('pause',reason);recordAudit(null,'自动暂停试用',null,reason);};
  function admin(uid,action){
    requireThat(get("SELECT 1 FROM users WHERE id=? AND role IN ('admin','owner')",uid),'仅管理员可操作',403);
    if(action)atomic(()=>{
      const {op,name,reason,revision}=action;
      if(op==='grant'||op==='revoke'){
        const account=typeof name==='string'&&get("SELECT id FROM users WHERE name=? AND role='user' AND status='active'",name);
        requireThat(account,'请填写已注册的普通账号');
        run(op==='grant'?'INSERT OR IGNORE INTO pilot_access VALUES(?)':'DELETE FROM pilot_access WHERE uid=?',account.id);
        recordAudit(uid,op==='grant'?'开通试用':'撤销试用',account.id);
      }else{
        requireThat(revision===state().id,'试用状态已改变，请刷新',409);
        requireThat(op==='pause'&&reasons.includes(reason)||op==='enable'&&action.checked===true,'请核对操作和恢复条件');
        log(op,op==='enable'?'checked':reason);recordAudit(uid,op==='enable'?'恢复试用':'暂停试用',null,reason||'');
      }
    });
    return {state:state(),accounts:all('SELECT name FROM users JOIN pilot_access ON users.id=pilot_access.uid WHERE role=\'user\' AND status=\'active\' ORDER BY name').map(x=>x.name),
      log:all('SELECT action,reason,ts FROM pilot_log ORDER BY id DESC LIMIT 10'),
      metrics:summarize(all('SELECT id,flow,paired,manual,edits,first,elapsed,outcome,charged,diff FROM pilot_jobs'),all('SELECT job,tokens,amount,unit FROM pilot_calls'))};
  }
  function partner(uid,plan){
    if(!plan.compareRid)return null;
    const old=get(`SELECT p.id,p.signature,j.mode,j.status FROM pilot_jobs p JOIN jobs j USING(uid,rid)
      WHERE p.uid=? AND p.rid=? AND p.flow='classic' AND p.id NOT IN (SELECT paired FROM pilot_jobs WHERE paired IS NOT NULL)`,uid,plan.compareRid);
    requireThat(!plan.parent&&old?.status==='done'&&old.mode===plan.mode&&old.signature===signature(plan.pages,false),
      '对照须使用本人未配对的整题报告、相同原页顺序及批阅方式',409);
    return old.id;
  }
  function begin(uid,rid,plan){
    const classic=plan.flow==='classic';
    run('INSERT INTO pilot_jobs(uid,rid,flow,started,signature,paired,manual,edits) VALUES(?,?,?,?,?,?,?,?)',
      uid,rid,classic?'classic':'batch',Date.now(),classic?signature(plan.pages,true):scope(plan),classic?null:partner(uid,plan),plan.manual??null,plan.edits??null);
  }
  const find=(uid,rid)=>get('SELECT id,started,paired FROM pilot_jobs WHERE uid=? AND rid=?',uid,rid);
  function audit(uid,rid,plan,record){
    const saved=get('SELECT signature FROM pilot_jobs WHERE uid=? AND rid=?',uid,rid);
    return plan.rid!==rid?'paper':auditResult(plan,record,saved?.signature);
  }
  function sent(uid,rid,request){
    const j=find(uid,rid);
    if(j)run('INSERT INTO pilot_calls(job,request) VALUES(?,?)',j.id,request);
  }
  function usage(uid,rid,request,data){
    const unit=typeof data.currency==='string'&&/^[A-Z]{3}$/.test(data.currency)?data.currency:'未注明单位';
    const tokens=Number.isSafeInteger(data.total_tokens)&&data.total_tokens>=0?data.total_tokens:null;
    run('UPDATE pilot_calls SET tokens=?,amount=?,unit=? WHERE job=(SELECT id FROM pilot_jobs WHERE uid=? AND rid=?) AND request=?',
      tokens,finite(data.cost)?data.cost:null,unit,uid,rid,request);
  }
  function first(uid,rid){
    run('UPDATE pilot_jobs SET first=max(0,?-started) WHERE uid=? AND rid=? AND first IS NULL',Date.now(),uid,rid);
  }
  function finish(uid,rid,outcome,charged,record){
    const j=find(uid,rid);if(!j)return;
    const report=record?.report??record;
    if(report?.items.some(x=>finite(x.score)))first(uid,rid);
    let diff=null;
    if(j.paired&&outcome==='complete'){
      const old=get('SELECT result FROM jobs JOIN pilot_jobs USING(uid,rid) WHERE pilot_jobs.id=? AND uid=?',j.paired,uid);
      if(old?.result)diff=JSON.stringify(compare(JSON.parse(old.result),record));
    }
    run('UPDATE pilot_jobs SET elapsed=max(0,?-started),outcome=?,charged=?,diff=? WHERE id=?',Date.now(),outcome,charged,diff,j.id);
  }
  function comparison(uid,rid){
    const row=get(`SELECT old.rid,new.diff FROM pilot_jobs new JOIN pilot_jobs old ON old.id=new.paired
      JOIN jobs j ON j.uid=old.uid AND j.rid=old.rid
      WHERE new.uid=? AND old.uid=? AND new.rid=? AND j.status='done' AND new.diff IS NOT NULL`,uid,uid,rid);
    return row?{rid:row.rid,...JSON.parse(row.diff)}:null;
  }
  return {allowed,stop,admin,begin,sent,usage,first,finish,partner,audit,comparison};
}
