import {randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,writeFileSync,readdirSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {relay,settings} from '../config.mjs';
import {trainingBudget} from '../training-budget.mjs';
import {buildStudy,hash,lockStudy,readJSON} from '../evaluation/study-data.mjs';
import {plan,promptVersion,decode,pointRepeats} from '../evaluation/experiments.mjs';

// One explicitly approved campaign, billed in platform units at the confirmed 1:1 ratio.
// The gross rates here match past usage statements before group discounts. Never spend a discount in advance.
const limitFen=1000, model='gpt-5.6-sol';
const reserve=job=>Math.ceil(((Buffer.byteLength(JSON.stringify(job.messages))+512)*5+job.maxTokens*30)/10000);
const phase=j=>j.repeat>1?'recheck':j.split==='blind'?'blind':'rubric';
const save=(path,data)=>writeFileSync(path,JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const root=fileURLToPath(new URL('../../output/study-C/live/',import.meta.url));
const samples=buildStudy();
const lock=lockStudy(samples,new URL('../data/study-C.lock.json',import.meta.url));
const jobs=plan(samples,lock);
const campaign={batch:lock.id,model,promptVersion,limitFen,plan:hash(jobs.map(j=>j.key)),currency:'CNY',
  basis:'平台 usage.total.actual_cost 增量，用户确认平台单位与人民币 1:1。按折扣前历史输入5、输出30每百万及字节上限预占。'};
const args=process.argv.slice(2);
assert(args.length===1 && ['--pilot','--continue','--repeat-points'].includes(args[0]),'仅在已核对定价及预算后显式使用 --pilot 或 --continue');
const {MARK_KEY,MARK_URL}=settings({GPT_CONFIG:'../apikey/gptapi.txt',MARK_MODEL:model});
const headers={Authorization:'Bearer '+MARK_KEY,'Content-Type':'application/json','Cache-Control':'no-cache'};
async function usage() {
  const response=await fetch(relay+'/v1/usage',{headers,redirect:'error',signal:AbortSignal.timeout(15000)});
  assert(response.ok,'用量查询失败');
  const j=await response.json(), t=j.usage?.total;
  assert(j.isValid&&j.unit==='USD'&&Number.isSafeInteger(t?.requests)&&Number.isFinite(t.actual_cost)&&Number.isFinite(j.balance),'账单字段缺失');
  return {requests:t.requests,amount:t.actual_cost,balance:j.balance,input:t.input_tokens+t.cache_read_tokens+t.cache_creation_tokens,output:t.output_tokens};
}
async function call(job) {
  const start=Date.now();
  const row={key:job.key,split:job.split,arm:job.arm,repeat:job.repeat,ids:job.ids};
  try {
    const body={model,messages:job.messages,max_tokens:job.maxTokens,reasoning_effort:'low'};
    const response=await fetch(MARK_URL,{method:'POST',headers,body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(120000)});
    row.http=response.status;
    assert(response.ok);
    const j=await response.json();
    assert(j.model===model && j.choices[0].finish_reason==='stop');
    row.input=j.usage.prompt_tokens;row.output=j.usage.completion_tokens;
    assert(Number.isSafeInteger(row.input)&&Number.isSafeInteger(row.output));
    const text=j.choices[0].message.content.replace(/^\s*```(?:json)?\s*|\s*```\s*$/gi,'');
    assert(!text.includes(MARK_KEY));
    row.raw=JSON.parse(text);
    assert(Array.isArray(row.raw));
  }catch {row.error='REQUEST_OR_FORMAT';}
  return {...row,ms:Date.now()-start};
}
// The billing endpoint splits cached tokens from input, chat completions count them together.
function matchesUsage(before,after,rows) {
  return after.input-before.input===rows.reduce((n,r)=>n+r.input,0) &&
    after.output-before.output===rows.reduce((n,r)=>n+r.output,0);
}
async function run(ledger) {
  mkdirSync(root,{recursive:true});
  const meta=join(root,'campaign.json');
  if(args[0]==='--pilot')save(meta,campaign);
  assert.deepEqual(readJSON(meta),campaign,'批次或提示变更');
  const done=new Set();let used=0;
  for(const f of readdirSync(root).filter(f=>f.endsWith('.hold.json'))) {
    const base=join(root,f.slice(0,-10));
    if(!existsSync(base+'.bill.json')) {
      const hold=readJSON(base+'.hold.json');
      const rows=readJSON(base+'.rows.json');
      const now=await usage();
      const amount=+(now.amount-hold.before.amount).toFixed(10);
      const match=matchesUsage(hold.before,now,rows);
      assert.deepEqual(rows.map(r=>r.key),hold.keys);
      assert(now.requests===hold.before.requests+rows.length && match && amount>0,'历史账单未能对应，保留预占');
      const fen=Math.ceil(amount*100);
      assert(fen<=hold.worstFen);
      ledger.settle(hold.rid,fen);
      save(base+'.bill.json',{rid:hold.rid,keys:hold.keys,amount,fen});
    }
    const bill=readJSON(base+'.bill.json');
    const hold=readJSON(base+'.hold.json');
    assert.deepEqual(hold.keys,bill.keys);assert.equal(bill.rid,hold.rid);
    assert(bill.amount>0 && bill.fen===Math.ceil(bill.amount*100) && bill.fen<=hold.worstFen,'账单校验失败');
    used+=bill.fen;
    for(const key of bill.keys)done.add(key);
  }
  if(args[0]==='--repeat-points') {
    assert(jobs.every(j=>done.has(j.key)),'请先完成主实验');
    const extra=pointRepeats(jobs);
    const path=join(root,'supplement.json');
    const record={batch:lock.id,plan:hash(extra.map(j=>j.key))};
    if(!existsSync(path))save(path,record);
    assert.deepEqual(readJSON(path),record);
    jobs.push(...extra);
  }
  const order=j=>['dev','calibration','blind'].indexOf(j.split)*100+j.repeat*10+['direct','points','key','hint'].indexOf(j.arm);
  let pending=jobs.filter(j=>!done.has(j.key)).sort((a,b)=>order(a)-order(b));
  while(pending.length) {
    const stage=phase(pending[0]);
    const group=[];
    for(const j of pending.slice(0,args[0]==='--pilot'?1:5)) {
      if(phase(j)!==stage || j.split!==pending[0].split || j.arm!==pending[0].arm || j.repeat!==pending[0].repeat)break;
      group.push(j);
    }
    const worstFen=group.reduce((n,j)=>n+reserve(j),0);
    assert(used+worstFen<=limitFen,'本次实验额度不足');
    const before=await usage();assert(before.balance>=worstFen/100,'余额不足');
    const rid='study-C-'+randomUUID(), base=join(root,rid),keys=group.map(j=>j.key);
    save(base+'.hold.json',{rid,stage,worstFen,keys,utc:new Date().toISOString(),before:{requests:before.requests,amount:before.amount,input:before.input,output:before.output}});
    ledger.reserve({subject:'math',rid,stage,worstFen});
    const rows=await Promise.all(group.map(call));
    save(base+'.rows.json',rows);
    let amount;
    for(const delay of [600,1400,3000,5000,10000,15000]) {
      await sleep(delay);
      const after=await usage();
      const diff=after.requests-before.requests;
      assert(diff<=group.length,'账单混入其他调用');
      const cost=after.amount-before.amount;
      const match=matchesUsage(before,after,rows);
      if(diff===group.length && cost>0 && (match || Math.abs(before.balance-after.balance-cost)<1e-6)) {amount=+cost.toFixed(10);break;}
    }
    assert(amount,'无法核销，保留预占');
    const fen=Math.ceil(amount*100);
    ledger.settle(rid,fen);
    save(base+'.bill.json',{rid,keys,amount,fen});used+=fen;
    assert(fen<=worstFen,'实际费用超过预占，停止');
    pending=pending.slice(group.length);
    const valid=rows.map((r,i)=>Object.values(decode(group[i],r.raw,samples)).filter(x=>!x.error).length);
    console.log(jobs.length-pending.length,'/',jobs.length,group[0].split,group[0].arm,'valid',valid,'charged',amount,'reserved+settled fen',used);
    if(rows.some(r=>r.error)||!valid.some(Boolean)) throw Error('模型调用或响应格式异常，停止后续批次');
    if(args[0]==='--pilot')break;
  }
}
const db=trainingBudget(fileURLToPath(new URL('../data/training.sqlite',import.meta.url)));
mkdirSync(root,{recursive:true});
const mutex=join(root,'running.lock');
save(mutex,{pid:process.pid});
try {await run(db);} finally {db.close();unlinkSync(mutex);}
