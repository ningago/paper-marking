import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {application} from '../server.mjs';
import {store} from '../store.mjs';
import {backupOffline,restoreOffline,resetOffline} from '../tools/admin.mjs';

const password=randomUUID(),ownerLogin={name:'admin',password};
const manage='v1/admin/manage',quota='v1/user/quota';
const settings=policy=>({op:'settings',policy});
const grant=(ids,delta=10)=>({op:'adjust',ids,delta,ref:randomUUID(),reason:'数学练习'});
function temporary(t){
  const dir=mkdtempSync(join(tmpdir(),'pm-user-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return join(dir,'test.sqlite');
}
async function site(t,env={ADMIN_PASSWORD:password},mark=null){
  let code;
  const s=application({env,mark,onSetup:v=>code=v,knowledge:{catalog:[],select:()=>null}});
  await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>s.close(resolve)));
  const origin='http://127.0.0.1:'+s.address().port;
  function client(){
    let cookie='';
    return async(path,body,status=200,headers={})=>{
      const r=await fetch(origin+'/api/'+path,{method:body?'POST':'GET',headers:{origin,cookie,'content-type':'application/json',...headers},body:JSON.stringify(body)});
      cookie=r.headers.get('set-cookie')?.split(';')[0]??cookie;
      const out=await r.json();
      if(status===null)return r.status;
      assert.equal(r.status,status,JSON.stringify(out));return out;
    };
  }
  const admin=client();
  if(env.ADMIN_PASSWORD)assert.equal((await admin('login',ownerLogin)).role,'owner');
  return {client,admin,code};
}
test('1.3.0 空库凭本机验证码一次性初始化，个人模式默认不开放注册',async t=>{
  const {admin,code}=await site(t,{});
  assert.equal((await admin('me')).setup,true);
  await admin('signup',ownerLogin,403);
  await admin('setup',{...ownerLogin,code:'wrong'},403);
  await admin('setup',{...ownerLogin,code,password:'123456789012'},400);
  const u=await admin('setup',{...ownerLogin,code});
  assert.equal(u.role,'owner');
  await admin('setup',{...ownerLogin,code},409);
  assert.equal((await admin('me')).signup,false);
  await admin('signup',{name:'user',password},403);
  assert.equal((await admin('v1/admin/settings')).mode,'personal');
});
test('1.3.0 过期初始化码失效，环境关闭注册优先于后台策略',async t=>{
  const {admin,code}=await site(t,{});
  t.mock.timers.enable({apis:['Date'],now:Date.now()+601000});
  await admin('setup',{...ownerLogin,code},403);
  const {admin:owner}=await site(t,{ADMIN_PASSWORD:password,ALLOW_SIGNUP:'false'});
  await owner(manage,settings({registration:'open'}));
  assert.equal((await owner('me')).registration,'closed');
});
test('1.3.0 登录设备上限、单设备撤销、改密和登录保护',async t=>{
  const {client}=await site(t),u=client(),creds={name:'student',password};
  await u('signup',creds);
  const other=client();
  await other('login',{...creds,remember:true});
  const devices=await u('sessions');
  assert.equal(devices.length,2);
  const remote=devices.find(x=>!x.current);
  assert(remote.expires-Date.now()>29*86400000);
  await u('v1/user/disconnect',{sid:remote.sid});
  await other('history',undefined,401);
  for(let i=0;i<5;i++)await client()('login',creds);
  await u('history',undefined,401);
  await other('login',creds);
  assert.equal((await other('sessions')).length,5);
  const next=randomUUID();
  await other('password',{old:password,next});
  await other('history',undefined,401);
  t.mock.timers.enable({apis:['Date'],now:Date.now()+61000});
  for(let i=0;i<5;i++)await u('login',creds,401);
  await u('login',{...creds,password:next},429);
});
test('1.3.0 管理操作超时要求验证，临时密码强制修改，角色变更撤销登录及恢复凭证',async t=>{
  const {admin,client}=await site(t);
  const {id}=await admin(manage,{op:'create',name:'staff',password});
  const u=client(),next=randomUUID();
  await u('login',{name:'staff',password});
  await u('history',undefined,403);
  await u('password',{old:password,next});
  await u('login',{name:'staff',password:next});
  const {code}=await admin(manage,{op:'reset',id});
  await admin(manage,{op:'role',id,role:'admin'});
  await u('reset',{code,name:'staff',next:password},409);
  await u('history',undefined,401);
  await u('login',{name:'staff',password:next});
  await u(manage,settings({quick:2}),403);
  await u(manage,grant([id]),403);
  await u(manage,{op:'reset',id:1},403);
  await u('v1/admin/detail?id=1',undefined,403);
  await admin(manage,{op:'disable',id:1,reason:'禁止'},403);
  t.mock.timers.enable({apis:['Date'],now:Date.now()+610000});
  await admin(manage,{op:'logout',id},428);
  await admin('verify',{password});
  await admin(manage,{op:'logout',id});
  await u('history',undefined,401);
});
test('1.3.0 审核后按申请时赠额，拒绝和一次性密码恢复',async t=>{
  const {admin,client}=await site(t),u=client(),v=client();
  await admin(manage,settings({registration:'approval',bonus:12}));
  const {id,status,balance}=await u('signup',{name:'student',password});
  assert.equal(status,'pending');assert.equal(balance,0);
  await u('history',undefined,403);
  const rejected=await v('signup',{name:'another',password});
  assert.equal((await admin('v1/admin/users?status=pending')).total,2);
  await admin(manage,{op:'reject',id:rejected.id});
  await v('login',{name:'another',password},403);
  await admin(manage,settings({bonus:20}));
  await admin(manage,{op:'approve',id});
  await admin(manage,{op:'approve',id},409);
  await u('login',{name:'student',password});
  assert.equal((await u(quota)).balance,12);
  const {code}=await admin(manage,{op:'reset',id});
  const b={name:'student',code,next:randomUUID()};
  await v('reset',b);
  await v('reset',b,409);
  await u('history',undefined,401);
  await u('login',{name:b.name,password:b.next});
  assert(!JSON.stringify(await admin('v1/admin/audit')).includes(code));
});
test('1.3.0 邀请名额原子发放、注册失败回滚、赠点和附带试用',async t=>{
  const {admin,client}=await site(t);
  await admin(manage,settings({registration:'invite',bonus:2}));
  const {code}=await admin(manage,{op:'invite',label:'班级',amount:4,days:1,capacity:1,pilot:true});
  await client()('signup',{...ownerLogin,invite:code},409);
  const users=[client(),client()];
  const outcomes=await Promise.all(users.map((u,i)=>u('signup',{name:'class'+i,password,invite:code},null)));
  assert.deepEqual([...outcomes].sort(),[200,409]);
  const u=users[outcomes.indexOf(200)];
  assert.equal((await u(quota)).earned,6);
  assert.equal((await u('me')).pilot,true);
  const list=await admin('v1/admin/invitations');
  assert.equal(list[0].used,1);assert(!JSON.stringify(list).includes(code));
});


