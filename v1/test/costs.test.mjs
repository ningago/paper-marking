import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {catalog} from '../model-catalog.mjs';
import {store} from '../store.mjs';
import {backupOffline,restoreOffline} from '../tools/admin.mjs';
import {calculate,converted,micros,priceCard,policyFields} from '../pricing.mjs';
import {costs,calendar} from '../costs.mjs';
import {pass,base,details,info,classic,plan,result,reply,makeDir,setup} from './model-fixture.mjs';

const price={op:'price',version:1,currency:'CNY',fx:1,input:2,output:8,cached:1,image:5,images:'tokens',
  imageTokens:500,quality:90,cap:'0.1',verified:true};
const guard={op:'policy',revision:0,enabled:true,auto:false,failover:false,request:'0.10',job:'0.5',day:1,month:2,warn:80,minQuality:80};
const mark=async(h,status)=>h.api('mark',{...classic(),consent:(await h.offer()).consent},status);
const configure=async(h,b={})=>{await h.admin('costs',price);await h.admin('costs',{...guard,...b});};
const spare=async h=>{
  const {id:pid}=await h.admin('providers',{...details,name:'第二家',url:'https://spare.test/chat',list:''});
  const {id}=await h.admin('models',{...info,pid,model:'fallback'});
  await h.route({backup:{quick:id}});
  await h.admin('costs',{...price,version:2,output:1});
};

