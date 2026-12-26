import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,mkdtempSync,readdirSync,unlinkSync,rmdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {application} from '../server.mjs';
import {store} from '../store.mjs';
import {batches} from '../batches.mjs';
import {replay} from '../scoring/index.mjs';

const [fixture]=JSON.parse(readFileSync(new URL('fixtures/extrema.json',import.meta.url),'utf8')).units;
const rubric='最小值 2 分，左、右端点各 1 分，最大值 2 分。';
const ref=(label,role,source)=>({id:randomUUID(),role,labels:[label],source,box:[.1,.1,.8,.2]});
function plan(labels=['1'],mode='quick'){
  const pages=['mixed','rubric'].map(type=>({type,id:randomUUID(),rotation:0,regions:[],data:'IMAGE_PRIVATE'}));
  for(const label of labels){
    pages[0].regions.push(ref(label,'question',fixture.question.stem),ref(label,'answer',fixture.answer.lines.map(l=>l.text).join('\n')));
    pages[1].regions.push(ref(label,'rubric',rubric));
  }
  return {action:'start',rid:randomUUID(),mode,cost:mode==='quick'?1:3,title:'自拟极值题',subject:'math',pages,
    options:labels.map(label=>({label,state:'confirm',max:6,kind:'written'}))};
}
function model(req){
  const inputs=JSON.parse(req.context);
  assert.deepEqual(req.pages,[]);
  if(req.stage!=='judge'&&req.stage!=='check-judge')assert(!req.context.includes('所以最大值为 2'));
  req.onUsage({total_tokens:20});
  return {items:inputs.map(({id,kind})=>{
    if(req.stage.endsWith('judge'))return {id,paths:structuredClone(fixture.judgment.paths),score:6};
    if(req.stage==='explain')return {id,solution:'比较左右端点与顶点。'};
    if(kind==='multi')return {id,max:6,key:'ACD'};
    return {id,max:6,source:'attached',points:fixture.rule.points.map(p=>({...p,source:'attached',quote:rubric})),paths:fixture.rule.paths};
  })};
}
function harness(t,callback=model){
  const dir=mkdtempSync(join(tmpdir(),'paper-c-')),path=join(dir,'test.sqlite'),calls=[];
  const password=randomUUID();
  let db,service;
  function open(){
    db=store(path,password);
    service=batches(db,req=>{calls.push(req);return callback(req);},{available:()=>true,take(){},release(){}});
  }
  open();
  const uid=db.login('admin',password);
  db.redeem(uid,db.issue(uid,30,1,1)[0]);
  const close=()=>{service.stop();db.close();};
  t.after(()=>{close();for(const f of readdirSync(dir))unlinkSync(join(dir,f));rmdirSync(dir);});
  const run=b=>service.run(uid,b),read=rid=>service.read(uid,rid);
  const next=(p,action='step')=>run({rid:p.rid,step:p.step,action});
  const finish=async p=>{for(let i=0;p.status==='grading'&&i<30;i++)p=await next(p);assert.notEqual(p.status,'grading');return p;};
  return {run,next,finish,read,calls,uid,get db(){return db;},restart(){close();open();},sweep:()=>service.sweep(),
    record:rid=>JSON.parse(db.job(uid,rid).result),balance:()=>db.user(uid).balance};
}
test('1.2-C 无题库按上传细则逐点给分，模型隔离、费用、单题证据与版本可复算',async t=>{
  const h=harness(t),b=plan();
  const p=await h.run({...b,action:'preview'});assert.deepEqual(p.send,['1']);assert.equal(h.balance(),30);
  const start=await h.run(b);assert.equal(h.balance(),29);
  assert.deepEqual(await h.run(b),start);
  const end=await h.finish(start);assert.equal(end.status,'done');
  const record=h.record(b.rid),{report}=record;
  assert.deepEqual(replay(record),record);assert.equal(report.summary.score,3);assert.equal(report.items[0].basis,'按所附细则');
  assert.equal(report.batch.tokens,40);assert.equal(report.items[0].points[0].evidence[0].region,b.pages[0].regions[1].id);
  assert(!JSON.stringify(record).includes('IMAGE_PRIVATE'));assert(!JSON.stringify(report).includes('questionVersion'));
  await h.run(b);assert.equal(h.calls.length,2);assert.equal(h.balance(),29);
  assert.deepEqual(h.db.ledger(h.uid).map(l=>l.delta),[0,-1,30]);
});
test('1.2-C 详批重启与重复点击保留已判，单次恢复仅补解法，再失败释放全部预留',async t=>{
  let fail=true;
  const h=harness(t,req=>{if(fail&&req.stage==='explain'&&req.context.includes('q2'))throw Error('offline');return model(req);});
  for(const recover of [false,true]){
    const b=plan(['1','2'],'detail'),first=await h.run(b),before=h.calls.length;
    await Promise.all([h.next(first),h.next(first)]);assert.equal(h.calls.length,before+1);
    let p=await h.finish(h.read(b.rid));assert.equal(p.status,'partial');assert.equal(h.balance(),27);
    assert.deepEqual(p.rows.map(x=>x.state),['graded','failed']);assert.equal(p.rows[1].score,3);
    h.restart();assert.deepEqual(h.read(b.rid),p);assert.equal(h.balance(),27);
    fail=!recover;
    await Promise.all([h.next(p,'resume'),h.next(p,'resume')]);
    p=await h.finish(h.read(b.rid));assert.equal(p.status,'done');assert.equal(h.calls.length,before+7);
    const {report}=h.record(b.rid);assert.equal(report.summary.score,6);assert.equal(report.summary.failed,recover?0:1);
    assert.equal(report.batch.charged,recover?3:0);assert.equal(h.balance(),recover?27:30);
  }
});
test('1.2-C 未知在途请求重启后不重放，取消和过期只释放一次，迟到结果无效',async t=>{
  let release;
  const h=harness(t,()=>new Promise(resolve=>release=resolve));
  for(const action of ['restart','cancel','expiry']){
    const b=plan(),p=await h.run(b),flight=h.next(p);
    assert(h.read(b.rid).busy);assert.throws(()=>h.db.remove(h.uid,b.rid),{status:409});
    if(action==='restart'){h.restart();assert.equal(h.read(b.rid).status,'partial');}
    if(action==='expiry'){
      const now=Date.now();const mock=t.mock.method(Date,'now',()=>now+86401000);
      h.sweep();h.sweep();mock.mock.restore();
    }else await h.next(p,'cancel');
    release(model(h.calls.at(-1)));await flight;await h.next(p,'cancel');
    assert.equal(h.balance(),30);assert.equal(h.record(b.rid).report.summary.graded,0);
  }
  assert.equal(h.calls.length,3);
});
test('1.2-C 缺页待核，补页只批受影响题，原报告冻结，旧版拒绝分叉，删除整条修订链',async t=>{
  const h=harness(t),b=plan(['1','2']);
  const ans=b.pages[0].regions[3];ans.total=2;
  await h.finish(await h.run(b));const original=h.record(b.rid);
  assert.deepEqual(original.report.batch.pending,['2']);assert.equal(original.report.summary.max,6);
  const revised={...b,parent:b.rid,rid:randomUUID(),reason:'补上第二页'};
  revised.pages.push({id:'last',type:'answer',rotation:0,regions:[{...ref('2','answer','证毕'),total:2,part:2}]});
  const preview=await h.run({...revised,action:'preview'});assert.deepEqual(preview.send,['2']);assert.deepEqual(preview.reuse,['1']);
  await h.finish(await h.run(revised));assert.deepEqual(h.record(b.rid),original);
  const latest=h.record(revised.rid);assert.deepEqual(latest.input.units[0],original.input.units[0]);assert.equal(latest.report.summary.max,12);
  assert.deepEqual(h.calls.map(c=>c.stage),['rules','judge','rules','judge']);
  await assert.rejects(h.run({...revised,rid:randomUUID()}),{status:409});
  h.db.remove(h.uid,b.rid);assert.equal(h.db.job(h.uid,revised.rid).result,null);assert.equal(h.balance(),28);
});

