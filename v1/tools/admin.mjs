import {DatabaseSync} from 'node:sqlite';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {existsSync,renameSync,readdirSync,rmSync,chmodSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {snapshot} from '../schema.mjs';
import {store} from '../store.mjs';

function openOffline(path){
  if(!existsSync(path))throw Error('未找到原数据库，请先完成初始化');
  const db=new DatabaseSync(path);
  try{
    db.exec('PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT');
    if(db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy)throw Error('请先停止服务');
    return db;
  }catch{db.close();throw Error('数据库不可独占，请先停止知卷及其他数据库工具');}
}
function log(db,action){
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='audit_logs'").get())
    db.prepare('INSERT INTO audit_logs(action,ts) VALUES(?,?)').run(action,Date.now());
}
export function backupOffline(path){
  const db=openOffline(path);
  try{const file=snapshot(db,path);log(db,'本地备份');return file;}finally{db.close();}
}
export function restoreOffline(path,file){
  if(!existsSync(file)||resolve(path)===resolve(file))throw Error('备份文件不可用');
  const staged=path+'.restore-'+randomUUID();
  try{return restoreCopy(path,file,staged);}
  finally{
    for(const ext of ['','-wal','-shm','-journal'])rmSync(staged+ext,{force:true});
  }
}
function restoreCopy(path,file,staged){
  const source=new DatabaseSync(file,{readOnly:true});
  try{
    if(source.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||source.prepare('PRAGMA foreign_key_check').get()||
      !source.prepare("SELECT id FROM users WHERE role IN ('admin','owner')").get())throw Error('备份校验失败');
    source.prepare('VACUUM INTO ?').run(staged);
  }finally{source.close();}
  // Check and migrate the staged copy before touching the current database.
  chmodSync(staged,0o600);
  const test=store(staged,null,process.env,true);
  try{if(!test.ready())throw Error('备份尚未初始化');}finally{test.close();}
  const clean=openOffline(staged);
  try{
    clean.exec('DELETE FROM sessions; DELETE FROM password_resets; UPDATE model_credentials SET confirmed=0;');
    // A code in a snapshot may already have been redeemed or revoked after backup.
    clean.prepare('UPDATE codes SET revoked=? WHERE used IS NULL AND revoked IS NULL').run(Date.now());
    clean.prepare('UPDATE invitations SET revoked=? WHERE revoked IS NULL').run(Date.now());
    clean.exec("UPDATE cost_policy SET locked='restore' WHERE json_extract(config,'$.enabled')=1");
    log(clean,'本地恢复备份');
    clean.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }finally{clean.close();}
  let previous;
  if(existsSync(path)){
    const db=openOffline(path);
    try{previous=snapshot(db,path,'before-restore');}finally{db.close();}
  }
  if(['-shm','-wal','-journal'].some(ext=>existsSync(path+ext)))throw Error('检测到未关闭的数据库文件，请先安全停机');
  renameSync(staged,path);return previous;
}
export function resetOffline(path,name,password){
  openOffline(path).close();
  const accounts=store(path,null,process.env,true);
  try{accounts.ownerReset(name,password);}finally{accounts.close();}
}
async function main(){
  const path=fileURLToPath(new URL('../data/paper.sqlite',import.meta.url));
  const op=process.argv[2];
  if(op==='backup'){console.log('数据库备份完成',backupOffline(path));return;}
  if(!process.stdin.isTTY||!process.stdout.isTTY)throw Error('请在本机交互式终端执行');
  let muted=false;
  const output=new Writable({write(chunk,enc,done){if(!muted)process.stdout.write(chunk);done();}});
  const rl=createInterface({input:process.stdin,output,terminal:true,historySize:0});
  const hidden=async prompt=>{
    process.stdout.write(prompt);muted=true;
    try{return await rl.question('');}finally{muted=false;process.stdout.write('\n');}
  };
  try{
    if(op==='restore'){
      const dir=resolve(dirname(path),'backups'),files=readdirSync(dir).filter(f=>f.endsWith('.sqlite'));
      files.forEach((f,i)=>console.log(i+1,f));
      const file=files[Number(await rl.question('输入备份序号（回车取消） '))-1];
      if(!file||await rl.question('将覆盖数据库，所有会话、恢复凭证、邀请码和未用兑换码均会失效，网页密钥需重新确认。输入 RESTORE 确认 ')!=='RESTORE')return;
      const previous=restoreOffline(path,resolve(dir,file));console.log('恢复完成。原库备份',previous??'无原库');return;
    }
    if(op!=='reset')throw Error('请选择 reset、backup 或 restore');
    const db=openOffline(path);
    let owner;
    try{
      const rows=db.prepare("SELECT name,role FROM users WHERE role IN ('owner','admin')").all();
      owner=rows.find(x=>x.role==='owner')??(rows.length===1?rows[0]:rows.find(x=>x.name===process.env.MIGRATE_OWNER));
    }finally{db.close();}
    if(!owner)throw Error('没有找到唯一的超级管理员，请检查迁移配置或恢复备份');
    console.log('正在为超级管理员 '+owner.name+' 重设密码。输入时不回显。');
    const password=await hidden('新密码（12～128 位） ');
    if(!password||password!==await hidden('再次输入新密码 '))throw Error('两次密码不一致或为空，未重置');
    resetOffline(path,owner.name,password);
    console.log('密码已更新。该账号的所有旧会话已失效。');
  }finally{rl.close();}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main().catch(e=>{console.error(e.message);process.exitCode=1;});
}
