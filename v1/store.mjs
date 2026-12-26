import {accounts,manager} from './accounts.mjs';
import {migrate,snapshot} from './schema.mjs';
import {createPilot} from './pilot.mjs';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,createHash,scryptSync} from 'node:crypto';
export const token=(bytes=32)=>randomBytes(bytes).toString('hex');
export const digest=value=>createHash('sha256').update(value).digest('hex');
export function requireThat(ok,error,status=400){if(!ok) throw Object.assign(new Error(error),{status});}
function passwordHash(value,salt=token(16)){
  return salt+':'+scryptSync(value,salt,64,{N:32768,maxmem:64*1024**2}).toString('hex');
}
export const costs=Object.freeze({quick:1,detail:3,local:0});
export function store(path,initialPassword,env={},maintenance=false){
  const db=new DatabaseSync(path);
  try{
  migrate(db,path,`
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT UNIQUE,pass TEXT NOT NULL,role TEXT CHECK(role IN ('admin','user')),balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0));
    CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,uid INTEGER REFERENCES users,expires INTEGER);
    CREATE TABLE IF NOT EXISTS codes(id INTEGER PRIMARY KEY,hash TEXT UNIQUE,tail TEXT,amount INTEGER CHECK(amount>0),issuer INTEGER REFERENCES users,created INTEGER,expires INTEGER,redeemer INTEGER REFERENCES users,used INTEGER,revoked INTEGER);
    CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY,uid INTEGER REFERENCES users,delta INTEGER,kind TEXT,ref TEXT,ts INTEGER,UNIQUE(uid,kind,ref));
    CREATE TABLE IF NOT EXISTS review_drafts(uid INTEGER REFERENCES users,name TEXT,expires INTEGER,data TEXT,PRIMARY KEY(uid,name));
    CREATE TABLE IF NOT EXISTS batches(uid INTEGER REFERENCES users,rid TEXT,root TEXT,previous TEXT,expires INTEGER,PRIMARY KEY(uid,rid),UNIQUE(uid,previous));
    CREATE INDEX IF NOT EXISTS batch_expiry ON batches(expires) WHERE expires IS NOT NULL;
    CREATE TABLE IF NOT EXISTS jobs(uid INTEGER REFERENCES users,rid TEXT,mode TEXT,title TEXT,cost INTEGER,status TEXT,ts INTEGER,result TEXT,PRIMARY KEY(uid,rid));`,{...env,ADMIN_PASSWORD:initialPassword});
  const get=(sql,...args)=>db.prepare(sql).get(...args),run=(sql,...args)=>db.prepare(sql).run(...args),all=(sql,...args)=>db.prepare(sql).all(...args);
  function atomic(fn){db.exec('BEGIN IMMEDIATE');try{const out=fn();db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}}
  const audit=(actor,action,target=null,detail='')=>run('INSERT INTO audit_logs(actor,target,action,detail,ts) VALUES(?,?,?,?,?)',actor,target,action,detail,Date.now());
  const pilot=createPilot({db,get,run,all,atomic,requireThat,audit});
  const identity=accounts({get,run,all,atomic,token,digest,passwordHash,requireThat,adjust,env,stopJobs,audit});
  const {user,ready,prices,limits}=identity;
  if(!ready()&&initialPassword)identity.initialize({name:'admin',password:initialPassword,mode:'open'});
  function issue(uid,amount,days,count,label="日常发放"){
    requireThat(manager(user(uid)),'仅管理员可操作',403);
    requireThat([[amount,10000],[days,365],[count,50]].every(([n,max])=>Number.isInteger(n)&&n>0&&n<=max),'额度、有效天数或数量超出范围');
    requireThat(typeof label==='string'&&label.trim()&&label.length<=40,'请填写批次名称');
    return atomic(()=>{
      const batch=run('INSERT INTO code_batches(label,issuer,created) VALUES(?,?,?)',label.trim(),uid,Date.now()).lastInsertRowid;
      audit(uid,'生成兑换批次',null,'#'+batch+' · '+count+' 张，每张 '+amount+' 点');
      return Array.from({length:count},()=>{const raw=token(16).toUpperCase();const ts=Date.now();
      run('INSERT INTO codes(hash,tail,amount,issuer,created,expires,batch) VALUES(?,?,?,?,?,?,?)',digest(raw),raw.slice(-6),amount,uid,ts,ts+days*86400000,batch);
      return raw.match(/.{8}/g).join('-');});});
  }
  function revoke(uid,id){requireThat(manager(user(uid)),'仅管理员可操作',403);
    requireThat(Number.isInteger(id)&&run('UPDATE codes SET revoked=? WHERE id=? AND used IS NULL AND revoked IS NULL AND expires>?',Date.now(),id,Date.now()).changes,'该码已失效',409);audit(uid,'撤销兑换码',null,'#'+id);}
  function adjust(uid,delta,kind,ref){
    requireThat(run('UPDATE users SET balance=balance+? WHERE id=? AND balance+?>=0',delta,uid,delta).changes,'可用额度不足，请先兑换',409);
    run('INSERT INTO ledger(uid,delta,kind,ref,ts) VALUES(?,?,?,?,?)',uid,delta,kind,ref,Date.now());
  }
  function redeem(uid,code){return atomic(()=>{
    requireThat(identity.policy().redeem,'兑换功能已关闭',403);
    requireThat(typeof code==='string'&&code.length<100,'兑换码格式错误');
    const hash=digest(code.replace(/[\s-]/g,'').toUpperCase()),now=Date.now();
    const row=get('UPDATE codes SET redeemer=?,used=? WHERE hash=? AND used IS NULL AND revoked IS NULL AND expires>? RETURNING id,amount,issuer',uid,now,hash,now);
    requireThat(row,'兑换码无效、已使用或已过期',409);
    requireThat(user(uid).role!=='admin'||user(row.issuer)?.role==='owner','管理员只能使用超级管理员签发的兑换码',403);
    adjust(uid,row.amount,'兑换到账',String(row.id));audit(uid,'兑换到账',uid,'#'+row.id);return row.amount;
  });}
  const job=(uid,rid)=>get('SELECT * FROM jobs WHERE uid=? AND rid=?',uid,rid);
  function reserve(uid,rid,cost,kind){
    if(!cost)return;
    requireThat(identity.quota(uid).balanced,'额度账目异常，请联系管理员核对',409);
    adjust(uid,-cost,kind,rid);
    run('INSERT INTO quota_holds(uid,rid,amount,created) VALUES(?,?,?,?)',uid,rid,cost,Date.now());
    audit(uid,'预留额度',uid,cost+' 点 · '+rid);
  }
  function settle(uid,rid,cost,charge,kind){
    if(!cost)return;
    requireThat(run('UPDATE quota_holds SET closed=?,charged=? WHERE uid=? AND rid=? AND amount=? AND closed IS NULL',
      Date.now(),charge,uid,rid,cost).changes,'预留不存在或已结算',409);
    if(!charge||kind==='逐题结算')adjust(uid,cost-charge,kind,rid);
    audit(uid,charge?'结算额度':'释放预留',uid,cost+' 点 · '+rid);
  }
  function hold(uid,rid,mode,title,comparison,quoted,plan){return atomic(()=>{
    requireThat(Object.hasOwn(costs,mode)&&!job(uid,rid),'模式无效或重复请求',409);
    const cost=prices()[mode];
    requireThat((quoted===undefined&&cost===costs[mode])||cost===quoted,'价格已变更，请刷新后重新确认',409);
    if(mode!=='local')limits(uid,cost);
    if(comparison)pilot.begin(uid,rid,comparison);
    if(plan)savePlan(uid,rid,plan);
    reserve(uid,rid,cost,mode==='quick'?'快速批改预留':'详细批改预留');
    run("INSERT INTO jobs VALUES(?,?,?,?,?,'running',?,NULL)",uid,rid,mode,title,cost,Date.now());
  });}
  function finish(uid,rid,result,{refund=false}={}){return atomic(()=>{
    const row=job(uid,rid);requireThat(row?.status==='running','任务状态已改变',409);
    const charged=result&&!refund?row.cost:0;
    pilot.finish(uid,rid,result?'complete':'failed',charged,result);
    settle(uid,rid,row.cost,charged,charged?'整题结算':'批改退回');
    run('UPDATE jobs SET status=?,result=?,cost=? WHERE uid=? AND rid=?',result?'done':'failed',result?JSON.stringify(result):null,charged,uid,rid);
  });}
  function stopJobs(uid,rid=null){
    for(const j of all("SELECT rid,cost FROM jobs WHERE uid=? AND status IN ('running','grading','partial') AND (? IS NULL OR rid=?)",uid,rid,rid)){
      settle(uid,j.rid,j.cost,0,'释放预留');
      pilot.finish(uid,j.rid,'cancelled',0,null);
      run('UPDATE batches SET expires=NULL WHERE uid=? AND rid=?',uid,j.rid);
      run("UPDATE jobs SET status='failed',result=NULL,cost=0 WHERE uid=? AND rid=?",uid,j.rid);
    }
  }
  function savePlan(uid,rid,plan){
    run('INSERT INTO job_model_snapshots VALUES(?,?,?) ON CONFLICT(uid,rid) DO UPDATE SET plan=excluded.plan',uid,rid,JSON.stringify(plan));
  }
  function track(uid,rid,stage){
    requireThat(['grading','running'].includes(job(uid,rid)?.status),'批阅已结束',409);
    const id=run('INSERT INTO api_usage(uid,rid,stage,ts) VALUES(?,?,?,?)',uid,rid,stage,Date.now()).lastInsertRowid;
    return info=>{
      if(!db.isOpen)return;
      const unit=typeof info.currency==='string'&&/^[A-Z]{3}$/.test(info.currency)?info.currency:'未注明单位';
      run('UPDATE api_usage SET model=?,tokens=?,cost=?,unit=? WHERE id=?',typeof info.model==='string'?info.model.slice(0,100):null,
        Number.isSafeInteger(info.total_tokens)?info.total_tokens:null,Number.isFinite(info.cost)&&info.cost>=0?info.cost:null,unit,id);
    };
  }
  // An optimistic revision protects a saved draft from stale browser tabs.
  // Consume it and create the free history entry in the same transaction.
  function review(uid,request,handlers){return atomic(()=>{
    const {action,name,rid,revision}=request;
    requireThat(typeof name==='string' && name.length<=30,'请选择核对样例');
    const now=Date.now();
    run('DELETE FROM review_drafts WHERE expires<=?',now);
    const stored=get('SELECT data FROM review_drafts WHERE uid=? AND name=?',uid,name);
    const draft=stored && JSON.parse(stored.data);
    if(action==='open' && draft)return draft;
    if(action!=='open'){
      requireThat(typeof rid==='string' && Number.isSafeInteger(revision),'核对任务信息不完整');
      if(action==='submit'){
        const previous=job(uid,rid);
        if(previous?.mode==='review' && previous.status==='done')return {rid};
      }
      requireThat(draft && draft.rid===rid && draft.revision===revision,'核对稿已更新或过期，请重新打开核对页',409);
    }
    if(action==='submit'){
      const record=handlers.gradeReview(draft);
      run("INSERT INTO jobs VALUES(?,?,'review',?,0,'done',?,?)",uid,rid,draft.title+' · 核对练习',now,JSON.stringify(record));
      run('DELETE FROM review_drafts WHERE uid=? AND name=?',uid,name);
      return {rid};
    }
    const next=action==='open'||action==='reset'?handlers.createReview(name):handlers.updateReview(draft,request,now);
    run('INSERT OR REPLACE INTO review_drafts VALUES(?,?,?,?)',uid,name,now+86400000,JSON.stringify(next));
    return next;
  });}
  // Single server process per database. Interrupted jobs are never resubmitted automatically.
  if(!maintenance)for(const j of all("SELECT uid,rid FROM jobs WHERE status='running'"))finish(j.uid,j.rid,null);
  // Each batch transition reads and writes one version under the same lock.
  function batch(uid,rid,transition){return atomic(()=>{
    const j=job(uid,rid),link=get('SELECT * FROM batches WHERE uid=? AND rid=?',uid,rid);
    requireThat(!j||link&&j.status!=='deleted','任务编号已使用',409);
    const previous=id=>{
      const old=job(uid,id);
      requireThat(old?.status==='done' && get('SELECT 1 FROM batches WHERE uid=? AND rid=?',uid,id),'原批次不可用',409);
      requireThat(!get('SELECT 1 FROM batches WHERE uid=? AND previous=?',uid,id),'已有新版，请打开最新报告',409);
      return JSON.parse(old.result).input;
    };
    const next=transition(j,previous);
    if(!next)return;
    const {status,data,cost,title,mode,root,parent,expires}=next;
    if(!j){
      requireThat(get('SELECT count(*) n FROM batches WHERE uid=? AND expires IS NOT NULL',uid).n<3,'请先完成或结束已有的逐题批阅',429);
      requireThat(get('SELECT count(*) n FROM batches JOIN jobs USING(uid,rid) WHERE uid=? AND ts>?',uid,Date.now()-3600000).n<12,'逐题批阅每小时最多 12 批',429);
      if(data.rows.some(r=>r.stage))limits(uid,cost);
      pilot.begin(uid,rid,data);
      reserve(uid,rid,cost,'逐题预留');
      run('INSERT INTO batches VALUES(?,?,?,?,?)',uid,rid,root,parent,expires);
      run('INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?)',uid,rid,mode,title,cost,status,Date.now(),JSON.stringify(data));
    }else{
      requireThat(link.expires!==null,'批次已结束',409);
      if(status==='done'){
        const plan=JSON.parse(j.result);
        const charges=all("SELECT delta,kind FROM ledger WHERE uid=? AND ref=? AND kind!='兑换到账'",uid,rid);
        const balanced=(!j.cost||get('SELECT 1 FROM quota_holds WHERE uid=? AND rid=? AND amount=? AND closed IS NULL',uid,rid,j.cost))&&j.cost===plan.cost&&cost===data.input?.batch?.charged&&(cost===0||cost===j.cost)&&(j.cost===0?charges.length===0:
          charges.length===1&&charges[0].kind==='逐题预留'&&charges[0].delta===-j.cost);
        const risk=balanced?pilot.audit(uid,rid,plan,data):'billing';
        if(risk){
          pilot.stop(risk);
          run('UPDATE quota_holds SET closed=?,charged=0 WHERE uid=? AND rid=?',Date.now(),uid,rid);
          const paid=-charges.reduce((sum,x)=>sum+x.delta,0);
          if(paid>0)adjust(uid,paid,'异常退回',rid);
          pilot.finish(uid,rid,'failed',0,null);
          run('UPDATE batches SET expires=NULL WHERE uid=? AND rid=?',uid,rid);
          run("UPDATE jobs SET status='failed',cost=0,result=NULL WHERE uid=? AND rid=?",uid,rid);
          return;
        }
        pilot.finish(uid,rid,data.input.batch.end,cost,data);
        settle(uid,rid,j.cost,cost,cost?'逐题结算':'释放预留');
        run('UPDATE batches SET expires=NULL WHERE uid=? AND rid=?',uid,rid);
      }
      if(status!=='done'&&data.firstScore)pilot.first(uid,rid);
      run('UPDATE jobs SET status=?,result=?,cost=? WHERE uid=? AND rid=?',status,JSON.stringify(data),cost,uid,rid);
    }
  });}
  function remove(uid,rid){return atomic(()=>{
    run('UPDATE pilot_jobs SET signature=NULL WHERE uid=? AND rid=?',uid,rid);
    const group=get('SELECT root FROM batches WHERE uid=? AND rid=?',uid,rid);
    if(group){
      requireThat(!get('SELECT 1 FROM batches WHERE uid=? AND root=? AND expires IS NOT NULL',uid,group.root),'请先结束批阅再删除',409);
      run('UPDATE pilot_jobs SET signature=NULL WHERE uid=? AND rid IN (SELECT rid FROM batches WHERE uid=? AND root=?)',uid,uid,group.root);
      run("UPDATE jobs SET result=NULL,title='',status='deleted' WHERE uid=? AND rid IN (SELECT rid FROM batches WHERE uid=? AND root=?)",uid,uid,group.root);
    }else run("UPDATE jobs SET result=NULL,title='',status='deleted' WHERE uid=? AND rid=? AND status!='running'",uid,rid);
  });}
  return {storage:{get,all,run,atomic,savePlan,stopJobs,snapshot:tag=>snapshot(db,path,tag),isOpen:()=>db.isOpen},owner:()=>get("SELECT name FROM users WHERE role='owner' AND status='active'"),...identity,audit,track,pilot,batch,remove,openBatches:until=>all('SELECT uid,rid FROM batches WHERE expires<=?',until),review,issue,redeem,revoke,job,hold,finish,
    history:uid=>all("SELECT rid,title,mode,cost,status,ts,EXISTS(SELECT 1 FROM batches b WHERE b.uid=jobs.uid AND b.rid=jobs.rid) AS batch FROM jobs WHERE uid=? AND status!='deleted' ORDER BY (status IN ('grading','partial')) DESC,ts DESC LIMIT 100",uid),
    ledger:uid=>all('SELECT delta,kind,ts FROM ledger WHERE uid=? ORDER BY id DESC LIMIT 100',uid),
    codes:()=>all(`SELECT c.id,c.batch,c.tail,c.amount,c.created,c.expires,c.used,c.revoked,u.name AS recipient FROM codes c LEFT JOIN users u ON u.id=c.redeemer ORDER BY c.id DESC LIMIT 200`),
    close:()=>db.close()};
  }catch(e){db.close();throw e;}
}
