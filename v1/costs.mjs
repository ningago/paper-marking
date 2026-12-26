import {requireThat as check} from './store.mjs';
import {calculate,converted,estimate,micros,policyFields,priceCard} from './pricing.mjs';
import {failure} from './model-transport.mjs';
import {imageStage} from './model-catalog.mjs';

const defaults={enabled:false,auto:false,failover:false,minQuality:80,warn:80,request:null,job:null,day:null,month:null};
export function calendar(now){
  const d=new Date(now);
  return {day:d.setHours(0,0,0,0),month:d.setDate(1)};
}
const columns=`count(*) n,coalesce(sum(actual),0) actual,
  coalesce(sum(CASE WHEN actual IS NULL THEN held END),0) outstanding,
  sum(CASE WHEN actual IS NULL THEN estimate END) projected,
  count(CASE WHEN actual IS NULL THEN estimate END) projected_count,
  count(actual) billed,count(estimate) estimated,count(*)-count(coalesce(actual,held)) unknown,
  coalesce(sum(CASE WHEN source='running' THEN 1 ELSE 0 END),0) running,
  coalesce(sum(switched),0) switches,coalesce(sum(coalesce(actual,held)),0) committed`;
const knownCount=n=>Number.isSafeInteger(n)&&n>=0?n:null;
export function costs(db,c){
  const {get,run,all,atomic}=db.storage;
  const policy=()=>{
    const {config,...meta}=get('SELECT * FROM cost_policy WHERE id=1');
    return {...defaults,...JSON.parse(config),...meta};
  };
  const card=v=>{
    const row=get('SELECT * FROM model_prices WHERE version=? ORDER BY id DESC LIMIT 1',v);
    return row?{...JSON.parse(row.config),id:row.id,ts:row.ts}:null;
  };
  const view=(condition,...args)=>get('SELECT '+columns+' FROM api_costs WHERE '+condition,...args);
  function window(now){
    const {day,month}=calendar(now);
    return {day:view('ts>=?',day),month:view('ts>=?',month)};
  }
  function block(p,limit){
    if(p.locked)return 'locked';
    if(!p.enabled)return null;
    if(limit==null)return 'unpriced';
    if(limit>p.request)return 'request';
    return null;
  }
  function guard(p,held,uid,rid,purpose,now){
    const reason=block(p,held);
    if(reason||!p.enabled)return reason;
    const periods=window(now);
    if(p.job!==null)periods.job=view('uid=? AND rid=? AND purpose=?',uid,rid,purpose);
    for(const [k,total] of Object.entries(periods)){
      if(total.unknown)return 'unknown';
      if(total.committed+held>p[k])return k;
    }
  }
  function begin(meta,req){
    const {requestId,uid,rid,stage,start,m,purpose,switched}=meta;
    return atomic(()=>{
      const p=policy(),price=card(m.version);
      const projection=estimate(m,price,req);
      const held=price?.cap??null;
      const reason=guard(p,held,uid,rid,purpose,start);
      if(reason)throw failure('budget_'+reason);
      run(`INSERT INTO api_costs(request_id,uid,rid,stage,ts,version,purpose,price,images,prompt,output,estimate,held,source,switched)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'running',?)`,requestId,uid,rid,stage,start,m.version,purpose,price?.id??null,
        req.pages.length,projection?.prompt??null,projection?.output??null,projection?.amount??null,held,+switched);
      run(`INSERT INTO api_usage(request_id,uid,rid,stage,ts,model,provider_id,model_id,model_version,purpose,status)
        VALUES(?,?,?,?,?,?,?,?,?,?,'running')`,requestId,uid,rid,stage,start,m.model,m.pid,m.id,m.version,purpose);
      if(purpose==='grading')db.pilot.sent(uid,rid,requestId);
      return {requestId,price,held,images:req.pages.length};
    });
  }
  function settle(ticket,usage,finish){
    const {requestId,price,held,images}=ticket;
    const raw=usage.cost??null,unit=usage.currency??null;
    const prompt=knownCount(usage.prompt_tokens),output=knownCount(usage.completion_tokens);
    const cached=knownCount(usage.cached_tokens),imageTokens=knownCount(usage.image_tokens);
    let actual=null,computed=null,invalid=false;
    try{if(!usage.invalidCurrency)actual=converted(raw,price,unit);}catch{invalid=true;}
    try{computed=calculate(price,{prompt,output,images,cached:cached??0,imageTokens});}catch{invalid=true;}
    const source=actual!==null?'provider':raw!==null?'currency':computed!==null?'tokens':'unknown';
    return atomic(()=>{
      const changed=run(`UPDATE api_costs SET actual=?,source=?,raw_cost=?,unit=?,prompt=coalesce(?,prompt),output=coalesce(?,output),
        cached=?,image_tokens=?,estimate=coalesce(?,estimate),closed=? WHERE request_id=? AND source='running'`,
        actual,source,raw,unit,prompt,output,cached,imageTokens,computed,Date.now(),requestId);
      if(!changed.changes)return false;
      finish?.();
      if(invalid||held!==null&&(actual??computed??0)>held){
        run("UPDATE cost_policy SET locked='overrun' WHERE id=1");
        db.audit(null,'费用超出核定上界，暂停调用',null,requestId);
      }
      return true;
    });
  }
  function change(actor,op,b){
    return atomic(()=>{
      if(op==='price'){
        check(Number.isSafeInteger(b.version)&&c.read(b.version),'无此模型版本');
        const config=priceCard(b);
        run('INSERT INTO model_prices(version,ts,config) VALUES(?,?,?)',b.version,Date.now(),JSON.stringify(config));
        db.audit(actor,'更新模型计价',null,'v'+b.version+' · '+JSON.stringify(config));
      }else if(op==='policy'){
        const next=policyFields(b),prev=policy();
        check(b.revision===prev.revision,'预算已更新，请刷新后重试',409);
        run('UPDATE cost_policy SET config=?,revision=revision+1 WHERE id=1',JSON.stringify(next));
        db.audit(actor,'修改 API 预算',null,JSON.stringify(next));
      }else if(op==='settle'){
        const actual=micros(b.amount);
        check(typeof b.requestId==='string'&&typeof b.note==='string'&&b.note.trim()&&b.note.length<=100,'请填写对账依据');
        const row=get("SELECT held FROM api_costs WHERE request_id=? AND source!='running' AND actual IS NULL",b.requestId);
        check(row,'只能对已结束且金额未确认的请求补录账单',409);
        run("UPDATE api_costs SET actual=?,source='manual' WHERE request_id=?",actual,b.requestId);
        if(row.held!==null&&actual>row.held)run("UPDATE cost_policy SET locked='overrun' WHERE id=1");
        db.audit(actor,'人工核账',null,b.requestId+' · ¥'+b.amount+' · '+b.note.trim());
      }else if(op==='unlock'){
        check(b.confirm===true&&policy().locked,'请核对供应商账单和费用上界',409);
        run('UPDATE cost_policy SET locked=NULL,revision=revision+1 WHERE id=1');
        db.audit(actor,'核对费用后恢复模型调用');
      }else check(false,'未知费用操作',404);
      return {ok:true};
    });
  }
  function report(query,owner){
    const now=Date.now(),p=policy(),{day,month}=window(now);
    const start=Number(query.get('start')||calendar(now).month),end=Number(query.get('end')||now+1);
    check(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&end>start&&end-start<=366*86400000,'请选择一年以内的日期范围');
    const conditions=['ts>=?','ts<?'],args=[start,end];
    for(const key of ['purpose','uid','version','rid']){
      if(!query.get(key))continue;
      check(owner||['purpose','version'].includes(key),'无权查询个人费用',403);
      conditions.push(key+'=?');args.push(query.get(key));
    }
    if(query.get('pending')==='1')conditions.push('actual IS NULL');
    const where=conditions.join(' AND ');
    const groups={model:'version',stage:'stage',purpose:'purpose',date:"date(ts/1000,'unixepoch','localtime')"};
    if(owner)Object.assign(groups,{user:'uid',job:'uid,rid,purpose'});
    const dimension=query.get('group')||'model';
    check(Object.hasOwn(groups,dimension),'无效统计方式');
    const fields=groups[dimension],ordering=dimension==='job'?'uid,rid,purpose':'label',page=Math.max(1,Number(query.get('page'))|0);
    const data=all(`SELECT ${fields} AS label,${columns} FROM api_costs WHERE ${where}
      GROUP BY ${fields} ORDER BY committed DESC, ${ordering} LIMIT 101 OFFSET ?`,...args,(page-1)*100);
    const list=owner?all(`SELECT * FROM api_costs WHERE ${where} ORDER BY ts DESC,request_id LIMIT 101 OFFSET ?`,...args,(page-1)*100):[];
    const names=all('SELECT id,config FROM model_versions').map(x=>{
      const {provider,model}=JSON.parse(x.config);return {version:x.id,provider,model};
    });
    const alerts=[];
    if(p.locked)alerts.push(p.locked==='restore'?'还原备份后请复核账单和预算，再解除暂停。':'发现超出上界的费用或金额异常，已暂停模型请求。请复核单价、上界和账单。');
    for(const [k,title,s] of [['day','今日',day],['month','本月',month]]){
      if(p.enabled&&s.committed>=p[k]*p.warn/100)alerts.push(title+(s.committed>=p[k]?'预算已用尽':'预算达到预警线'));
    }
    if(month.unknown)alerts.push('本月有 '+month.unknown+' 笔费用缺少上界和有效账单。启用预算后将阻止新调用，请在待核账单中补录。');
    return {policy:p,day,month,alerts,names,summary:view(where,...args),dimension,page,rows:data.slice(0,100),
      list:list.slice(0,100),more:data.length>100||list.length>100,
      prices:owner?names.map(x=>({...x,price:card(x.version)})):[],
      history:owner?all('SELECT id,version,ts,config FROM model_prices ORDER BY id DESC LIMIT 100').map(x=>({...x,config:JSON.parse(x.config)})):[]};
  }
  // Preview is descriptive only. The actual gate is evaluated in a write transaction per outbound request.
  function preview(entries){
    let amount=0,held=0,input=0,output=0,images=0,reason=null;
    const p=policy();
    for(const {version,req} of entries){
      const m=version&&c.read(version),price=m&&card(version);
      const x=m&&estimate(m,price,req);
      images+=req.pages.length;
      if(x?.amount==null)amount=null;else if(amount!==null)amount+=x.amount;
      if(x?.prompt==null)input=null;else if(input!==null)input+=x.prompt;
      if(x?.output==null)output=null;else if(output!==null)output+=x.output;
      if(x?.cap==null)held=null;else if(held!==null)held+=x.cap;
      reason??=block(p,x?.cap);
    }
    const tokens=input===null||output===null?null:input+output;
    return {amount,held,tokens,input,output,images,requests:entries.length,reason};
  }
  function choose(stage,v,spare,count){
    const p=policy();
    if(!p.enabled||(!p.auto&&!p.failover))return {};
    const a=card(v),b=spare&&card(spare);
    if(!b||b.cap===null||b.quality<p.minQuality||!c.usable(spare,stage,count))return {};
    const fits=price=>price&&price.cap!==null&&price.cap<=p.request;
    if(!fits(b))return {};
    const usable=c.usable(v,stage,count);
    const req={pages:{length:imageStage(stage)?count:0},mode:stage,context:'',maxTokens:stage==='quick'?4096:8192};
    const cheaper=a&&estimate(c.read(spare),b,req).amount<estimate(c.read(v),a,req).amount;
    const pick=p.auto&&usable&&(!fits(a)||a.quality<p.minQuality||cheaper)||p.failover&&!usable;
    return {pick,fallback:!pick&&p.failover&&usable};
  }
  const restart=()=>run("UPDATE api_costs SET source='interrupted',closed=? WHERE source='running'",Date.now());
  return {begin,settle,change,report,policy,card,preview,choose,restart};
}