test('1.2-C 同大题小问合批，仅复核异常引用一次，分歧待核，不覆盖正常题',async t=>{
  const h=harness(t,req=>{
    const out=model(req);
    if(req.stage==='judge')out.items[1].paths[0].marks[0].evidence[0].quote='虚构内容';
    if(req.stage==='check-judge')out.items[0].paths[0].marks[0].level='none';
    return out;
  });
  const b=plan(['18(1)','18(2)']);b.options[1].depends=['18(1)'];
  await h.finish(await h.run(b));
  assert.deepEqual(h.calls.map(x=>x.stage),['rules','judge','check-judge']);
  assert.equal(JSON.parse(h.calls[0].context).length,2);
  assert.equal(JSON.parse(h.calls[1].context)[1].prior[0].lines.length,2);
  assert.deepEqual(JSON.parse(h.calls[2].context).map(r=>r.id),['q18_2']);
  const {report}=h.record(b.rid);assert.equal(report.summary.score,3);assert.equal(report.summary.max,6);
  assert.equal(report.items[1].code,'CONFLICT');assert.match(report.items[1].check,/full.*→.*none/);
});
test('1.2-C 改共享材料只重判关联题，改作答复用规则且更新依赖问，重复的旧请求不改变结果',async t=>{
  const h=harness(t),b=plan(['18(1)','18(2)','19']);b.options[1].depends=['18(1)'];
  const link={...ref('18(1)','shared','AC=8'),labels:['18(1)','18(2)']};b.pages[0].regions.push(link);
  const first=await h.run(b);await h.finish(first);link.source='AC=3';
  const v2={...b,rid:randomUUID(),parent:b.rid,reason:'修图'};
  assert.deepEqual((await h.run({...v2,action:'preview'})).reuse,['19']);
  await h.finish(await h.run(v2));
  const snapshot=h.record(v2.rid);assert.equal(h.calls.length,6);
  await Promise.all([h.next(first),h.next(first)]);assert.deepEqual(h.record(v2.rid),snapshot);
  v2.pages[0].regions[1].source+=' 另解';
  const v3={...v2,rid:randomUUID(),parent:v2.rid,reason:'修作答'};
  await h.finish(await h.run(v3));assert.equal(h.calls.length,7);
  assert.equal(h.calls.at(-1).stage,'judge');assert.equal(JSON.parse(h.calls.at(-1).context).length,2);
  assert.deepEqual(h.record(v3.rid).input.units[2],snapshot.input.units[2]);
});
test('1.2-C 已确认多选按冻结规则本地重算，漏选分不明待核，缺材料和未确认不发请求',async t=>{
  const h=harness(t),b=plan(['9','10','11','12']);
  for(const [i,o] of b.options.entries()){
    o.kind='multi';b.pages[0].regions[i*2+1].source=['AD','C','AB','B'][i];
  }
  b.options[3].state='hold';
  await h.finish(await h.run(b));assert.equal(h.balance(),29);
  const first=h.record(b.rid);assert.equal(first.report.items[0].code,'NO_PARTIAL');
  assert.equal(first.report.items[3].score,null);assert.equal(h.calls.length,3);
  b.pages[0].regions[1].source='ACD';const revised={...b,rid:randomUUID(),parent:b.rid,reason:'补上 C',cost:0};
  await h.finish(await h.run(revised));const {report}=h.record(revised.rid);
  assert.equal(h.balance(),29);assert.equal(h.calls.length,3);assert.equal(report.summary.score,6);assert.equal(report.summary.max,12);
  assert.deepEqual(report.batch.pending,['10','12']);assert.equal(report.batch.charged,0);
  const invalid=plan();invalid.options[0].max=null;await assert.rejects(h.run(invalid),{status:400});
  invalid.options[0].max=6;invalid.pages[0].regions[1].source='';await assert.rejects(h.run(invalid),{status:400});
});
test('1.2-C 只补返回缺项，完整小问不重发，学术待核全批释放，原规则冲突不重试',async t=>{
  let omit=true;
  const h=harness(t,req=>{
    const out=model(req);
    if(req.stage==='rules'&&omit){out.items.pop();omit=false;}
    else if(req.stage==='rules')out.items[0].conflict=true;
    return out;
  });
  const b=plan(['1(1)','1(2)']);const p=await h.finish(await h.run(b));assert.equal(p.status,'partial');
  await h.finish(await h.next(p,'resume'));assert.deepEqual(JSON.parse(h.calls.at(-1).context).map(x=>x.id),['q1_2']);
  assert.equal(h.balance(),29);assert.equal(h.record(b.rid).report.summary.graded,1);
  const other=plan();await h.finish(await h.run(other));assert.equal(h.balance(),29);
  assert.equal(h.calls.length,4);assert.equal(h.record(other.rid).report.batch.charged,0);
});
test('1.2-C HTTP 对账号隔离、余额、定价和并发重复推进进行检查，历史只返回投影',async t=>{
  const password=randomUUID();let count=0;
  const server=application({env:{ADMIN_PASSWORD:password},knowledge:{catalog:[]},mark:req=>{count++;return model(req);}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  function client(){let cookie='';return async(path,body,status=200)=>{
    const r=await fetch(origin+'/api/'+path,{method:body?'POST':'GET',headers:{origin,cookie,'content-type':'application/json'},body:JSON.stringify(body)});
    cookie=r.headers.get('set-cookie')?.split(';')[0]??cookie;
    const out=await r.json();assert.equal(r.status,status,JSON.stringify(out));return out;
  };}
  const admin=client(),student=client(),b=plan(),rid=b.rid;
  await admin('login',{name:'admin',password});await student('signup',{name:'student',password});
  await student('batch',b,403);
  await admin('pilot',{op:'grant',name:'student'});
  await student('batch',b,409);assert.equal(count,0);
  const {codes}=await admin('issue',{amount:1,count:1,days:1});await student('redeem',{code:codes[0]});
  await student('batch',{...b,cost:0},409);
  const start=await student('batch',b);await admin('batch?rid='+rid,undefined,404);
  await admin('batch',{action:'cancel',rid},404);await student('delete',{rid},409);
  const step={rid,step:start.step,action:'step'};await Promise.all([student('batch',step),student('batch',step)]);assert.equal(count,1);
  const current=await student('batch?rid='+rid);await student('batch',{...step,step:current.step});
  await admin('batch?edit=1&rid='+rid,undefined,404);await admin('report?rid='+rid,undefined,404);
  const report=await student('report?rid='+rid);assert.equal(report.result.input,undefined);assert.equal(report.result.summary.score,3);
  assert.equal((await student('me')).user.balance,0);assert.equal(count,2);
});

test('1.2-C 明示空白和漏选分必须命中对应引文，错误引用不能把缺页变成零分',async t=>{
  const h=harness(t,req=>{
    const out=model(req);
    for(const row of out.items)Object.assign(row,{blankQuote:'空白记 0 分',partial:2,partialQuote:'漏选得 2 分'});
    return out;
  });
  const b=plan(['1','2','3','4','5']);
  for(const [i,o] of b.options.entries()){
    o.kind='multi';o.state=i<2?'blank':'confirm';
    b.pages[0].regions[2*i+1].source=i<2||i===4?'':'AD';
    b.pages[1].regions[i].source=i%2?'本题共 6 分。':'空白记 0 分，漏选得 2 分。';
  }
  await h.finish(await h.run(b));const {report}=h.record(b.rid);
  assert.deepEqual(report.items.map(x=>x.score),[0,null,2,null,null]);
  assert.deepEqual(report.batch.pending,['2','4','5']);assert.equal(h.calls.length,4);
});

test('1.2-C 局部复核仅修正证据引用，不重做规则，仍无法验证的项目待核',async t=>{
  const h=harness(t,req=>{
    const out=model(req);
    if(req.stage==='judge'||req.stage==='check-judge'&&out.items[0].id==='q2')out.items[0].paths[0].marks[0].evidence[0].quote='不存在的引文';
    return out;
  });
  const b=plan(['1','2']);await h.finish(await h.run(b));const {report}=h.record(b.rid);
  assert.deepEqual(report.items.map(x=>x.score),[3,null]);assert.equal(report.items[1].code,'EVIDENCE');
  assert.deepEqual(h.calls.map(r=>r.stage),['rules','judge','check-judge','rules','judge','check-judge']);
});

test('1.3.0 逐题预留锁定报价，关闭点数后仍执行云端阶段并记录用量',async t=>{
  const h=harness(t),owner=h.db.user(h.uid);
  const policy=p=>h.db.manage(owner,{op:'settings',policy:p});
  const first=plan();
  policy({quick:4});
  await assert.rejects(h.run(first),/重新确认/);
  const start=await h.run({...first,cost:4});
  assert.equal(h.db.quota(h.uid).reserved,4);
  policy({quota:false});
  await h.finish(start);assert.equal(h.balance(),26);
  const another=plan();
  const preview=await h.run({...another,action:'preview'});
  assert.equal(preview.cost,0);
  await h.finish(await h.run({...another,cost:0}));
  assert.equal(h.db.quota(h.uid).spent,4);
  assert.equal(h.db.quota(h.uid).reserved,0);
  assert.equal(h.db.adminView(owner,'dashboard').usage[0].n,4);
});