test('1.3.0 批量调整幂等、部分余额不足时整批回滚，批次撤销只影响未使用码',async t=>{
  const {admin,client}=await site(t),u=client(),v=client();
  const a=await u('signup',{name:'stu',password}),b=await v('signup',{name:'student',password});
  const op=grant([a.id,b.id]);
  await admin(manage,op);await admin(manage,op);await admin(manage,{...op,delta:99},409);
  const {codes}=await admin('issue',{label:'学生',amount:20,days:5,count:2});
  await u('redeem',{code:codes[0]});
  await admin(manage,grant(op.ids,-11),409);
  assert.equal((await u(quota)).balance,30);assert.equal((await v(quota)).balance,10);
  const [batch]=await admin('v1/admin/code-batches');
  assert.equal(batch.redeemed,20);
  assert.equal((await admin(manage,{op:'revokeBatch',id:batch.id})).count,1);
  await v('redeem',{code:codes[1]},409);
  assert.equal((await admin('v1/admin/dashboard')).mismatch,0);
  assert.equal((await admin('v1/admin/ledger')).length,3);
  await admin(manage,settings({redeem:false}));
  await v('redeem',{code:codes[1]},403);
});
const markInput=()=>({subject:'math',title:'模拟试卷',mode:'quick',rid:randomUUID(),cost:1,
  pages:[{type:'answer',data:'data:image/jpeg;base64,/9j/AA=='}]});
