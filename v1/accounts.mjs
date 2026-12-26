import {timingSafeEqual} from 'node:crypto';
import {defaults} from './schema.mjs';
import {reportView} from './scoring/index.mjs';

const day=86400000,minute=60000;
export const manager=u=>u?.role==='admin'||u?.role==='owner';
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const nameOK=s=>typeof s==='string'&&/^[a-z0-9_]{3,32}$/.test(s);
const displayOK=s=>typeof s==='string'&&s.trim()&&s.length<=30&&!/[\x00-\x1f]/.test(s);
const roles=['admin','user'];
const normalize=s=>typeof s==='string'&&s.length<=128?s.replace(/[\s-]/g,'').toUpperCase():'';
const device=ua=>[(/Android|Windows|Mac OS|Linux|iPhone/.exec(ua)||['其他设备'])[0],
  /Edg\//.test(ua)?'Edge':(/Firefox|Chrome|Safari/.exec(ua)||['浏览器'])[0]].join(' · ');
const publicFields='id,name,display,role,status,balance,must_change AS mustChange,created,last_login AS lastLogin,delete_at AS deleteAt';
export function accounts({get,all,run,atomic,token,digest,passwordHash,requireThat:check,adjust,env,stopJobs,audit}){
  const policy=()=>{
    const p=JSON.parse(get('SELECT policy FROM system_settings WHERE id=1').policy);
    if(env.ALLOW_SIGNUP==='false')p.registration='closed';
    return p;
  };
  const prices=()=>{const p=policy();return {local:0,quick:p.quota?p.quick:0,detail:p.quota?p.detail:0};};
  const ready=()=>get('SELECT initialized FROM system_settings WHERE id=1').initialized===1;
  const user=id=>get(`SELECT ${publicFields},(SELECT coalesce(sum(amount),0) FROM quota_holds WHERE uid=users.id AND closed IS NULL) AS reserved FROM users WHERE id=?`,id);
  function validPassword(p,name){
    check(typeof p==='string'&&p.length>=12&&p.length<=128&&p.trim().length>=12,'密码长度应为 12 至 128 位');
    check(!/^(.)\1+$|^(?:123456789012|1234567890123456|password1234|qwertyuiop12|admin12345678|abcdefghijkl)$/i.test(p)&&p.toLowerCase()!==name,'请避免常见弱密码、重复字符或用户名');
  }
  function create(name,password,role='user',display=name,status='active',bonus=0){
    check(nameOK(name),'用户名需为 3 至 32 位小写字母、数字或下划线');
    check(displayOK(display),'显示名称应为 1 至 30 个字符');
    validPassword(password,name);
    check(!get('SELECT 1 FROM users WHERE name=?',name),'用户名不可用',409);
    return run('INSERT INTO users(name,pass,role,display,status,created,grant_points) VALUES(?,?,?,?,?,?,?)',
      name,passwordHash(password),role,display.trim(),status,Date.now(),bonus).lastInsertRowid;
  }
  function configure(input){
    const p=defaults(input.mode);
    check(['personal','teaching','open'].includes(p.mode),'部署模式无效');
    for(const k of Object.keys(p))if(input[k]!==undefined)p[k]=input[k];
    check(['open','closed','invite','approval'].includes(p.registration)&&typeof p.quota==='boolean'&&typeof p.redeem==='boolean','请检查注册和兑换政策');
    if(p.mode==='personal')p.registration='closed';
    if(env.ALLOW_SIGNUP==='false')p.registration='closed';
    for(const k of ['bonus','quick','detail','dailyJobs','dailyPoints'])check(int(p[k],0,10000),'额度或每日上限无效');
    check(int(p.parallel,1,3),'并发上限应为 1 至 3');
    for(const k of ['loginDays','auditDays','usageDays','reportDays'])check(int(p[k],k==='reportDays'?0:1,3650),'保留天数无效');
    run('UPDATE system_settings SET policy=? WHERE id=1',JSON.stringify(p));return p;
  }
  function initialize(b){return atomic(()=>{
    check(!ready()&&!get('SELECT 1 FROM users'),'系统已初始化',409);
    const id=create(b.name,b.password,'owner',b.display||'系统管理员');
    configure(b);
    run('UPDATE system_settings SET initialized=1 WHERE id=1');
    audit(id,'初始化系统',id,b.mode);
    return id;
  });}
  function register(b){return atomic(()=>{
    const p=policy();check(ready()&&p.registration!=='closed','注册已关闭',403);
    let invite;
    if(p.registration==='invite'){
      invite=get('UPDATE invitations SET used=used+1 WHERE hash=? AND used<capacity AND expires>? AND revoked IS NULL RETURNING *',digest(normalize(b.invite)),Date.now());
      check(invite,'邀请码无效、名额已满或已过期',409);
    }
    const pending=p.registration==='approval',amount=p.bonus+(invite?.amount??0);
    const id=create(b.name,b.password,'user',b.display||b.name,pending?'pending':'active',pending?amount:0);
    if(amount&&!pending)adjust(id,amount,'注册赠送','signup');
    if(invite?.pilot)run('INSERT INTO pilot_access VALUES(?)',id);
    audit(id,'注册账号',id,invite?'邀请码 #'+invite.id:p.registration);
    return id;
  });}
  function login(name,password,ua=''){
    const invalid='用户名或密码不正确';
    check(nameOK(name)&&typeof password==='string'&&password.length<=128,invalid,401);
    const row=get('SELECT id,pass,status,delete_at FROM users WHERE name=?',name),now=Date.now();
    const recent=row&&get(`SELECT count(*) n,max(ts) last FROM login_events WHERE uid=? AND success=0 AND ts>?
      AND id>coalesce((SELECT max(id) FROM login_events WHERE uid=? AND success=1),0)`,row.id,now-10*minute,row.id);
    if(recent?.n>=5&&now-recent.last<Math.min(300000,15000*2**(recent.n-5)))check(false,'尝试过于频繁，请稍后再试',429);
    const hash=passwordHash(password,row?.pass.split(':')[0]);
    const ok=row&&hash.length===row.pass.length&&timingSafeEqual(Buffer.from(row.pass),Buffer.from(hash));
    const allowed=ok&&(['active','pending'].includes(row.status)||row.status==='closing'&&row.delete_at>now);
    run('INSERT INTO login_events(uid,ts,success,device) VALUES(?,?,?,?)',row?.id??null,now,allowed?1:0,device(ua));
    check(ok,invalid,401);check(allowed,'账号已禁用或未通过审核，请联系管理员',403);
    run('UPDATE users SET last_login=? WHERE id=?',now,row.id);
    return row.id;
  }
  const logoutAll=id=>run('DELETE FROM sessions WHERE uid=?',id);
  const logout=key=>run('DELETE FROM sessions WHERE hash=?',digest(key));
  function session(id,ua='',remember=false){
    const key=token(),now=Date.now(),staff=manager(user(id));
    const ttl=staff?day/2:remember?day*30:day;
    atomic(()=>{
      run('DELETE FROM sessions WHERE expires<=?',now);
      run('DELETE FROM sessions WHERE uid=? AND rowid NOT IN (SELECT rowid FROM sessions WHERE uid=? ORDER BY seen DESC,rowid DESC LIMIT ?)',id,id,staff?2:4);
      run('INSERT INTO sessions(hash,uid,expires,device,created,seen,verified,sid) VALUES(?,?,?,?,?,?,?,?)',
        digest(key),id,now+ttl,device(ua),now,now,now,token(16));
    });
    return key;
  }
  function fromCookie(key){
    if(!key)return;
    const now=Date.now(),row=get('SELECT uid,seen FROM sessions WHERE hash=? AND expires>?',digest(key),now);
    if(!row)return;
    const u=user(row.uid);
    if(!['active','pending','closing'].includes(u?.status)||u.status==='closing'&&u.deleteAt<=now)return;
    if(now-row.seen>minute)run('UPDATE sessions SET seen=? WHERE hash=?',now,digest(key));
    return u;
  }
  function verify(u,password,key){
    login(u.name,password);
    run('UPDATE sessions SET verified=? WHERE uid=? AND hash=?',Date.now(),u.id,digest(key));
  }
  function recent(key){
    check(get('SELECT 1 FROM sessions WHERE hash=? AND verified>?',digest(key),Date.now()-10*minute),'请重新验证登录密码',428);
  }
  function setPassword(id,password,actor,action){
    const target=user(id);check(target&&target.status!=='deleted','账号不可用',409);
    validPassword(password,target.name);
    run('UPDATE users SET pass=?,changed=?,must_change=0 WHERE id=?',passwordHash(password),Date.now(),id);
    logoutAll(id);
    run('DELETE FROM password_resets WHERE uid=?',id);
    run('INSERT INTO login_events(uid,ts,success,device) VALUES(?,?,1,?)',id,Date.now(),'密码已更新');
    audit(actor,action,id);
  }
  function change(u,old,next){
    login(u.name,old);check(next!==old,'新密码不能与原密码相同');
    atomic(()=>setPassword(u.id,next,u.id,'修改密码'));
  }
  function reset(b){return atomic(()=>{
    const row=get('SELECT uid,issuer FROM password_resets WHERE hash=? AND expires>?',digest(normalize(b.code)),Date.now());
    const target=row&&user(row.uid);
    check(target?.name===b.name&&target?.status==='active'&&target.role!=='owner','恢复凭证无效或已过期',409);
    setPassword(row.uid,b.next,row.issuer,'凭证恢复密码');
  });}
  function ownerReset(name,next){return atomic(()=>{
    const row=get("SELECT id FROM users WHERE role='owner' AND name=? AND status='active'",name);
    check(row,'超级管理员不存在');
    setPassword(row.id,next,null,'本地恢复超级管理员密码');
  });}
  function devices(id,key){
    return all('SELECT sid,device,created,seen,expires,hash=? AS current FROM sessions WHERE uid=? AND expires>? ORDER BY seen DESC',digest(key),id,Date.now());
  }
  function quota(uid){
    const u=user(uid);
    const totals=get(`SELECT coalesce(sum(CASE WHEN kind IN ('注册赠送','兑换到账') THEN delta ELSE 0 END),0) earned,
      coalesce(sum(CASE WHEN kind='人工调整' THEN delta ELSE 0 END),0) adjusted,
      coalesce(sum(delta),0) ledger FROM ledger WHERE uid=?`,uid);
    const spent=get(`SELECT -coalesce(sum(delta),0) - ? spent FROM ledger WHERE uid=? AND kind NOT IN ('注册赠送','兑换到账','人工调整')`,u.reserved,uid).spent;
    return {...totals,spent,balance:u.balance,reserved:u.reserved,balanced:u.balance===totals.ledger};
  }
  function limits(uid,cost){
    const p=policy(),u=user(uid);
    check(u?.status==='active'&&!u.mustChange,'账号暂不可用',403);
    const start=new Date().setHours(0,0,0,0);
    const stats=get(`SELECT count(*) n,coalesce(sum(CASE WHEN status!='failed' THEN cost ELSE 0 END),0) used
      FROM jobs WHERE uid=? AND mode IN ('quick','detail') AND ts>=?`,uid,start);
    check(!p.dailyJobs||stats.n<p.dailyJobs,'已达到每日批阅次数上限',429);
    check(!p.dailyPoints||stats.used+cost<=p.dailyPoints,'已达到每日点数上限',429);
    check(get("SELECT count(*) n FROM jobs WHERE uid=? AND status IN ('running','grading','partial')",uid).n<p.parallel,'请先结束当前批阅',429);
  }
  function grant(actor,b){
    const ids=b.ids??[b.id],delta=b.delta;
    check(Array.isArray(ids)&&ids.length&&ids.length<=100&&ids.every(Number.isSafeInteger)&&new Set(ids).size===ids.length,'请核对所选账号');
    check(int(delta,-10000,10000)&&delta!==0&&typeof b.reason==='string'&&b.reason.trim()&&b.reason.length<=120,'请填写有效调整额度与原因');
    check(typeof b.ref==='string'&&/^[a-f0-9-]{36}$/.test(b.ref),'缺少操作编号');
    const payload=digest(JSON.stringify([actor.id,ids,delta,b.reason]));
    const prev=get('SELECT payload FROM quota_operations WHERE ref=?',b.ref);
    if(prev){check(prev.payload===payload,'操作编号冲突',409);return;}
    run('INSERT INTO quota_operations VALUES(?,?)',b.ref,payload);
    for(const id of ids){
      const target=user(id);check(target?.status==='active'&&(actor.role==='owner'||target.role==='user'),'仅可调整有权限的正常账号',403);
      adjust(id,delta,'人工调整','manual-'+b.ref);
      audit(actor.id,'人工调整',id,delta+' 点 · '+b.reason);
    }
  }
  function manage(actor,b){return atomic(()=>{
    check(manager(actor),'仅管理员可操作',403);
    const {op,id}=b,owner=actor.role==='owner';
    if(op==='settings'){
      check(owner,'仅超级管理员可操作',403);
      const prev=policy();
      if(b.previous)check(JSON.stringify(prev)===JSON.stringify(b.previous),'配置已更改，请刷新后重试',409);
      run("INSERT INTO setting_revisions(ts,actor,kind,config) VALUES(?,?,'policy',?)",Date.now(),actor.id,JSON.stringify(prev));
      const next=configure({...prev,...b.policy});
      audit(actor.id,'更新系统设置',null,JSON.stringify(next));return next;
    }
    if(op==='adjust'){grant(actor,b);return;}
    if(op==='create'){
      const role=b.role??'user';check(roles.includes(role)&&(owner||role==='user'),'无权创建该角色',403);
      const uid=create(b.name,b.password,role,b.display||b.name);
      run('UPDATE users SET must_change=1 WHERE id=?',uid);
      audit(actor.id,'创建账号',uid,role);return {id:uid};
    }
    if(op==='invite'){
      check(displayOK(b.label)&&int(b.capacity,1,10000)&&int(b.days,1,365)&&int(b.amount,0,10000),'邀请码参数无效');
      const code=token(16).toUpperCase();
      const n=run('INSERT INTO invitations(hash,tail,label,issuer,capacity,amount,pilot,expires) VALUES(?,?,?,?,?,?,?,?)',
        digest(code),code.slice(-6),b.label,actor.id,b.capacity,b.amount,+(b.pilot===true),Date.now()+b.days*day).lastInsertRowid;
      audit(actor.id,'生成邀请码',null,'#'+n);return {code};
    }
    if(op==='revokeInvite'||op==='revokeBatch'){
      check(Number.isSafeInteger(id),'编号无效');
      const n=op==='revokeInvite'?run('UPDATE invitations SET revoked=? WHERE id=? AND revoked IS NULL',Date.now(),id):
        run('UPDATE codes SET revoked=? WHERE batch=? AND used IS NULL AND revoked IS NULL AND expires>?',Date.now(),id,Date.now());
      audit(actor.id,op==='revokeInvite'?'撤销邀请码':'撤销兑换批次',null,'#'+id);return {count:n.changes};
    }
    const u=Number.isSafeInteger(id)&&user(id);
    check(u&&u.status!=='deleted'&&u.role!=='owner'&&u.id!==actor.id&&(owner||u.role==='user'),'无权管理此账号',403);
    if(op==='reset'){
      check(u.status==='active','仅正常账号可恢复');
      const code=token(16).toUpperCase();
      run('INSERT OR REPLACE INTO password_resets VALUES(?,?,?,?)',id,digest(code),Date.now()+15*minute,actor.id);
      audit(actor.id,'发放一次性恢复凭证',id);return {code};
    }
    if(op==='role'){
      check(owner&&roles.includes(b.role)&&u.role!==b.role&&u.status==='active','请核对账号和角色',403);
      run('UPDATE users SET role=? WHERE id=?',b.role,id);audit(actor.id,'变更角色',id,b.role);
    }else if(op==='logout'){
      audit(actor.id,'强制退出',id);
    }else if(op==='pilot'){
      check(u.status==='active'&&u.role==='user'&&typeof b.enabled==='boolean','请核对试用权限');
      run(b.enabled?'INSERT OR IGNORE INTO pilot_access VALUES(?)':'DELETE FROM pilot_access WHERE uid=?',id);
      audit(actor.id,b.enabled?'开通试用':'撤销试用',id);return;
    }else{
      const next={approve:'active',reject:'rejected',disable:'disabled',enable:'active'}[op];
      check((['approve','reject'].includes(op)&&u.status==='pending')||(op==='disable'&&u.status==='active')||(op==='enable'&&u.status==='disabled'),'账号状态不允许该操作',409);
      const reason=typeof b.reason==='string'?b.reason.trim().slice(0,120):'';
      if(op==='disable'){check(reason,'请填写禁用原因');stopJobs(id);}
      if(op==='approve'){
        const n=get('SELECT grant_points FROM users WHERE id=?',id).grant_points;
        if(n)adjust(id,n,'注册赠送','signup');
      }
      run('UPDATE users SET status=?,disabled_reason=?,grant_points=0 WHERE id=?',next,reason||null,id);
      audit(actor.id,{approve:'通过注册',reject:'拒绝注册',disable:'禁用账号',enable:'恢复账号'}[op],id,reason);
    }
    logoutAll(id);run('DELETE FROM password_resets WHERE uid=?',id);
    if(op==='role'||op==='disable'){
      run('DELETE FROM password_resets WHERE issuer=?',id);
      if(u.role==='admin'){
        run('UPDATE invitations SET revoked=? WHERE issuer=? AND revoked IS NULL',Date.now(),id);
        run('UPDATE codes SET revoked=? WHERE issuer=? AND revoked IS NULL AND used IS NULL',Date.now(),id);
      }
    }
  });}

  function list(actor,query){
    const page=Math.max(1,Number(query.get('page'))|0),status=query.get('status')||'',search='%'+(query.get('q')||'').slice(0,40)+'%';
    const order={balance:'balance DESC',name:'name',last:'last_login DESC'}[query.get('sort')];
    const where=`FROM users WHERE status!='deleted' AND (? OR role='user') AND (?='' OR status=?) AND (name LIKE ? OR display LIKE ?)`;
    const args=[+(actor.role==='owner'),status,status,search,search];
    const rows=all(`SELECT ${publicFields},EXISTS(SELECT 1 FROM pilot_access WHERE uid=users.id) AS pilot,
      (SELECT coalesce(sum(amount),0) FROM quota_holds WHERE uid=users.id AND closed IS NULL) reserved
      ${where} ORDER BY ${typeof order==='string'?order+',':''}id DESC LIMIT 25 OFFSET ?`,...args,(page-1)*25);
    return {rows,page,total:get('SELECT count(*) n '+where,...args).n};
  }
  function dashboard(){
    const now=new Date(),today=new Date().setHours(0,0,0,0);
    const since=new Date(now.getFullYear(),now.getMonth(),now.getDate()-29).getTime();
    return {users:get("SELECT count(*) n FROM users WHERE status!='deleted'").n,
      active:get('SELECT count(DISTINCT uid) n FROM sessions WHERE seen>=?',today).n,
      pending:get("SELECT count(*) n FROM users WHERE status='pending'").n,
      mismatch:get('SELECT count(*) n FROM users WHERE balance!=coalesce((SELECT sum(delta) FROM ledger WHERE uid=users.id),0)').n,
      tasks:all(`SELECT date(ts/1000,'unixepoch','localtime') date,count(*) n,sum(status='failed') failed,
        sum(mode='quick') quick,sum(mode='detail') detail,sum(CASE WHEN status IN ('done','deleted') THEN cost ELSE 0 END) points
        FROM jobs WHERE ts>=? GROUP BY date ORDER BY date DESC`,since),
      usage:all(`SELECT date(ts/1000,'unixepoch','localtime') date,unit,count(*) n,count(cost) known,sum(cost) amount,sum(tokens) tokens FROM api_usage WHERE ts>=? GROUP BY date,unit ORDER BY date DESC`,since)};
  }
  function adminView(actor,section,query){
    check(manager(actor),'仅管理员可操作',403);
    const owner=actor.role==='owner';
    switch(section){
      case 'dashboard':return dashboard();
      case 'settings':check(owner,'仅超级管理员可操作',403);return policy();
      case 'users':return list(actor,query);
      case 'detail':{
        const key=Number(query.get('id'));
        const target=Number.isSafeInteger(key)&&user(key);check(target&&target.status!=='deleted'&&(owner||target.role==='user'),'无权访问',403);
        const id=target.id;
        return {user:target,quota:quota(id),jobs:get('SELECT count(*) n FROM jobs WHERE uid=?',id).n,
          usage:all('SELECT unit,count(*) n,count(cost) known,sum(cost) amount FROM api_usage WHERE uid=? GROUP BY unit',id),
          ledger:all('SELECT delta,kind,ts FROM ledger WHERE uid=? ORDER BY id DESC LIMIT 50',id)};
      }
      case 'invitations':return all('SELECT id,tail,label,capacity,used,amount,pilot,expires,revoked FROM invitations ORDER BY id DESC LIMIT 100');
      case 'code-batches':return all(`SELECT b.id,b.label,b.created,count(*) n,sum(c.used IS NOT NULL) used,sum(c.amount) amount,
        sum(CASE WHEN c.used IS NOT NULL THEN c.amount ELSE 0 END) redeemed FROM code_batches b JOIN codes c ON c.batch=b.id GROUP BY b.id ORDER BY b.id DESC LIMIT 100`);
      case 'audit':return {logs:all('SELECT actor,target,action,detail,ts FROM audit_logs WHERE ? OR actor=? ORDER BY id DESC LIMIT 200',+owner,actor.id),
        logins:all('SELECT uid,ts,device,success FROM login_events WHERE ? OR uid=? ORDER BY id DESC LIMIT 100',+owner,actor.id)};
      case 'ledger':return all(`SELECT uid,kind,delta,ts,ref FROM ledger JOIN users ON users.id=ledger.uid WHERE ? OR role='user' ORDER BY ledger.id DESC LIMIT 200`,+owner);
      default:check(false,'无此管理页面',404);
    }
  }
  function personal(u,key,action,b){
    const id=u.id;
    if(action==='export'){
      verify(u,b.password,key);
      audit(id,'导出个人数据',id);
      return {user:u,quota:quota(id),ledger:all('SELECT kind,delta,ts FROM ledger WHERE uid=? ORDER BY id',id),
        reviews:all("SELECT rid,pos,label,checked,note FROM review_items WHERE uid=? AND revision>0",id),
        reports:all("SELECT rid,title,mode,cost,ts,result FROM jobs WHERE uid=? AND status='done'",id).map(j=>({...j,result:reportView(JSON.parse(j.result))})),
        logins:all('SELECT ts,success,device FROM login_events WHERE uid=?',id)};
    }
    if(action==='deactivate'){
      check(u.role==='user'&&u.status==='active','仅正常普通账号可注销',403);
      verify(u,b.password,key);
      return atomic(()=>{
        stopJobs(id);logoutAll(id);
        run("UPDATE users SET status='closing',delete_at=? WHERE id=?",Date.now()+7*day,id);
        run('DELETE FROM password_resets WHERE uid=?',id);
        audit(id,'申请注销',id);
      });
    }
    if(action==='cancel-deactivation'){
      check(u.status==='closing'&&u.deleteAt>Date.now(),'撤销期限已过',409);
      run("UPDATE users SET status='active',delete_at=NULL WHERE id=?",id);audit(id,'撤销注销',id);return;
    }
    if(action==='profile'){
      check(displayOK(b.display),'显示名称应为 1 至 30 字');
      run('UPDATE users SET display=? WHERE id=?',b.display.trim(),id);audit(id,'更新显示名称',id);return user(id);
    }
    if(action==='disconnect'){
      check(typeof b.sid==='string'&&run('DELETE FROM sessions WHERE uid=? AND sid=? AND hash<>?',id,b.sid,digest(key)).changes,'设备不存在',404);
      audit(id,'退出其他设备',id);return;
    }
    check(false,'无此操作',404);
  }
  function cleanup(){
    const now=Date.now(),p=policy();
    atomic(()=>{
      run('DELETE FROM sessions WHERE expires<=?',now);
      run('DELETE FROM review_drafts WHERE expires<=?',now);
      run('DELETE FROM password_resets WHERE expires<=?',now);
      run('DELETE FROM login_events WHERE ts<?',now-p.loginDays*day);
      run('DELETE FROM audit_logs WHERE ts<?',now-p.auditDays*day);
      const month=new Date(now);month.setDate(1);month.setHours(0,0,0,0);
      run(`DELETE FROM api_costs WHERE actual IS NOT NULL AND ts<? AND NOT EXISTS
        (SELECT 1 FROM jobs j WHERE j.uid=api_costs.uid AND j.rid=api_costs.rid AND j.status IN ('running','grading','partial'))`,
        Math.min(+month,now-p.usageDays*day));
      run('DELETE FROM api_usage WHERE ts<?',now-p.usageDays*day);
      run('DELETE FROM model_tests WHERE ts<?',now-p.usageDays*day);
      run("DELETE FROM job_model_snapshots WHERE EXISTS(SELECT 1 FROM jobs WHERE jobs.uid=job_model_snapshots.uid AND jobs.rid=job_model_snapshots.rid AND status='deleted')");
      run('DELETE FROM pilot_calls WHERE job IN (SELECT id FROM pilot_jobs WHERE started<?)',now-p.usageDays*day);
      for(const {id} of all("SELECT id FROM users WHERE status='closing' AND delete_at<=?",now)){
        for(const table of ['sessions','login_events','pilot_access','review_drafts','password_resets'])run('DELETE FROM '+table+' WHERE uid=?',id);
        run("UPDATE jobs SET result=NULL,title='',status='deleted' WHERE uid=?",id);
        run('UPDATE pilot_jobs SET signature=NULL WHERE uid=?',id);
        run("UPDATE users SET status='deleted',display='已注销',name=?,pass='',last_login=NULL,disabled_reason=NULL WHERE id=?",'deleted-'+token(12),id);
        audit(null,'完成注销',id);
      }
      if(p.reportDays){
        // Keep a revision chain until its newest member expires.
        const cutoff=now-p.reportDays*day;
        run(`UPDATE jobs SET result=NULL,title='',status='deleted' WHERE ts<? AND status IN ('done','failed')
          AND NOT EXISTS(SELECT 1 FROM batches b JOIN batches x ON b.uid=x.uid AND b.root=x.root JOIN jobs j ON j.uid=x.uid AND j.rid=x.rid
            WHERE b.uid=jobs.uid AND b.rid=jobs.rid AND (x.expires IS NOT NULL OR j.ts>=?))`,cutoff,cutoff);
        run("UPDATE pilot_jobs SET signature=NULL WHERE EXISTS(SELECT 1 FROM jobs WHERE uid=pilot_jobs.uid AND rid=pilot_jobs.rid AND status='deleted')");
      }
    });
  }
  return {ready,policy,prices,user,create,initialize,register,login,session,fromCookie,logout,logoutAll,verify,recent,change,reset,
    ownerReset,devices,quota,limits,manage,adminView,personal,cleanup};
}