test('1.3.2 整数精度、混合缓存与图片计价、汇率、未知单位和上界校验',()=>{
  assert.equal(micros('0.000001'),1);
  for(const x of ['1.2345678','1e3',-1,'',null,{},Infinity])assert.throws(()=>micros(x));
  const p=priceCard({...price,currency:'USD',fx:7.2});
  const tokens={prompt:1000,output:200,cached:100,imageTokens:500,images:1};
  assert.equal(calculate(p,tokens),36000);
  assert.equal(calculate({...p,images:'page',image:1000},tokens),25200);
  assert.equal(calculate(p,{...tokens,cached:800}),null);
  assert.equal(converted(0.00000001,p,'USD'),1);
  assert.equal(converted(0.25,p,'USD'),1800000);
  assert.equal(converted(0.25,p,'CNY'),250000);
  assert.equal(converted(0,p,null),null);
  assert.equal(converted(0.25,{...p,assume:true},null),1800000);
  assert.equal(converted(0.25,{...p,assume:true},'GBP'),null);
  for(const b of [{verified:false},{fx:7},{cap:0},{quality:101}])assert.throws(()=>priceCard({...price,...b}));
  assert.throws(()=>policyFields({...guard,month:''}));
  assert.throws(()=>policyFields({...guard,enabled:false,auto:true}));
});
test('1.3.2 学生不能查账，普通管理员只看汇总，修改策略防止覆盖新版',async t=>{
  const {api,admin,client}=await setup(t);
  const u=client(),login={name:'student',password:pass};
  const {id}=await u('signup',login);
  await u(base+'costs',undefined,403);
  await admin('manage',{op:'role',id,role:'admin'});await u('login',login);
  await admin('costs',price);await admin('costs',guard);await admin('costs',guard,409);
  const r=await u(base+'costs');
  assert.deepEqual([r.prices,r.list,r.history],[[],[],[]]);
  await u(base+'costs',price,403);await u(base+'costs?uid=1',undefined,403);
  await u(base+'costs?group=user',undefined,400);
  await u(base+'model-estimate?level=T1&version=1',undefined,403);
  await api(base+'costs?group=bad',undefined,400);
});
test('1.3.2 预估不出网，后台测试与批阅共用预算，未配置、过期与超限请求不发出',async t=>{
  const h=await setup(t,()=>reply({ok:true},{cost:0.08,currency:'CNY'}));
  const {admin,api,offer,calls}=h;
  await admin('costs',{...guard,day:0.1});
  const old=await offer();
  await mark(h,429);assert.equal(calls.length,0);
  await admin('costs',price);
  await api('mark',{...classic(),consent:old.consent},409);
  const preview=await admin('model-estimate?level=T4&size=5&version=1');
  assert.equal(preview.held,500000);assert(preview.amount>0);
  assert.equal(preview.output,9000);assert.equal(preview.images,0);
  const vision=await admin('model-estimate?level=T2&version=1');assert.equal(vision.images,2);
  assert((await offer()).estimate.tokens>500);assert.equal(calls.length,0);
  const run=level=>admin('models/1/test',{version:1,level,confirm:true,size:5});
  assert((await run('T1')).pass);
  assert.equal((await run('T4')).error,'budget_day');
  await mark(h,429);
  const r=await admin('costs?purpose=test');
  assert.equal(r.summary.actual,80000);assert.equal(r.summary.n,1);
  assert(r.alerts.some(x=>x.includes('预警')));assert.equal((await api('me')).user.balance,30);
  assert.equal(calls.length,1);
});
test('1.3.2 在途请求占用额度，改价不改变已发请求的汇率，回执只结算一次',async t=>{
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  const h=await setup(t,async()=>{entered.resolve();await release.promise;return reply(result,{cost:0.01,currency:'USD'});});
  const {admin,calls}=h;
  await admin('costs',{...price,currency:'USD',fx:7});
  await admin('costs',{...guard,month:0.17});
  const first=mark(h);await entered.promise;
  try{
    const r=await admin('costs');assert.equal(r.day.outstanding,100000);assert.equal(r.day.running,1);
    await admin('costs',{...price,currency:'USD',fx:8});
    await admin('costs',{op:'settle',requestId:r.list[0].request_id,note:'未完成',amount:0},409);
    assert.match((await mark(h,429)).error,/本月/);
  }finally{release.resolve();await first;}
  await mark(h);
  const r=await admin('costs?group=job');
  assert.equal(calls.length,2);assert.equal(r.summary.actual,150000);assert.equal(r.summary.outstanding,0);
  assert.equal(r.rows.length,2);assert(r.rows.every(x=>x.uid===1&&x.rid&&x.label==='grading'));
  assert.equal(r.history.length,2);
});
test('1.3.2 无单价与无账单须核对，缓存、图片与等值推算不释放预留，人工核账幂等',async t=>{
  const h=await setup(t,(_,n)=>reply(result,n===1?{}:{prompt_tokens:1000,completion_tokens:200,prompt_tokens_details:{cached_tokens:100,image_tokens:500}}));
  const {admin}=h;
  await mark(h);await configure(h);
  assert.match((await mark(h,429)).error,/未核账/);
  const settle=(id,status)=>admin('costs',{op:'settle',amount:0,note:'免费账单',requestId:id},status);
  const x=(await admin('costs')).list[0];
  await settle(x.request_id);await settle(x.request_id,409);
  await mark(h);
  const r=await admin('costs?pending=1');
  assert.equal(r.list.length,1);assert.equal(r.summary.projected,5000);
  assert.equal(r.summary.outstanding,100000);assert.equal(r.list[0].source,'tokens');
  assert.equal(r.list[0].image_tokens,500);assert.equal(r.list[0].cached,100);
  await settle(r.list[0].request_id);
  assert.equal((await admin('costs')).day.committed,0);
});
test('1.3.2 上界超支锁定，人工复核后恢复，关闭保护不能绕过锁定',async t=>{
  const h=await setup(t,()=>reply(result,{cost:0.11,currency:'CNY'}));
  await configure(h);await mark(h);
  const {admin}=h;
  assert.equal((await admin('costs')).policy.locked,'overrun');
  await admin('costs',{...guard,enabled:false,revision:1});
  await mark(h,429);assert.equal(h.calls.length,1);
  await admin('costs',{op:'unlock',confirm:true});
  assert.equal((await admin('costs')).policy.locked,null);
});
test('1.3.2 自动分配仅选已绑定、评级达标、计价更低的备用模型',async t=>{
  const h=await setup(t);await spare(h);await configure(h,{auto:true});
  const q=await h.offer();assert.equal(q.alternate,null);assert.equal(q.estimate.optimized,1);assert.match(q.destinations[0],/spare.test/);
  await mark(h);assert.equal(h.calls[0].body.model,'fallback');
  await h.admin('costs',{...price,version:2,output:1,quality:79});
  await mark(h);assert.equal(h.calls[1].body.model,'vision-a');
});
test('1.3.2 受控切换须先确认接收方，限流只重试一次，重新预留并且只扣一次点数',async t=>{
  const h=await setup(t,(_,n)=>n===1?new Response(null,{status:429}):reply(result,{cost:0.03,currency:'CNY'}));
  await spare(h);const old=await h.offer();await configure(h,{failover:true});
  await h.api('mark',{...classic(),consent:old.consent},409);
  const q=await h.offer();assert.equal(q.destinations.length,2);assert.equal(q.estimate.fallback,1);
  await mark(h);
  assert.deepEqual(h.calls.map(x=>x.body.model),['vision-a','fallback']);
  const r=await h.admin('costs?group=user');
  assert.equal(r.rows[0].switches,1);assert.equal(r.day.committed,130000);
  assert.equal((await h.api('me')).user.balance,29);
});
test('1.3.2 超时不重发，备用请求也执行任务限额',async t=>{
  const h=await setup(t,(_,n)=>{if(n===1)throw new DOMException('timeout','TimeoutError');return new Response(null,{status:429});});
  await spare(h);await configure(h,{failover:true,job:0.1});
  await mark(h,502);assert.equal(h.calls.length,1);
  assert.match((await mark(h,429)).error,/本任务/);
  assert.equal(h.calls.length,2);assert.equal((await h.admin('costs')).day.outstanding,200000);
  assert.equal((await h.api('me')).user.balance,30);
});
test('1.3.2 逐题批阅预算阻断直接释放点数，不记录虚假调用',async t=>{
  const h=await setup(t);await configure(h,{request:0});
  const b=plan(),q=await h.api('batch',{...b,action:'preview'});
  assert(q.estimate.amount>0);assert.equal(q.estimate.requests,1);
  const p=await h.api('batch',{...b,consent:q.consent});
  const done=await h.api('batch',{rid:b.rid,step:p.step,action:'step'});
  assert.equal(done.status,'done');assert.equal((await h.api('me')).user.balance,30);
  assert.equal(h.calls.length,0);assert.equal((await h.admin('costs')).day.n,0);
});
test('1.3.2 旧库升级、重启中断、跨日与跨月、备份恢复暂停',t=>{
  const dir=makeDir(t),path=join(dir,'old.sqlite');
  store(path,pass).close();
  const old=new DatabaseSync(path);
  old.exec('DELETE FROM schema_migrations WHERE version>=132;DROP TABLE api_costs;DROP TABLE model_prices;DROP TABLE cost_policy;');old.close();
  const db=store(path,pass);
  const c=catalog(db,path,{MARK_MODEL:'test',MARK_KEY:randomUUID(),MARK_URL:details.url}),m=c.read(1);
  assert(readdirSync(join(dir,'backups')).some(n=>n.includes('pre132')));
  const service=costs(db,c);
  service.change(1,'price',price);service.change(1,'policy',{...guard,day:0.1,month:0.2});
  const start=(day,month=0)=>new Date(2026,month,day,10).getTime();
  const begin=time=>service.begin({requestId:randomUUID(),uid:1,rid:randomUUID(),stage:'quick',start:time,m,purpose:'grading',switched:false},{pages:[]});
  assert.equal(calendar(start(2)).month,+new Date(2026,0,1));
  const a=begin(start(1));service.restart();
  assert(!service.settle(a,{cost:0,currency:'CNY'}));
  assert.throws(()=>begin(start(1)),{kind:'budget_day'});
  const b=begin(start(2));assert(service.settle(b,{cost:0.1,currency:'CNY'}));assert(!service.settle(b,{}));
  assert.throws(()=>begin(start(3)),{kind:'budget_month'});
  begin(start(1,1));db.close();
  const snapshot=backupOffline(path);restoreOffline(path,snapshot);
  const next=store(path,pass);
  try{assert.equal(costs(next,c).policy().locked,'restore');}finally{next.close();}
});

