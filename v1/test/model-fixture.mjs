import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {application} from '../server.mjs';
import {digest} from '../store.mjs';

const pass=randomUUID(),secret=randomUUID(),base='v1/admin/';
const details={name:'测试服务商',url:'https://api.example.test/v1/chat/completions',list:'https://api.example.test/v1/models',key:secret};
const info={name:'数学模型',model:'vision-a',images:true,multi:true};
const data='data:image/jpeg;base64,/9j/AA==';
const classic=()=>({rid:randomUUID(),engine:'classic',subject:'math',mode:'quick',cost:1,title:'模拟试卷',pages:[{type:'answer',data}]});
const plan=()=>({action:'start',subject:'math',rid:randomUUID(),mode:'quick',cost:1,title:'模拟题',manual:10,edits:0,
  pages:[{id:'p',type:'mixed',rotation:0,fingerprint:digest(data),regions:['question','answer'].map((role,i)=>({
    id:role,role,box:[0,.4*i,1,.4],labels:['9'],source:i?'ACD':'模拟题干'}))}],options:[{label:'9',max:6,kind:'multi',state:'confirm'}]});
const result={items:[{id:'1',page:1,max:4,score:4,evidence:'(x-2)(x-3)=0',reason:'正确'}],tips:[]};
const reply=(obj,usage)=>Response.json({choices:[{message:{content:JSON.stringify(obj)}}],usage});
const makeDir=t=>{
  const dir=mkdtempSync(join(tmpdir(),'pm-models-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;
};
async function setup(t,respond=()=>reply(result)){
  const calls=[];
  const server=application({env:{ADMIN_PASSWORD:pass},knowledge:{catalog:[],select:()=>null},transport:async(url,options)=>{
    const body=options.body&&JSON.parse(options.body);
    calls.push({url,body,key:options.headers.Authorization});return respond(body,calls.length);
  }});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>server.close(r)));
  const origin='http://127.0.0.1:'+server.address().port;
  function client(){
    let cookie='';
    return async(url,b,status=200,method=b?'POST':'GET')=>{
      const r=await fetch(origin+'/api/'+url,{method,body:b&&JSON.stringify(b),headers:{cookie,origin,'content-type':'application/json'}});
      cookie=r.headers.get('set-cookie')?.split(';')[0]??cookie;
      const out=await r.json();assert.equal(r.status,status,JSON.stringify(out));return out;
    };
  }
  const api=client(),admin=(url,...args)=>api(base+url,...args);
  await api('login',{name:'admin',password:pass});
  await admin('manage',{op:'adjust',ids:[1],ref:randomUUID(),delta:30,reason:'测试'});
  const {id:pid}=await admin('providers',details);
  const {id}=await admin('models',{...info,pid});
  const route=b=>admin('model-routes',{main:id,...b},200,'PUT');
  await route({});
  const offer=async()=> (await api('model-offers?pages=1'))['classic-quick'];
  return {api,admin,pid,id,client,calls,offer,route};
}
export {pass,secret,base,details,info,data,classic,plan,result,reply,makeDir,setup};
