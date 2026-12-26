import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';

const script=fileURLToPath(new URL('../desktop.mjs',import.meta.url));
function runner(t){
  const cwd=mkdtempSync(join(tmpdir(),'知卷 测试-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  function start(first={action:'start'},port='0'){
    const env={...process.env,PORT:port};
    for(const k of ['HOST','PM_CONTAINER','PUBLIC_ORIGIN','ADMIN_PASSWORD','GPT_CONFIG','MARK_KEY','MARK_MODEL','MARK_URL','NODE_OPTIONS'])delete env[k];
    const child=spawn(process.execPath,[script],{cwd,env,windowsHide:true});
    const closed=once(child,'close');
    t.after(async()=>{child.stdin.end();await closed;});
    const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
    async function next(event){
      const {value,done}=await lines.next();
      assert(!done,'unexpected exit while waiting for '+event);
      const result=JSON.parse(value);
      assert.equal(result.event,event,result.reason);
      return result;
    }
    const send=cmd=>child.stdin.write(JSON.stringify(cmd)+'\n');
    send(first);
    return {send,next,end:()=>child.stdin.end(),closed:async(code=0)=>assert.equal((await closed)[0],code)};
  }
  return {start,cwd};
}
const post=async(port,op,data)=>{
  const origin='http://127.0.0.1:'+port;
  const r=await fetch(origin+'/api/'+op,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(data)});
  assert.equal(r.status,200);return r.json();
};

test('控制台首次设置、锁、在线备份、断开停服、重设密码和恢复快照',{timeout:20000},async t=>{
  const {start,cwd}=runner(t);
  const a=start(),{port}=await a.next('listening'),first=await a.next('status');
  assert.match(first.setup,/^[A-F0-9]{24}$/);
  const user={name:'admin',password:randomUUID()};
  assert.equal((await post(port,'setup',{...user,mode:'personal',code:first.setup})).role,'owner');
  a.send({action:'status'});assert.equal((await a.next('status')).setup,null);
  const dup=start();
  assert.equal((await dup.next('error')).reason,'locked');await dup.closed(1);
  a.send({action:'backup'});await a.next('success');
  const file=readdirSync(join(cwd,'data','backups'))[0];
  assert(file.endsWith('.sqlite'));
  const restore={action:'restore',file,confirm:'RESTORE'};
  const busy=start(restore);assert.equal((await busy.next('error')).reason,'locked');await busy.closed(1);
  a.end();await a.next('stopped');await a.closed();
  const bad=start({...restore,confirm:'NO'});
  assert.equal((await bad.next('error')).reason,'invalid');await bad.closed(1);
  const password='验证-'+randomUUID();
  const reset=start({action:'reset',owner:user.name,password});
  await reset.next('success');await reset.closed();
  const b=start(),address=await b.next('listening');
  assert((await b.next('status')).ready);
  assert.equal((await post(address.port,'login',{name:user.name,password})).role,'owner');
  b.send({action:'stop'});await b.next('stopped');await b.closed();
  const backup=start({action:'backup'});await backup.next('success');await backup.closed();
  const recover=start(restore);await recover.next('success');await recover.closed();
  const c=start(),restored=await c.next('listening');
  assert((await c.next('status')).ready);
  assert.equal((await post(restored.port,'login',user)).role,'owner');
  c.end();await c.closed();
});
test('控制台遇到占用的指定端口会停止，默认端口占用时自动换端口',{timeout:10000},async t=>{
  const {start}=runner(t);
  const occupied=createServer();
  try{occupied.listen(3210,'127.0.0.1');await once(occupied,'listening');}
  catch(e){if(e.code!=='EADDRINUSE')throw e;}
  t.after(()=>occupied.close());
  const first=start(undefined,'3210');
  assert.equal((await first.next('error')).reason,'port');await first.closed(1);
  const next=start(undefined,'');
  const {port,fallback}=await next.next('listening');
  assert(fallback&&port!==3210);await next.next('status');
  next.end();await next.closed();
});
