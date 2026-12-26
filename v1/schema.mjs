import {migrateInbox} from './review-inbox.mjs';
import {migrateDeployment} from './deploy-schema.mjs';
import {migrateCosts} from './cost-schema.mjs';
import {migrateModels} from './model-schema.mjs';
import {DatabaseSync} from 'node:sqlite';
import {dirname,join} from 'node:path';
import {mkdirSync,chmodSync} from 'node:fs';
import {randomUUID} from 'node:crypto';

export function snapshot(db,path,tag='manual'){
  const dir=join(dirname(path),'backups');
  mkdirSync(dir,{recursive:true,mode:0o700});
  const file=join(dir,`paper-${tag}-${Date.now()}-${randomUUID().slice(0,8)}.sqlite`);
  db.prepare('VACUUM INTO ?').run(file);
  chmodSync(file,0o600);
  const copy=new DatabaseSync(file,{readOnly:true});
  try{
    if(copy.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('备份完整性检查未通过');
  }finally{copy.close();}
  return file;
}

const schema=`
  CREATE TABLE users_new(
    id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE,pass TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('owner','admin','user')),balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0),
    display TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('pending','active','disabled','rejected','closing','deleted')),
    created INTEGER,last_login INTEGER,changed INTEGER,must_change INTEGER NOT NULL DEFAULT 0,
    disabled_reason TEXT,delete_at INTEGER,grant_points INTEGER NOT NULL DEFAULT 0);
  INSERT INTO users_new(id,name,pass,role,balance,display) SELECT id,name,pass,role,balance,name FROM users;
  DROP TABLE users;
  ALTER TABLE users_new RENAME TO users;
  CREATE UNIQUE INDEX owner_only ON users(role) WHERE role='owner';
  ALTER TABLE sessions ADD COLUMN device TEXT DEFAULT '旧设备';
  ALTER TABLE sessions ADD COLUMN created INTEGER DEFAULT 0;
  ALTER TABLE sessions ADD COLUMN seen INTEGER DEFAULT 0;
  ALTER TABLE sessions ADD COLUMN verified INTEGER DEFAULT 0;
  ALTER TABLE sessions ADD COLUMN sid TEXT;
  DELETE FROM sessions WHERE uid IN (SELECT id FROM users WHERE role='admin');
  UPDATE sessions SET sid=lower(hex(randomblob(16)));
  CREATE UNIQUE INDEX session_device ON sessions(sid);
  CREATE INDEX session_user ON sessions(uid);
  CREATE TABLE system_settings(id INTEGER PRIMARY KEY CHECK(id=1),initialized INTEGER NOT NULL,policy TEXT NOT NULL);
  CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,installed INTEGER);
  CREATE TABLE invitations(id INTEGER PRIMARY KEY,hash TEXT UNIQUE,tail TEXT,label TEXT,issuer INTEGER REFERENCES users,
    capacity INTEGER,used INTEGER DEFAULT 0,amount INTEGER,pilot INTEGER,expires INTEGER,revoked INTEGER);
  CREATE TABLE password_resets(uid INTEGER PRIMARY KEY REFERENCES users,hash TEXT UNIQUE,expires INTEGER,issuer INTEGER);
  CREATE TABLE login_events(id INTEGER PRIMARY KEY,uid INTEGER,ts INTEGER,success INTEGER,device TEXT);
  CREATE INDEX login_history ON login_events(uid,ts);
  CREATE TABLE audit_logs(id INTEGER PRIMARY KEY,actor INTEGER,target INTEGER,action TEXT,detail TEXT,ts INTEGER);
  CREATE TABLE code_batches(id INTEGER PRIMARY KEY,label TEXT,issuer INTEGER,created INTEGER);
  ALTER TABLE codes ADD COLUMN batch INTEGER REFERENCES code_batches;
  CREATE TABLE quota_holds(uid INTEGER REFERENCES users,rid TEXT,amount INTEGER,created INTEGER,closed INTEGER,charged INTEGER,
    PRIMARY KEY(uid,rid));
  INSERT INTO quota_holds SELECT uid,rid,cost,ts,NULL,NULL FROM jobs WHERE status IN ('running','grading','partial') AND cost>0;
  CREATE TABLE quota_operations(ref TEXT PRIMARY KEY,payload TEXT);
  CREATE TABLE api_usage(id INTEGER PRIMARY KEY,uid INTEGER,rid TEXT,stage TEXT,ts INTEGER,tokens INTEGER,cost REAL,unit TEXT,model TEXT);
  CREATE INDEX usage_owner ON api_usage(uid,ts);
  CREATE INDEX ledger_user ON ledger(uid,id);
  CREATE INDEX job_time ON jobs(uid,ts);
`;

export function defaults(mode='personal'){
  return {mode,registration:mode==='personal'?'closed':mode==='teaching'?'invite':'open',
    quota:true,redeem:true,bonus:0,quick:1,detail:3,dailyJobs:0,dailyPoints:0,parallel:3,
    loginDays:90,auditDays:180,usageDays:180,reportDays:0};
}
export function migrate(db,path,legacyDDL,env){
  const table=name=>db.prepare('SELECT 1 FROM sqlite_master WHERE type=? AND name=?').get('table',name);
  db.exec('PRAGMA busy_timeout=3000');
  if(table('schema_migrations')){
    const v=db.prepare('SELECT max(version) v FROM schema_migrations').get().v;
    if(v===130&&path!==':memory:')snapshot(db,path,'pre131');
    if(v===131&&path!==':memory:')snapshot(db,path,'pre132');
    if(v===132&&path!==':memory:')snapshot(db,path,'pre136');
    if(v===136&&path!==':memory:')snapshot(db,path,'pre137');
    if(![130,131,132,136,137].includes(v))throw Error('用户库版本不兼容，请核对部署包');
  }else{
    const old=!!table('users');
    if(old&&path!==':memory:')snapshot(db,path,'pre130');
    db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE');
    try{
      db.exec(legacyDDL);
      const admins=db.prepare("SELECT id,name FROM users WHERE role='admin'").all();
      const owner=admins.length===1?admins[0]:admins.find(a=>a.name===env.MIGRATE_OWNER);
      if(old&&!owner)throw Error(admins.length?'旧库有多个管理员，请在 .env 中以 MIGRATE_OWNER 指定超级管理员用户名':'旧库缺少管理员，请使用备份恢复，不能重新开放初始化');
      db.exec(schema);
      if(owner)db.prepare("UPDATE users SET role='owner' WHERE id=?").run(owner.id);
      const policy=defaults(old||env.ADMIN_PASSWORD?'open':'personal');
      if(env.ALLOW_SIGNUP==='false')policy.registration='closed';
      db.prepare('INSERT INTO system_settings VALUES(1,?,?)').run(+old,JSON.stringify(policy));
      db.prepare('INSERT INTO schema_migrations VALUES(130,?)').run(Date.now());
      if(db.prepare('PRAGMA foreign_key_check').get())throw Error('旧库关联检查失败，已取消迁移');
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
  }
  if(!db.prepare('SELECT 1 FROM schema_migrations WHERE version=131').get())migrateModels(db);
  if(!db.prepare('SELECT 1 FROM schema_migrations WHERE version=132').get())migrateCosts(db);
  if(!db.prepare('SELECT 1 FROM schema_migrations WHERE version=136').get())migrateDeployment(db);
  if(!db.prepare('SELECT 1 FROM schema_migrations WHERE version=137').get())migrateInbox(db);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL');
  if(db.prepare('SELECT initialized FROM system_settings').get()?.initialized!==0&&
    !db.prepare("SELECT 1 FROM users WHERE role='owner' AND status='active'").get())throw Error('超级管理员异常，请停机检查备份或使用本地恢复工具');
}