test('1.3.2 异常币种不能按缺省汇率结算，测试确认后改价需要重新预览',async t=>{
  const h=await setup(t,(_,n)=>reply(result,{cost:0.01,currency:n===1?'$':'usd'}));
  const old=await h.admin('model-estimate?level=T1&version=1');
  await h.admin('costs',{...price,assume:true,fx:7,currency:'USD'});
  await h.admin('models/1/test',{consent:old.consent,level:'T1',version:1,confirm:true},409);
  assert.equal(h.calls.length,0);
  await mark(h);await mark(h);
  const r=await h.admin('costs');
  assert.equal(r.day.billed,1);assert.equal(r.day.actual,70000);assert.equal(r.day.outstanding,100000);
  assert.equal(r.list.find(x=>x.source==='currency').actual,null);
});
test('1.3.2 免费模型可以在零预算下运行，收到非零账单后停止新请求',async t=>{
  const h=await setup(t,(_,n)=>reply(result,{cost:n===1?0:0.001,currency:'CNY'}));
  await h.admin('costs',{...price,input:0,output:0,cached:0,image:0,cap:0});
  await h.admin('costs',{...guard,request:0,day:0,month:0});
  assert.equal((await h.offer()).estimate.amount,0);
  await mark(h);await mark(h);await mark(h,429);
  assert.equal(h.calls.length,2);
  assert.equal((await h.admin('costs')).month.actual,1000);
});