const result={items:[{id:'9',max:6,score:3,evidence:'AD',page:1,reason:'订正练习'}],tips:[]};
test('1.3.0 禁用账号即释放在途预留，晚到的结果不能重复结算',async t=>{
  const start=Promise.withResolvers(),finish=Promise.withResolvers();
  const {admin,client}=await site(t,{ADMIN_PASSWORD:password},async()=>{start.resolve();return finish.promise;});
  const u=client(),{id}=await u('signup',{name:'student',password});
  await admin(manage,grant([id]));
  const running=u('mark',markInput(),409);
  await start.promise;
  assert.equal((await u(quota)).reserved,1);
  await admin(manage,{op:'disable',id,reason:'暂停使用'});
  finish.resolve(result);assert.match((await running).error,/任务已终止/);
  await u('history',undefined,401);
  await admin(manage,{op:'enable',id});
  await u('login',{name:'student',password});
  const q=await u(quota);
  assert.equal(q.reserved,0);assert.equal(q.balance,10);assert(q.balanced);
});
test('1.3.0 价格确认、每日限制、供应商用量、导出隔离、撤销注销及到期清理',async t=>{
  const {admin,client}=await site(t,{ADMIN_PASSWORD:password},async({onUsage})=>{
    onUsage({total_tokens:23,cost:0.01,currency:'CNY',secret:'hidden'});return result;
  });
  const u=client(),creds={name:'student',password},{id}=await u('signup',creds);
  await admin(manage,grant([id]));await admin(manage,settings({quick:4,dailyJobs:1}));
  const b=markInput();
  await u('mark',b,409);
  await u('mark',{...b,cost:4});
  await u('mark',{...markInput(),cost:4},429);
  assert.equal((await u(quota)).spent,4);
  const summary=await admin('v1/admin/dashboard');
  assert.equal(summary.usage[0].amount,0.01);assert.equal(summary.usage[0].tokens,23);
  await admin('report?rid='+b.rid,undefined,404);
  await u('v1/user/profile',{display:'学生甲'});
  await u('v1/user/export',{password:'wrong'},401);
  const out=await u('v1/user/export',{password});
  assert.equal(out.reports[0].title,b.title);
  assert.equal(out.user.display,'学生甲');assert.doesNotMatch(JSON.stringify(out),/hidden|pass|hash|cookie|secret/);
  await u('v1/user/deactivate',{password});await u('login',creds);
  await u('mark',b,403);
  await u('v1/user/cancel-deactivation',{});
  assert.equal((await u('history')).length,1);
  await u('v1/user/deactivate',{password});
  t.mock.timers.enable({apis:['Date'],now:Date.now()+8*86400000});
  await u('login',creds,403);
});
test('1.3.0 本机离线备份、独占保护、密码恢复和还原',t=>{
  const path=temporary(t),next=randomUUID(),rid=randomUUID();
  let d=store(path,password);
  const id=d.login('admin',password),session=d.session(id);
  d.manage(d.user(id),grant([id]));
  d.hold(id,rid,'quick','历史批阅');d.finish(id,rid,result);
  assert.throws(()=>backupOffline(path),/独占/);d.close();
  const file=backupOffline(path);
  resetOffline(path,'admin',next);
  d=store(path,password);
  assert.equal(d.login('admin',next),id);assert(!d.fromCookie(session));
  d.manage(d.user(id),grant([id]));d.remove(id,rid);d.close();
  assert(restoreOffline(path,file));
  d=store(path,next);
  try{
    assert.equal(d.login('admin',password),id);assert.equal(d.user(id).balance,9);
    assert.equal(d.history(id)[0].title,'历史批阅');assert(!d.fromCookie(session));
  }finally{d.close();}
});
test('1.3.0 多管理员迁移失败回滚，指定 owner 后升级且保留原库快照',t=>{
  const path=temporary(t),db=new DatabaseSync(path);
  db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,name TEXT UNIQUE,pass TEXT NOT NULL,role TEXT CHECK(role IN ('admin','user')),balance INTEGER DEFAULT 0);
    INSERT INTO users VALUES(1,'first','unused','admin',0),(2,'second','unused','admin',20);
    CREATE TABLE ledger(id INTEGER PRIMARY KEY,uid INTEGER REFERENCES users,delta INTEGER,kind TEXT,ref TEXT,ts INTEGER,UNIQUE(uid,kind,ref));
    INSERT INTO ledger VALUES(1,2,20,'兑换到账','1',0);`);
  db.close();
  assert.throws(()=>store(path,password),/MIGRATE_OWNER/);
  const check=new DatabaseSync(path,{readOnly:true});
  assert(!check.prepare("SELECT 1 FROM sqlite_master WHERE name='schema_migrations'").get());check.close();
  const d=store(path,password,{MIGRATE_OWNER:'second'});
  try{
    assert.equal(d.user(1).role,'admin');assert.equal(d.user(2).role,'owner');
    assert.equal(d.quota(2).balance,20);assert(d.quota(2).balanced);
  }finally{d.close();}
  assert.equal(readdirSync(join(path,'..','backups')).filter(x=>x.includes('pre130')).length,2);
});
test('1.3.0 注销到期清除账号资料、草稿与报告，保留流水',t=>{
  const d=store(':memory:',password),id=d.register({name:'student',password}),rid=randomUUID();
  try{
    d.manage(d.user(1),grant([id]));
    d.hold(id,rid,'quick','历史批阅');d.finish(id,rid,result);
    d.personal(d.user(id),d.session(id),'deactivate',{password});
    t.mock.timers.enable({apis:['Date'],now:Date.now()+8*86400000});d.cleanup();
    assert.equal(d.user(id).status,'deleted');assert.notEqual(d.user(id).name,'student');
    assert.equal(d.job(id,rid).result,null);assert.equal(d.job(id,rid).title,'');
    assert(d.quota(id).balanced);assert.equal(d.quota(id).balance,9);
  }finally{d.close();}
});


test('1.3.0 兼容旧库唯一管理员、密码、未用兑换码、报告和未完成批阅',t=>{
  const path=temporary(t),seed=store(path,password);
  const code=seed.issue(1,10,1,1)[0];
  seed.close();
  const original=new DatabaseSync(path);
  const {pass}=original.prepare('SELECT pass FROM users WHERE id=1').get();
  const {hash}=original.prepare('SELECT hash FROM codes WHERE id=1').get();
  original.close();
  const oldPath=path+'.legacy',legacy=new DatabaseSync(oldPath);
  legacy.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,name TEXT UNIQUE,pass TEXT NOT NULL,role TEXT CHECK(role IN ('admin','user')),balance INTEGER DEFAULT 0);
    CREATE TABLE codes(id INTEGER PRIMARY KEY,hash TEXT UNIQUE,tail TEXT,amount INTEGER,issuer INTEGER REFERENCES users,created INTEGER,expires INTEGER,redeemer INTEGER REFERENCES users,used INTEGER,revoked INTEGER);
    CREATE TABLE ledger(id INTEGER PRIMARY KEY,uid INTEGER REFERENCES users,delta INTEGER,kind TEXT,ref TEXT,ts INTEGER,UNIQUE(uid,kind,ref));
    CREATE TABLE jobs(uid INTEGER REFERENCES users,rid TEXT,mode TEXT,title TEXT,cost INTEGER,status TEXT,ts INTEGER,result TEXT,PRIMARY KEY(uid,rid));`);
  legacy.prepare("INSERT INTO users VALUES(1,'admin',?,'admin',6)").run(pass);
  legacy.prepare("INSERT INTO codes VALUES(1,?,'123456',10,1,0,?,NULL,NULL,NULL)").run(hash,Date.now()+60000);
  legacy.exec(`INSERT INTO ledger VALUES(1,1,10,'兑换到账','2',0),(2,1,-1,'快速批改','a',0),(3,1,-3,'详细批改','b',0);
    INSERT INTO jobs VALUES(1,'a','quick','原报告',1,'done',0,'{}'),(1,'b','detail','中断任务',3,'running',0,NULL);`);
  legacy.close();
  const d=store(oldPath,randomUUID());
  try{
    assert.equal(d.user(d.login('admin',password)).role,'owner');
    assert.equal(d.job(1,'a').title,'原报告');
    assert.equal(d.job(1,'b').status,'failed');
    assert.equal(d.quota(1).balance,9);assert.equal(d.quota(1).reserved,0);
    d.redeem(1,code);
    assert.equal(d.quota(1).balance,19);assert(d.quota(1).balanced);
  }finally{d.close();}
});
test('1.3.0 还原后禁止复用备份内的旧兑换码、邀请和密码恢复凭证',t=>{
  const path=temporary(t),d=store(path,password),owner=d.user(1);
  const id=d.register({name:'learner',password});
  const code=d.issue(1,10,2,1)[0];
  const reset=d.manage(owner,{op:'reset',id});
  const invite=d.manage(owner,{op:'invite',amount:0,capacity:2,days:1,label:'课堂'});
  d.manage(owner,settings({registration:'invite'}));d.close();
  const file=backupOffline(path);
  restoreOffline(path,file);
  const next=store(path,password);
  try{
    assert.throws(()=>next.redeem(id,code),/兑换码无效/);
    assert.throws(()=>next.register({name:'student',password,invite:invite.code}),/邀请码无效/);
    assert.throws(()=>next.reset({name:'learner',code:reset.code,next:randomUUID()}),/恢复凭证无效/);
  }finally{next.close();}
});
test('1.3.0 保留期限自动清理，不额外扣款，管理员不可自发自兑',t=>{
  const d=store(':memory:',password),owner=d.user(1),rid=randomUUID();
  try{
    const id=d.register({name:'teacher',password});
    d.manage(owner,{op:'role',id,role:'admin'});
    const code=d.issue(id,10,2,1)[0];
    assert.throws(()=>d.redeem(id,code),/超级管理员/);
    d.manage(owner,settings({reportDays:1,usageDays:1,loginDays:1,auditDays:1,quota:false}));
    d.hold(1,rid,'quick','演示',null,0);
    d.track(1,rid,'classic')({total_tokens:30});
    d.finish(1,rid,result);
    assert.equal(d.quota(1).spent,0);assert.equal(d.history(1).length,1);
    t.mock.timers.enable({apis:['Date'],now:Date.now()+2*86400000});d.cleanup();
    assert.equal(d.history(1).length,0);
    assert.equal(d.adminView(owner,'dashboard').usage.length,0);
    assert.equal(d.adminView(owner,'audit').logs.length,0);
  }finally{d.close();}
});

test('1.3.0 多标签切换账号后拒绝旧页面的请求，避免跨账号写入',async t=>{
  let calls=0;
  const {client}=await site(t,{ADMIN_PASSWORD:password},()=>{calls++;return result;});
  const tab=client();
  const student=await tab('signup',{name:'learner',password});
  await tab('login',ownerLogin);
  const previous={'x-paper-user':String(student.id)};
  assert.equal((await tab('mark',markInput(),409,previous)).accountChanged,true);
  await tab('v1/user/profile',{display:'旧页面'},409,previous);
  assert.equal(calls,0);
  assert.notEqual((await tab('me')).user.display,'旧页面');
});
