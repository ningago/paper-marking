import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {lookup} from 'node:dns';
import {request} from 'node:https';
import {BlockList,isIP} from 'node:net';
import {requireThat as check} from './store.mjs';

export function vault(path){
  const memory=path===':memory:'?randomBytes(32):null;
  const file=join(dirname(path),'secrets','models.key');
  function key(create){
    if(memory)return memory;
    if(create&&!existsSync(file)){
      mkdirSync(dirname(file),{recursive:true,mode:0o700});
      writeFileSync(file,randomBytes(32),{flag:'wx',mode:0o600});
    }
    const result=readFileSync(file);
    if(result.length!==32)throw Error('invalid key');
    return result;
  }
  return {
    seal(pid,url,plain){
      check(typeof plain==='string'&&/^[\x21-\x7e]{1,2048}$/.test(plain),'请填写有效密钥，不含空格和 Bearer 前缀');
      try{
        const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(true),iv);
        cipher.setAAD(Buffer.from(JSON.stringify([pid,url])));
        const body=Buffer.concat([cipher.update(plain,'utf8'),cipher.final()]);
        return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64');
      }catch{check(false,'无法保存密钥，请检查本机密钥文件及权限',503);}
    },
    open(pid,url,secret){
      try{
        const bytes=Buffer.from(secret,'base64');
        const decipher=createDecipheriv('aes-256-gcm',key(false),bytes.subarray(0,12));
        decipher.setAAD(Buffer.from(JSON.stringify([pid,url])));
        decipher.setAuthTag(bytes.subarray(12,28));
        return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString();
      }catch{return null;}
    }
  };
}

const reserved=new BlockList();
for(const subnet of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16','172.16.0.0/12',
  '192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16','198.18.0.0/15','198.51.100.0/24','203.0.113.0/24',
  '224.0.0.0/3','168.63.129.16/32']){
  const [ip,bits]=subnet.split('/');
  reserved.addSubnet(ip,Number(bits),'ipv4');
}
export function webURL(value){
  let u;
  try{u=new URL(value);}catch{}
  check(typeof value==='string'&&value.length<=500&&u?.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&
    /^[a-z0-9.-]+\.[a-z]{2,63}$/i.test(u.hostname)&&!isIP(u.hostname)&&!/\.(localhost|internal|local)$/i.test(u.hostname)&&
    !/[\\\s?#@]/.test(value)&&/^\/[a-z0-9._~:/-]*$/i.test(u.pathname),'请使用公网 HTTPS 域名和路径，不能包含凭据或查询参数');
  return u.href;
}
// Resolve inside the HTTPS connection. Only the checked IPv4 address is passed
// to the socket. Hostname verification and TLS SNI use the original DNS name.
const virtual=new BlockList();
virtual.addSubnet('198.18.0.0',15,'ipv4');
export function selectAddress(addresses,origin,allowedOrigin){
  if(!addresses?.length)throw failure('dns');
  if(addresses.some(ip=>isIP(ip)!==4))throw failure('address');
  if(addresses.every(ip=>virtual.check(ip,'ipv4'))){
    if(!allowedOrigin||origin!==allowedOrigin||new URL(origin).port)throw failure('proxy');
  }else if(addresses.some(ip=>reserved.check(ip,'ipv4')))throw failure('address');
  return addresses[0];
}
export function webRequest(url,options,allowedOrigin=null){
  return new Promise((resolve,reject)=>{
    const target=new URL(webURL(url));
    function resolveHost(host,opts,done){
      lookup(host,{family:4,all:true},(error,answers)=>{
        if(error)return done(failure('dns'));
        let ip;
        try{ip=selectAddress(answers.map(a=>a.address),target.origin,allowedOrigin);}
        catch(e){return done(e);}
        done(null,ip,4);
      });
    }
    const req=request(target,{
      agent:false,rejectUnauthorized:true,family:4,lookup:resolveHost,headers:options.headers,method:options.method,signal:options.signal
    },res=>{
      const chunks=[];let size=0;
      res.on('error',reject);
      res.on('data',chunk=>{
        size+=chunk.length;
        if(size>4*1024*1024)return res.destroy(Error('limit'));
        chunks.push(chunk);
      });
      res.on('end',()=>resolve({ok:res.statusCode>=200&&res.statusCode<300,status:res.statusCode,
        json:async()=>JSON.parse(Buffer.concat(chunks).toString('utf8'))}));
    });
    req.on('error',reject);
    req.end(options.body);
  });
}
export function httpFailure(status){
  return ({401:'auth',403:'auth',402:'balance',404:'missing',408:'timeout',429:'rate'})[status]||
    (status>=500?'server':'protocol');
}
export const failure=kind=>Object.assign(Error('model'),{kind});
export async function responseJSON(response){
  if(!response.ok){
    if(response.status===429||response.status===400){
      let code;
      try{code=(await response.json())?.error?.code;}catch{}
      if(['insufficient_quota','insufficient_balance','balance_not_enough'].includes(code))throw failure('balance');
    }
    throw failure(httpFailure(response.status));
  }
  try{return await response.json();}catch{throw failure('format');}
}
