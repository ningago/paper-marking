import {dirname,join} from 'node:path';
import {accessSync,constants,existsSync,readdirSync,statSync,statfsSync,unlinkSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {requireThat as check} from './store.mjs';
import {defaults} from './schema.mjs';

export const standard={site:'知卷',notice:'',maxPages:8,fileMB:20,pixels:2200,quick:true,detail:true,points:true,batch:true,
  maintenance:false,backupDays:0,keep:7};
const day=86400000;
const pattern=/^paper-[a-z0-9-]+-\d+-[a-f0-9]{8}\.sqlite$/;
function validate(input){
  const out={};
  for(const key of Object.keys(standard)){
    const val=input[key];
    check(typeof val===typeof standard[key],'缺少设置项或类型无效');
    out[key]=val;
  }
  check(out.site.trim()&&out.site.length<=18&&out.notice.length<=240,'站点名称或公告过长');
  for(const [k,min,max] of [['maxPages',1,8],['fileMB',1,20],['pixels',1000,2200],['backupDays',0,30],['keep',1,30]])
    check(Number.isInteger(out[k])&&out[k]>=min&&out[k]<=max,'文件限制或备份策略无效');
  return out;
}
export function deployment(db,path,models,kb){
  const {all,get,run,atomic,stopJobs,snapshot}=db.storage;
  const dir=path===':memory:'?null:dirname(path),folder=dir&&join(dir,'backups');
  const started=Date.now();
  const settings=()=>{const {config,revision}=get('SELECT config,revision FROM deployment');return {...standard,...JSON.parse(config),revision};};
  const client=()=>{const {keep,backupDays,revision,...visible}=settings();return visible;};
  function files(){
    if(!folder||!existsSync(folder))return [];
    return readdirSync(folder,{withFileTypes:true}).filter(x=>x.isFile()&&pattern.test(x.name)).map(x=>{
      const s=statSync(join(folder,x.name));return {name:x.name,ts:s.mtimeMs,size:s.size};
    }).sort((a,b)=>b.ts-a.ts);
  }
  function backup(actor,desktop=false){
    check(folder&&db.ready(),'当前实例无法备份');
    const auto=actor===null&&!desktop;
    snapshot(auto?'auto':'manual');
    db.audit(actor,desktop?'本机面板备份完成':auto?'自动备份完成':'在线备份完成');
    if(auto)for(const f of files().filter(f=>f.name.startsWith('paper-auto-')).slice(settings().keep))unlinkSync(join(folder,f.name));
  }
  let lastAttempt=0;
  function tick(now=Date.now()){
    if(!folder||!db.ready()||now-lastAttempt<3600000)return;
    const {backupDays}=settings();
    if(!backupDays)return;
    lastAttempt=now;
    try{
      const last=files().find(f=>f.name.startsWith('paper-auto-'));
      if(!last||now-last.ts>=backupDays*day)backup(null);
    }catch{db.audit(null,'自动备份异常',null,'检查磁盘空间和目录权限');}
  }
  function status(actor,query){
    const days=Number(query.get('days')||7);
    check([7,30,90].includes(days),'日期范围无效');
    const since=Date.now()-days*day;
    const trend=all(`SELECT date(ts/1000,'unixepoch','localtime') date,count(*) n,sum(status='success') ok,
      round(avg(duration_ms)) ms,sum(tokens) tokens FROM api_usage WHERE ts>=? GROUP BY date ORDER BY date DESC`,since);
    const jobs=all("SELECT uid,rid,ts,mode,status,cost FROM jobs WHERE status IN ('running','partial','grading') ORDER BY ts DESC LIMIT 100");
    const logs=all('SELECT actor,action,ts,target FROM audit_logs WHERE ts>=? ORDER BY id DESC LIMIT 100',since);
    const usage=get("SELECT count(*) users FROM users WHERE status!='deleted'");
    const catalog=models.admin(actor,'GET','models',query);
    const policy=get('SELECT config,locked FROM cost_policy');
    const budget=JSON.parse(policy.config);
    const month=new Date();month.setDate(1);month.setHours(0,0,0,0);
    const unsettled=get('SELECT count(*) n FROM api_costs WHERE ts>=? AND actual IS NULL AND held IS NULL',+month).n;
    const assigned=[...new Set([catalog.routes.main,...Object.values(catalog.routes.overrides)].filter(Boolean))];
    const uncovered=assigned.filter(id=>{
      const model=catalog.models.find(m=>m.id===id);
      const p=model&&get('SELECT config FROM model_prices WHERE version=? ORDER BY id DESC LIMIT 1',model.version);
      return !p||JSON.parse(p.config).cap==null;
    }).length;
    const count=get("SELECT count(*) n FROM jobs WHERE status='done'").n;
    let backups=[],free=null,writable=true;
    if(dir)try{
      accessSync(dir,constants.W_OK);
      const fs=statfsSync(dir);free=fs.bavail*fs.bsize;
      backups=files();
    }catch{writable=false;}
    const health={node:process.versions.node,version:'1.3.8',uptime:Date.now()-started,free,writable,
      disk:dir?get('PRAGMA page_count').page_count*get('PRAGMA page_size').page_size:null,
      missingKeys:catalog.providers.filter(p=>p.enabled&&!p.ready).length,models:catalog.models.filter(m=>m.active).length,
      online:models.online(),assigned:assigned.length,protected:!!budget.enabled,locked:policy.locked,uncovered,unsettled,
      papers:kb.catalog.length,libraryError:kb.view(false).issue,users:usage.users,reports:count};
    const history=all('SELECT id,actor,ts,kind,config FROM setting_revisions ORDER BY id DESC LIMIT 40').map(x=>({...x,config:JSON.parse(x.config)}));
    return {health,trend,days,backups:backups.slice(0,60),jobs,logs,settings:settings(),policy:db.policy(),defaults:standard,history};
  }
  function change(actor,b){
    if(b.op==='backup'){backup(actor.id);return {ok:true};}
    if(b.op==='verify'){
      check(files().some(f=>f.name===b.name),'请选择已有备份');
      const copy=new DatabaseSync(join(folder,b.name),{readOnly:true});
      try{
        check(copy.prepare('PRAGMA integrity_check').get().integrity_check==='ok'&&!copy.prepare('PRAGMA foreign_key_check').get(),'完整性检查未通过',409);
      }finally{copy.close();}
      db.audit(actor.id,'验证备份完整性',null,b.name);
      return {ok:true};
    }
    if(b.op==='cancel')return atomic(()=>{
      check(Number.isSafeInteger(b.uid)&&typeof b.rid==='string'&&['running','partial','grading'].includes(db.job(b.uid,b.rid)?.status),'任务已结束',409);
      stopJobs(b.uid,b.rid);
      db.audit(actor.id,'管理员结束任务',b.uid,b.rid);
      return {ok:true};
    });
    const prev=settings();
    check(b.revision===prev.revision,'设置已更新，请刷新后操作',409);
    const old=b.op==='restore'&&Number.isInteger(b.id)&&get('SELECT kind,config FROM setting_revisions WHERE id=?',b.id);
    check(old||b.op==='settings'||b.op==='reset','无效操作');
    if(old?.kind==='policy'){
      check(b.confirm===true,'请确认恢复注册与额度政策');
      return db.manage(actor,{op:'settings',policy:{...defaults(),...JSON.parse(old.config)},previous:b.previous});
    }
    const next=validate(old?JSON.parse(old.config):b.op==='reset'?standard:b.config);
    return atomic(()=>{
      run("INSERT INTO setting_revisions(ts,actor,kind,config) VALUES(?,?,'site',?)",Date.now(),actor.id,JSON.stringify(prev));
      run('UPDATE deployment SET revision=revision+1,config=?',JSON.stringify(next));
      db.audit(actor.id,'更新部署设置',null,next.maintenance?'维护中':'正常开放');
      return {ok:true};
    });
  }
  function allow(mode,engine,pages){
    const s=settings();
    check(!s.maintenance,'正在维护，暂不接受新批阅',503);
    check((mode==='local'||s[mode]===true)&&(!['batch','points'].includes(engine)||s[engine]),'当前批阅方式已关闭',403);
    check(!Array.isArray(pages)||pages.length<=s.maxPages,'超过部署者设置的页数限制');
  }
  return {desktopBackup:()=>backup(null,true),client,status,change,allow,tick};
}
