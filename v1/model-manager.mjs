import {stagePrompt} from './scoring/pipeline.mjs';
import {costs} from './costs.mjs';
import {randomUUID} from 'node:crypto';
import {digest,requireThat as check} from './store.mjs';
import {provider} from './model.mjs';
import {catalog,modelName,routeKey} from './model-catalog.mjs';
import {webRequest,failure,responseJSON} from './model-transport.mjs';
import {checks,inspect,summarizeTest} from './model-checks.mjs';

const reasons={
  budget_locked:'费用异常，管理员已暂停模型调用',budget_unpriced:'模型未配置可信费用上界',budget_request:'超出单次调用预算',
  budget_day:'今日 API 预算不足',budget_month:'本月 API 预算不足',budget_job:'本任务 API 预算不足',budget_unknown:'存在未核账的 API 费用',
  auth:'服务商鉴权失败',balance:'服务商余额不足',missing:'接口或模型不存在',rate:'服务商限流',
  proxy:'检测到代理虚拟地址，请由超级管理员在「模型管理 → 服务商 → 网络」启用代理兼容',
  dns:'服务商域名解析失败，请检查地址和 DNS',address:'服务商解析到受限或混合地址，已拦截',
  tls:'HTTPS 证书或安全连接异常，请检查服务商域名及代理设置',
  timeout:'请求超时，结果未知',server:'服务商暂时异常',network:'网络异常或地址不可用',protocol:'接口不兼容',
  format:'返回格式不合格',truncated:'输出被截断',disabled:'模型暂停或配置已失效',busy:'模型并发已满',
  interrupted:'服务中断，结果未知',cancelled:'已取消后续请求'
};
const cause=e=>Object.hasOwn(reasons,e?.kind)?e.kind:
  /^(ERR_TLS_|ERR_SSL_|CERT_|DEPTH_ZERO_|SELF_SIGNED_|UNABLE_TO_VERIFY_|UNABLE_TO_GET_ISSUER_)/.test(e?.code)?'tls':['AbortError','TimeoutError'].includes(e?.name)?'timeout':'network';
const select=(mode,flow)=>flow==='classic'?[mode]:[...(flow==='points'?['read']:[]),'rules','judge',
  ...(flow==='batch'?['review']:[]),...(mode==='detail'?['explain']:[])];
const safeModel=name=>modelName(name)?name:null;
const readOnly=['providers','models','model-routes','model-health'];

