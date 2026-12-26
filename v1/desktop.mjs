// Private parent/child protocol for the portable Windows dashboard.
// One process holds the same directory lock as server.mjs until shutdown.
import {DatabaseSync} from 'node:sqlite';
import {createInterface} from 'node:readline';
import {existsSync,lstatSync,mkdirSync,statfsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {application} from './server.mjs';
import {backupOffline,restoreOffline,resetOffline} from './tools/admin.mjs';

const dir=resolve('data'),path=join(dir,'paper.sqlite');
const output=(event,fields={})=>process.stdout.write(JSON.stringify({event,...fields})+'\n');
const fail=reason=>{throw Object.assign(Error(reason),{reason});};
function reason(e){
  if(e.reason)return e.reason;
  if(['EPERM','EACCES','EROFS'].includes(e.code))return 'permissions';
  if(e.code==='ENOSPC')return 'space';
  if(e.code==='EADDRINUSE')return 'port';
  if(e.code==='ERR_SQLITE_ERROR'||/数据库|用户库|迁移|备份/.test(e.message))return 'database';
  return 'configuration';
}
function acquire(){
  mkdirSync(dir,{recursive:true});
  const db=new DatabaseSync(join(dir,'instance.sqlite'));
  try{db.exec('BEGIN EXCLUSIVE');return db;}
  catch(e){db.close();if([5,6].includes(e.errcode))fail('locked');throw e;}
}
function listen(server,port){
  return new Promise((resolve,reject)=>{
    const error=e=>{server.off('listening',ready);reject(e);};
    const ready=()=>{server.off('error',error);resolve();};
    server.once('error',error).once('listening',ready).listen(port,'127.0.0.1');
  });
}
function offline(cmd){
  if(cmd.action==='backup')return backupOffline(path);
  if(cmd.action==='restore'&&cmd.confirm==='RESTORE'&&typeof cmd.file==='string'&&
    /^paper-[a-z0-9-]+-\d+-[a-f0-9]{8}\.sqlite$/.test(cmd.file)){
    const folder=join(dir,'backups'),file=join(folder,cmd.file);
    if(lstatSync(folder).isSymbolicLink()||!lstatSync(file).isFile())fail('snapshot');
    return restoreOffline(path,file);
  }
  if(cmd.action==='reset'&&typeof cmd.owner==='string'&&typeof cmd.password==='string'){
    try{return resetOffline(path,cmd.owner,cmd.password);}
    catch(e){if(e.status===400)fail('password');throw e;}
  }
  fail('invalid');
}
async function run(){
  if(existsSync('.env'))process.loadEnvFile('.env');
  if(process.env.GPT_CONFIG)process.env.GPT_CONFIG=resolve(process.env.GPT_CONFIG);
  const lock=acquire();
  const lines=createInterface({input:process.stdin,crlfDelay:Infinity});
  let server,control,timer,last;
  function status(){
    const state=control.status();
    const key=JSON.stringify(state);
    if(last!==key){last=key;output('status',state);}
  }
  try{
    for await(const line of lines){
      if(line.length>4096)fail('invalid');
      const cmd=JSON.parse(line.replace(/^\uFEFF/,''));
      if(!server){
        if(cmd.action!=='start'){
          offline(cmd);
          output('success',{action:cmd.action});
          return;
        }
        const port=Number(process.env.PORT||3210);
        if(process.env.PUBLIC_ORIGIN||process.env.HOST&&process.env.HOST!=='127.0.0.1'||
           !Number.isInteger(port)||port<0||port>65535)fail('configuration');
        const disk=statfsSync(dir);
        server=application({path,onDesktop:c=>control=c});
        let fallback=false;
        try{await listen(server,port);}
        catch(e){
          if(e.code!=='EADDRINUSE'||process.env.PORT)throw e;
          fallback=true;
          await listen(server,0);
        }
        output('listening',{port:server.address().port,fallback,lowSpace:disk.bavail*disk.bsize<512*1024**2});
        status();
        timer=setInterval(status,2000);
      }else if(cmd.action==='stop')break;
      else if(cmd.action==='backup'){
        try{control.backup();output('success',{action:'backup'});}
        catch{output('warning',{reason:'backup'});}
      }else if(cmd.action==='status')status();
      else output('warning',{reason:'invalid'});
    }
  }finally{
    clearInterval(timer);
    lines.close();
    if(server)await new Promise(end=>server.close(end));
    lock.close();
    process.stdin.destroy();
  }
  output('stopped');
}
run().catch(e=>{output('error',{reason:reason(e)});process.exitCode=1;});
