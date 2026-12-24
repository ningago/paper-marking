import {DatabaseSync} from 'node:sqlite';
import {randomBytes,createHash, timingSafeEqual, scryptSync} from 'node:crypto';
export const token=(bytes=32)=>randomBytes(bytes).toString('hex');
export const digest=value=>createHash('sha256').update(value).digest('hex');
export function requireThat(ok,error,status=400){if(!ok) throw Object.assign(new Error(error),{status});}
function passwordHash(value,salt=token(16)){
  return salt+':'+scryptSync(value,salt,64,{N:32768,maxmem:64*1024**2}).toString('hex');
}
export const costs=Object.freeze({quick:1,detail:3,local:0});
export function store(path,initialPassword){
  const db=new DatabaseSync(path);
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT UNIQUE,pass TEXT NOT NULL,role TEXT CHECK(role IN ('admin','user')),balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0));
    CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,uid INTEGER REFERENCES users,expires INTEGER);
    CREATE TABLE IF NOT EXISTS codes(id INTEGER PRIMARY KEY,hash TEXT UNIQUE,tail TEXT,amount INTEGER CHECK(amount>0),issuer INTEGER REFERENCES users,created INTEGER,expires INTEGER,redeemer INTEGER REFERENCES users,used INTEGER,revoked INTEGER);
    CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY,uid INTEGER REFERENCES users,delta INTEGER,kind TEXT,ref TEXT,ts INTEGER,UNIQUE(uid,kind,ref));
    CREATE TABLE IF NOT EXISTS jobs(uid INTEGER REFERENCES users,rid TEXT,mode TEXT,title TEXT,cost INTEGER,status TEXT,ts INTEGER,result TEXT,PRIMARY KEY(uid,rid));`);
  const get=(sql,...args)=>db.prepare(sql).get(...args),run=(sql,...args)=>db.prepare(sql).run(...args),all=(sql,...args)=>db.prepare(sql).all(...args);
  function atomic(fn){db.exec('BEGIN IMMEDIATE');try{const out=fn();db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}}
  function create(name,password,role='user'){
    requireThat(typeof name==='string'&&/^[a-z0-9_]{3,32}$/.test(name),'用户名需为 3 至 32 位小写字母、数字或下划线');
    requireThat(typeof password==='string'&&password.length>=12&&password.length<=128,'密码长度应为 12 至 128 位');
    requireThat(!get('SELECT id FROM users WHERE name=?',name),'用户名不可用',409);
    return run('INSERT INTO users(name,pass,role) VALUES(?,?,?)',name,passwordHash(password),role).lastInsertRowid;
  }
  if(!get("SELECT id FROM users WHERE role='admin'")){
    const password=initialPassword||token(14);create('admin',password,'admin');
    if(!initialPassword)console.log('首次管理员账号 admin，初始密码仅显示一次，请妥善保存并登录修改。\n'+password);
  }
  function login(name,password){
    requireThat(typeof name==='string'&&typeof password==='string'&&password.length<=128,'用户名或密码不正确',401);
    const row=get('SELECT * FROM users WHERE name=?',name);const hash=passwordHash(password,row?.pass.split(':')[0]);
    requireThat(row&&timingSafeEqual(Buffer.from(row.pass),Buffer.from(hash)),'用户名或密码不正确',401);return row.id;
  }
  const user=id=>get('SELECT id,name,role,balance FROM users WHERE id=?',id);
  function session(id){const key=token();run('DELETE FROM sessions WHERE expires<=?',Date.now());run('INSERT INTO sessions VALUES(?,?,?)',digest(key),id,Date.now()+86400000);return key;}
  const fromCookie=key=>get('SELECT u.id,u.name,u.role,u.balance FROM users u JOIN sessions s ON s.uid=u.id WHERE s.hash=? AND s.expires>?',digest(key),Date.now());
  function change(u,old,next){login(u.name,old);requireThat(typeof next==='string'&&next.length>=12&&next.length<=128&&next!==old,'请设置不同的 12 至 128 位密码');const h=passwordHash(next);atomic(()=>{run('UPDATE users SET pass=? WHERE id=?',h,u.id);run('DELETE FROM sessions WHERE uid=?',u.id);});}
  function issue(uid,amount,days,count){
    requireThat(user(uid)?.role==='admin','仅管理员可操作',403);
    requireThat([[amount,10000],[days,365],[count,50]].every(([n,max])=>Number.isInteger(n)&&n>0&&n<=max),'额度、有效天数或数量超出范围');
    return atomic(()=>Array.from({length:count},()=>{const raw=token(16).toUpperCase();const ts=Date.now();
      run('INSERT INTO codes(hash,tail,amount,issuer,created,expires) VALUES(?,?,?,?,?,?)',digest(raw),raw.slice(-6),amount,uid,ts,ts+days*86400000);
      return raw.match(/.{8}/g).join('-');}));
  }
  function revoke(uid,id){requireThat(user(uid)?.role==='admin','仅管理员可操作',403);
    requireThat(Number.isInteger(id)&&run('UPDATE codes SET revoked=? WHERE id=? AND used IS NULL AND revoked IS NULL AND expires>?',Date.now(),id,Date.now()).changes,'该码已失效',409);}
  function adjust(uid,delta,kind,ref){
    requireThat(run('UPDATE users SET balance=balance+? WHERE id=? AND balance+?>=0',delta,uid,delta).changes,'可用额度不足，请先兑换',409);
    run('INSERT INTO ledger(uid,delta,kind,ref,ts) VALUES(?,?,?,?,?)',uid,delta,kind,ref,Date.now());
  }
  function redeem(uid,code){return atomic(()=>{
    requireThat(typeof code==='string'&&code.length<100,'兑换码格式错误');
    const hash=digest(code.replace(/[\s-]/g,'').toUpperCase()),now=Date.now();
    const row=get('UPDATE codes SET redeemer=?,used=? WHERE hash=? AND used IS NULL AND revoked IS NULL AND expires>? RETURNING id,amount',uid,now,hash,now);
    requireThat(row,'兑换码无效、已使用或已过期',409);adjust(uid,row.amount,'兑换到账',String(row.id));return row.amount;
  });}
  const job=(uid,rid)=>get('SELECT * FROM jobs WHERE uid=? AND rid=?',uid,rid);
  function hold(uid,rid,mode,title){return atomic(()=>{
    requireThat(Object.hasOwn(costs,mode)&&!job(uid,rid),'模式无效或重复请求',409);
    const cost=costs[mode];if(cost)adjust(uid,-cost,mode==='quick'?'快速批改':'详细批改',rid);
    run("INSERT INTO jobs VALUES(?,?,?,?,?,'running',?,NULL)",uid,rid,mode,title,cost,Date.now());
  });}
  function finish(uid,rid,result){return atomic(()=>{
    const row=job(uid,rid);requireThat(row?.status==='running','任务状态已改变',409);
    if(!result&&row.cost)adjust(uid,row.cost,'批改退回',rid);
    run('UPDATE jobs SET status=?,result=? WHERE uid=? AND rid=?',result?'done':'failed',result?JSON.stringify(result):null,uid,rid);
  });}
  // Single server process per database. Interrupted jobs are never resubmitted automatically.
  for(const j of all("SELECT uid,rid FROM jobs WHERE status='running'"))finish(j.uid,j.rid,null);
  return {create,login,session,fromCookie,change,user,issue,redeem,revoke,job,hold,finish,
    logout:key=>run('DELETE FROM sessions WHERE hash=?',digest(key)),
    history:uid=>all("SELECT rid,title,mode,cost,status,ts FROM jobs WHERE uid=? AND status!='deleted' ORDER BY ts DESC LIMIT 100",uid),
    remove:(uid,rid)=>run("UPDATE jobs SET result=NULL,title='',status='deleted' WHERE uid=? AND rid=? AND status!='running'",uid,rid),
    ledger:uid=>all('SELECT delta,kind,ts FROM ledger WHERE uid=? ORDER BY id DESC LIMIT 100',uid),
    codes:()=>all(`SELECT c.id,c.tail,c.amount,c.created,c.expires,c.used,c.revoked,u.name AS recipient FROM codes c LEFT JOIN users u ON u.id=c.redeemer ORDER BY c.id DESC LIMIT 200`),
    close:()=>db.close()};
}