export function modelManager(db,{path,env,mark,transport}){
  const {run,get,all,savePlan,isOpen}=db.storage;
  const mock=typeof mark==='function';
  const c=catalog(db,path,mock?{MARK_MODEL:'simulation',MARK_KEY:'simulation',MARK_URL:'https://simulation.test/mark'}:mark===null?{}:env);
  const billing=costs(db,c);
  billing.restart();
  const pending=new Map(),state={active:0};
  run("UPDATE api_usage SET status='unknown',error_type='interrupted' WHERE status='running'");
  function quote(mode,flow,alternate=false,count=1,cache=new Map()){
    const routes=c.routes(),primary={},backup={},names=new Set();
    const fallback={},optimized=[],rates={},entries=[];
    const destination=m=>names.add(m.provider+' ('+new URL(c.read(m.version).url).host+')');
    let ready=true,changed=false;
    for(const stage of select(mode,flow)){
      const normal=routes.overrides[stage]||routes.main;
      const spare=routes.backup[stage];
      const a=c.model(normal),b=spare&&c.model(spare);
      const choice=!alternate&&a&&b?billing.choose(stage,a.version,b.version,count):{};
      const m=(alternate||choice.pick)&&b?b:a;
      if(choice.pick)optimized.push(stage);
      if(choice.fallback){
        fallback[stage]=b.version;
        destination(b);
      }
      const valid=m=>{
        const key=m.version+'-'+(['quick','detail','read'].includes(stage)?'image':'text');
        if(!cache.has(key))cache.set(key,c.usable(m.version,stage,count));
        return cache.get(key);
      };
      if(!m||!valid(m))ready=false;
      if(m){
        primary[stage]=m.version;
        destination(m);
        rates[m.version]=billing.card(m.version)?.id??null;
        entries.push({version:m.version,req:{mode:stage,instructions:flow==='points'?stagePrompt(stage):undefined,pages:{length:['quick','detail','read'].includes(stage)?count:0}}});
      }
      if(b&&!choice.pick){
        rates[b.version]=billing.card(b.version)?.id??null;
        backup[stage]=b.version;
        changed=true;
      }
    }
    const plan={primary,backup:alternate?{}:backup,alternate,fallback,rates,revision:billing.policy().revision};
    const estimate=billing.preview(entries);
    estimate.optimized=optimized.length;
    estimate.fallback=Object.keys(fallback).length;
    return {plan,consent:digest(JSON.stringify([flow,mode,plan])),ready:ready&&(!alternate||changed),
      destinations:[...names],estimate};
  }
  function confirm(q,value){
    check(q.ready,'当前批阅所需模型未配置、已停用或能力不匹配，不扣额度',503);
    if(!mock||value!==undefined)check(q.consent===value,'模型分配或计费策略已变更，请刷新后重新核对接收方',409);
    return q.plan;
  }
  function offers(count=1){
    const choices={},cache=new Map();
    for(const mode of ['quick','detail'])for(const flow of ['classic','points']){
      const {plan,...main}=quote(mode,flow,false,count,cache);
      const {plan:alternatePlan,...alternate}=quote(mode,flow,true,count,cache);
      const distinct=Object.keys(alternatePlan.primary).some(k=>plan.primary[k]!==alternatePlan.primary[k]);
      choices[flow+'-'+mode]={...main,alternate:alternate.ready&&distinct?alternate:null};
    }
    return choices;
  }
  function snapshot(uid,rid){
    const record=get('SELECT plan FROM job_model_snapshots WHERE uid=? AND rid=?',uid,rid);
    return record&&JSON.parse(record.plan);
  }
  function backupFor(uid,rid,keys){
    const plan=snapshot(uid,rid);
    if(!plan)return;
    const changes={},names=new Set();
    for(const key of keys.map(routeKey)){
      const v=plan.backup[key];
      if(!v)continue;
      if(!c.usable(v,key))return;
      changes[key]=v;
      const m=c.read(v);names.add(m.provider+' ('+new URL(m.url).host+')');
    }
    if(names.size)return {changes,destinations:[...names],consent:digest(JSON.stringify([rid,changes]))};
  }
  function resume(uid,rid,keys,consent){
    const plan=snapshot(uid,rid);
    check(plan,'旧批次缺少模型配置记录，请结束本批后重新提交',409);
    if(consent){
      const b=backupFor(uid,rid,keys);
      check(b&&b.consent===consent,'备用模型发生变化，请重新确认',409);
      Object.assign(plan.primary,b.changes);plan.backup={};plan.fallback={};plan.alternate=true;savePlan(uid,rid,plan);
    }
    check(keys.every(s=>c.usable(plan.primary[routeKey(s)],routeKey(s))),'模型尚不可用，请稍后恢复或结束批次',409);
  }
  function updateHealth(m,error){
    const old=c.health(m.version),n=(old.failures??0)+1;
    const hard=error==='missing';
    if(!error){
      if(old.blocked!==-1)run('DELETE FROM model_health WHERE version=?',m.version);
      return;
    }
    if(['auth','balance'].includes(error)){
      const siblings=all('SELECT version FROM models WHERE pid=? AND archived=0',m.pid);
      for(const x of siblings)run('INSERT OR REPLACE INTO model_health VALUES(?,?,?,?,?)',x.version,n,-1,error,Date.now());
      db.audit(null,'暂停模型服务商',null,'#'+m.pid+' '+error);
      return;
    }
    if(old.blocked===-1)return;
    const blocked=hard?-1:error==='rate'||n>=3?Date.now()+300000:0;
    run('INSERT OR REPLACE INTO model_health VALUES(?,?,?,?,?)',m.version,n,blocked,error,Date.now());
    if(blocked)db.audit(null,'暂停模型',null,'v'+m.version+' '+error);
  }
  function take(p){
    if(state.active>=3||(pending.get(p.id)||0)>=p.parallel)throw failure('busy');
    state.active++;pending.set(p.id,(pending.get(p.id)||0)+1);
    return ()=>{state.active--;pending.set(p.id,pending.get(p.id)-1);};
  }
  const sender=p=>transport??(p.source==='web'?
    (url,options)=>webRequest(url,options,p.fakeIP?new URL(p.url).origin:null):fetch);
  async function probe(id,b){
    const p=c.source(id);
    check(p?.source==='web'&&p.url===b.url&&!!p.fakeIP===b.fakeIP,'配置已变化，请刷新页面',409);
    const release=take(p);
    try{
      const response=await sender(p)(p.list||p.url,{method:'HEAD',headers:{},redirect:'error',signal:AbortSignal.timeout(10000)});
      return {status:response.status};
    }catch(e){check(false,reasons[cause(e)],502);}
    finally{release();}
  }
  async function invoke(uid,rid,stage,v,req,purpose='grading',judge,switched=false){
    const m=c.read(v),p=m&&c.source(m.pid),key=c.credential(p);
    if(!key||p.url!==m.url||!c.model(m.id)?.enabled||purpose==='grading'&&!c.usable(v,routeKey(stage),req.pages.length))throw failure('disabled');
    if(purpose==='grading')check(['grading','running'].includes(db.job(uid,rid)?.status),'批阅已结束',409);
    const release=take(p),start=Date.now(),requestId=randomUUID();
    const params={};
    if(m.reasoning)params.reasoning_effort=m.reasoning;
    if(m.temperature!==null)params.temperature=m.temperature;
    let ticket,error=null,usage={},status='success',returned=null;
    try{
      ticket=billing.begin({requestId,uid,rid,stage,start,m,purpose,switched},req);
      if(purpose==='grading'){
        const plan=snapshot(uid,rid);plan.used??=[];
        if(!plan.used.some(([s,version])=>s===stage&&version===v)){
          plan.used.push([stage,v]);savePlan(uid,rid,plan);
        }
      }
      const fn=mock&&p.source!=='web'?mark:provider({MARK_URL:m.url,MARK_KEY:key,MARK_MODEL:m.model},
        {params,timeout:m.timeout*1000,maxTokens:m.maxTokens,transport:sender(p),returned:true});
      const data=await fn({...req,onUsage:info=>{
        returned=safeModel(info.returned);
        const values={model:m.model};
        for(const k of ['total_tokens','prompt_tokens','completion_tokens','cached_tokens','image_tokens','cost']){
          if(Number.isFinite(info[k])&&info[k]>=0)values[k]=info[k];
        }
        if(typeof info.currency==='string'&&/^[A-Z]{3}$/.test(info.currency))values.currency=info.currency;
        if(info.invalidCurrency)values.invalidCurrency=true;
        usage=values;
        if(isOpen())req.onUsage?.(usage);
      }});
      if(judge)judge(data);
      if(!mock&&purpose==='grading'&&(!Array.isArray(data?.items)||!data.items.length)&&!data?.error)throw failure('format');
      return data;
    }catch(e){
      error=cause(e);status=['timeout','network'].includes(error)?'unknown':'failed';
      throw failure(error);
    }finally{
      release();
      if(ticket&&isOpen())billing.settle(ticket,usage,()=>{
        run(`UPDATE api_usage SET duration_ms=?,status=?,error_type=?,tokens=?,prompt_tokens=?,completion_tokens=?,cost=?,unit=?,returned_model=? WHERE request_id=?`,
          Date.now()-start,status,error,usage.total_tokens??null,usage.prompt_tokens??null,usage.completion_tokens??null,
          usage.cost??null,usage.currency??'未注明单位',returned,requestId);
        if(purpose==='grading')db.pilot.usage(uid,rid,requestId,usage);
        updateHealth(m,error);
      });
    }
  }
  const dispatch=async(uid,rid,req)=>{
    const stage=req.stage||req.mode,plan=snapshot(uid,rid);
    if(!plan?.primary[routeKey(stage)])throw failure('disabled');
    const key=routeKey(stage),v=plan.primary[key],spare=plan.fallback?.[key];
    try{return await invoke(uid,rid,stage,v,req);}
    catch(e){
      if(!spare||!['rate','busy','disabled'].includes(e.kind)||!isOpen())throw e;
      const p=billing.policy(),price=billing.card(spare);
      if(!p.enabled||!p.failover||p.revision!==plan.revision||price?.id!==plan.rates[spare]||
          price.quality<p.minQuality||!c.usable(spare,key,req.pages.length))throw e;
      try{return await invoke(uid,rid,stage,spare,req,'grading',undefined,true);}
      catch(next){next.sent=e.kind==='rate';throw next;}
    }
  };
  function invalid(uid,rid,stage){
    const row=get('SELECT id FROM api_usage WHERE uid=? AND rid=? AND stage=? ORDER BY id DESC LIMIT 1',uid,rid,stage);
    if(row)run("UPDATE api_usage SET status='failed',error_type='format' WHERE id=? AND status='success'",row.id);
  }
  function trace(uid,rid){
    const plan=snapshot(uid,rid);
    if(!plan||mock)return;
    return (plan.used??[]).map(([stage,v])=>{
      const m=c.read(v);return {stage,provider:m.provider,model:m.model,version:v};
    });
  }
  async function discover(id){
    const p=c.source(id),key=c.credential(p);
    check(key&&p.list,'未配置模型列表接口或密钥不可用',409);
    let release;
    try{
      release=take(p);
      const response=await sender(p)(p.list,{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(15000)});
      const data=await responseJSON(response);
      check(Array.isArray(data?.data),'模型列表格式不兼容',422);
      return [...new Set(data.data.map(x=>x?.id).filter(n=>modelName(n)&&!n.includes(key)))].slice(0,1000);
    }catch(e){check(false,reasons[cause(e)]+'，可手动填写模型 ID',502);}
    finally{release?.();}
  }
  const testing=new Map();
  const testConsent=v=>digest(JSON.stringify([v,billing.card(v)?.id,billing.policy().revision]));
  async function test(actor,id,b,alive){
    const m=c.model(id),p=m&&c.source(m.pid);
    check(m&&p,'模型不存在',404);
    check(m.version===b.version,'配置已变更，请刷新后重试',409);
    const rows=checks(b.level,b.size),results=[];
    if(b.consent!==undefined)check(b.consent===testConsent(m.version),'计费已更新，请重新确认',409);
    check(!rows.length||b.confirm===true,'请先确认测试材料及供应商费用',400);
    check(!testing.size,'已有测试正在进行，请等待或取消后续请求',409);
    const rid=randomUUID(),test={stop:false,done:0,total:rows.length};
    testing.set(id,test);
    let error;
    db.audit(actor,'发起模型测试',null,'v'+m.version+' '+b.level+' × '+rows.length);
    try{
      if(!m.enabled||!c.credential(p))error='disabled';
      if(b.level==='T4'&&c.health(m.version).paused)error='disabled';
      for(const job of rows){
        if(error)break;
        if(test.stop||!alive()||c.model(id)?.version!==m.version){error='cancelled';break;}
        try{
          let result;
          await invoke(actor,rid,b.level,m.version,job.req,'test',raw=>{
            result=inspect(b.level,job,raw);
            if(b.level==='T3'&&!result.pass)throw failure('format');
          });
          results.push(result);test.done++;
        }catch(e){error=cause(e);break;}
      }
      const info=summarizeTest(b.level,results,rows.length);
      const result={...info,pass:!error&&info.pass,error,done:test.done,total:test.total,rid};
      if(isOpen())db.storage.atomic(()=>{
        run('INSERT INTO model_tests(version,uid,level,ts,result) VALUES(?,?,?,?,?)',m.version,actor,b.level,Date.now(),JSON.stringify(result));
        if(['T1','T2','T3'].includes(b.level)&&(!error||error==='format'))
          run('INSERT OR REPLACE INTO model_capabilities VALUES(?,?,?)',m.version,b.level,+result.pass);
      });
      return result;
    }finally{testing.delete(id);}
  }


  function usage(query,owner){
    const end=Number(query.get('end')||Date.now()+1),start=Number(query.get('start')||end-7*86400000);
    check(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start<end&&end-start<=366*86400000,'请选择不超过一年的时间范围');
    const args=[start,end];
    const groups=all(`SELECT model_id,model,purpose,unit,count(*) n,sum(status='success') ok,
      sum(CASE WHEN error_type='format' THEN 1 ELSE 0 END) formatErrors,count(cost) known,sum(cost) cost,sum(tokens) tokens,
      sum(prompt_tokens) input,sum(completion_tokens) output,avg(duration_ms) mean,
      sum(stage LIKE 'check-%') reviews,count(DISTINCT uid||':'||rid) tasks
      FROM api_usage WHERE ts>=? AND ts<? GROUP BY model_id,model,purpose,unit ORDER BY n DESC`,...args);
    const durations=all(`SELECT model_id,model,purpose,unit,duration_ms FROM api_usage WHERE ts>=? AND ts<? AND duration_ms IS NOT NULL ORDER BY duration_ms`,...args);
    const key=x=>JSON.stringify([x.model_id,x.model,x.purpose,x.unit]);
    const by=Object.groupBy(durations,key);
    for(const g of groups){
      const rows=by[key(g)]??[];g.p95=rows[Math.ceil(rows.length*.95)-1]?.duration_ms??null;
    }
    const recent=owner?all(`SELECT request_id,rid,uid,model,returned_model,model_version,provider_id,stage,ts,purpose,status,error_type,duration_ms,tokens,cost,unit
      FROM api_usage WHERE ts>=? AND ts<? ORDER BY id DESC LIMIT 200`,...args):[];
    return {groups,recent,errors:all('SELECT error_type,count(*) n FROM api_usage WHERE ts>=? AND ts<? AND error_type IS NOT NULL GROUP BY error_type',...args)};
  }
  function admin(actor,method,part,query,b,alive){
    const owner=actor.role==='owner';
    check(owner||actor.role==='admin','仅管理员可使用',403);
    const [name,raw,action,...tail]=part.split('/');
    const id=raw===undefined?null:Number(raw);
    check(!tail.length&&(id===null||Number.isSafeInteger(id)&&id>0),'编号无效');
    if(method==='GET'){
      if(name==='costs')return billing.report(query,owner);
      if(name==='model-estimate'){
        check(owner,'仅超级管理员可查看',403);
        const version=Number(query.get('version'));
        check(Number.isSafeInteger(version)&&c.read(version),'模型版本无效');
        return {...billing.preview(checks(query.get('level'),Number(query.get('size'))).map(({req})=>({version,req}))),
          consent:testConsent(version)};
      }
      if(name==='model-usage')return usage(query,owner);
      if(name==='model-samples'){
        check(owner,'仅超级管理员可查看',403);
        return checks(query.get('level'),Number(query.get('size'))).map(({req})=>req);
      }
      if(name==='model-tests'||name==='models'&&action==='tests'){
        return all(`SELECT t.version,t.ts,t.level,t.result,v.mid FROM model_tests t JOIN model_versions v ON t.version=v.id
          WHERE (? IS NULL OR v.mid=?) ORDER BY t.id DESC LIMIT 100`,id,id).map(x=>{
          const r=JSON.parse(x.result);
          const calls=all('SELECT unit,sum(cost) amount,count(cost) known,count(*) n,sum(tokens) tokens,sum(duration_ms) elapsed FROM api_usage WHERE purpose=\'test\' AND rid=? GROUP BY unit',r.rid);
          const m=c.read(x.version);
          return {...x,name:m.name,model:m.model,provider:m.provider,result:r,calls};
        });
      }
      check(readOnly.includes(name),'未知接口',404);
      const view=c.view(owner);
      return {...view,testing:owner?Object.fromEntries(testing):{},reasons};
    }
    check(owner,'仅超级管理员可操作',403);
    if(name==='quick-setup'&&method==='POST'){
      check(typeof b.model==='string','请填写模型 ID');
      return c.change(actor.id,'quickSetup',null,{name:'默认模型服务',url:b.url,model:b.model,key:b.key,multi:b.multi,fakeIP:b.fakeIP});
    }
    if(name==='costs'&&method==='POST')return billing.change(actor.id,b.op,b);
    if(name==='model-routes'&&method==='PUT')return c.change(actor.id,'routes',null,b);
    check(['providers','models'].includes(name),'未知接口',404);
    const kind=name==='providers'?'provider':'model';
    if(method==='POST'&&id&&action){
      if(kind==='model'&&action==='test')return test(actor.id,id,b,alive);
      if(kind==='model'&&action==='cancel'){
        const current=testing.get(id);
        if(current){current.stop=true;db.audit(actor.id,'取消模型测试',null,'#'+id);}
        return {ok:true};
      }
      if(kind==='provider'&&action==='network')return c.change(actor.id,'providerNetwork',id,b);
      if(kind==='provider'&&action==='probe')return probe(id,b);
      if(kind==='provider'&&action==='discover'){
        check(b.confirm===true,'请确认请求服务商列表');db.audit(actor.id,'获取模型列表',null,'#'+id);return discover(id);
      }
      const op={toggle:kind+'Toggle',credential:'providerKey',confirm:'providerConfirm',restore:'restore'}[action];
      check(typeof op==='string'&&(action==='toggle'||(kind==='model'?action==='restore':['credential','confirm'].includes(action))),'未知操作',404);
      return c.change(actor.id,op,id,b);
    }
    check(!action&&(id?['PATCH','DELETE'].includes(method):method==='POST'),'操作方式无效',405);
    return c.change(actor.id,kind+(method==='DELETE'?'Archive':''),id,b);
  }
  return {preview:billing.preview,offers,quote,confirm,dispatch,invalid,trace,backupFor,resume,admin,snapshot,savePlan,
    online:()=>{
      const cache=new Map();
      for(const mode of ['quick','detail'])for(const flow of ['classic','points'])
        if(quote(mode,flow,false,1,cache).ready||quote(mode,flow,true,1,cache).ready)return true;
      return false;
    },reason:e=>reasons[cause(e)]};
}
