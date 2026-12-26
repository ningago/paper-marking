import {settings,relay} from './config.mjs';
import {requireThat as check} from './store.mjs';
import {vault,webURL} from './model-transport.mjs';

export const stages=['quick','detail','read','rules','judge','review','explain'];
export const routeKey=stage=>stage.startsWith('check-')?'review':stage;
export const imageStage=s=>['quick','detail','read'].includes(s);
export const modelName=s=>typeof s==='string'&&/^[a-zA-Z0-9_.:/-]{1,128}$/.test(s)&&!/^sk-/i.test(s);
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
function label(s){
  check(typeof s==='string'&&s.trim()&&s.length<=48&&!/[\x00-\x1f]/.test(s),'请填写 1 至 48 字的名称');
  return s.trim();
}
function providerFields(b){
  const {url,list='',parallel=3,timeout=120,note=''}=b;
  const target=webURL(url);
  check(!list||new URL(webURL(list)).origin===new URL(target).origin,'模型列表必须与调用接口同源');
  check(integer(parallel,1,3)&&integer(timeout,5,120)&&typeof note==='string'&&note.length<=200,'并发 1 至 3，超时 5 至 120 秒，备注最多 200 字');
  return {name:label(b.name),url:target,list:list?webURL(list):'',parallel,timeout,note};
}
function fields(b){
  const {model,images=false,multi=false,json=true,maxTokens=8192,context=0,reasoning='',temperature=null}=b;
  check(modelName(model)&&integer(maxTokens,64,131072)&&integer(context,0,10000000),'请检查模型 ID、上下文和输出上限');
  check(typeof images==='boolean'&&typeof multi==='boolean'&&typeof json==='boolean'&&(!multi||images),'模型能力选择无效');
  check(['','low','medium','high'].includes(reasoning)&&(temperature===null||Number.isFinite(temperature)&&temperature>=0&&temperature<=2),'推理参数或温度无效');
  return {name:label(b.name),model,images,multi,json,maxTokens,context,reasoning,temperature};
}

export function catalog(db,path,env){
  const {get,all,run,atomic}=db.storage,keys=vault(path),listed=[];
  const local=settings(env,listed);
  const localReady=!!(local.MARK_KEY&&local.MARK_MODEL&&local.MARK_URL);
  const providerRow=id=>get('SELECT * FROM model_providers WHERE id=? AND archived=0',id);
  const source=id=>{
    const row=providerRow(id);
    if(!row)return null;
    const p={...JSON.parse(row.config),id,revision:row.revision,source:row.source,enabled:!!row.enabled};
    if(row.source!=='web'){
      p.ready=localReady&&p.url===local.MARK_URL;
      p.pending=false;
    }else{
      const c=get('SELECT * FROM model_credentials WHERE pid=?',id);
      p.pending=!!c&&!c.confirmed;
      p.ready=!!(c?.confirmed&&keys.open(id,p.url,c.secret));
    }
    return p;
  };
  function credential(p){
    if(!p?.enabled||!p.ready)return null;
    if(p.source!=='web')return local.MARK_KEY;
    const c=get('SELECT secret FROM model_credentials WHERE pid=? AND confirmed=1',p.id);
    return c&&keys.open(p.id,p.url,c.secret);
  }
  const read=id=>{
    const row=get('SELECT * FROM model_versions WHERE id=?',id);
    return row?{...JSON.parse(row.config),id:row.mid,version:id,created:row.created}:null;
  };
  function version(mid,p,m){
    const config=JSON.stringify({...fields(m),pid:p.id,url:p.url,provider:p.name,timeout:p.timeout,revision:p.revision});
    const id=run('INSERT INTO model_versions(mid,config,created) VALUES(?,?,?)',mid,config,Date.now()).lastInsertRowid;
    run('UPDATE models SET version=? WHERE id=?',id,mid);
    return id;
  }
  function create(p,m){
    const mid=run('INSERT INTO models(pid,enabled) VALUES(?,1)',p.id).lastInsertRowid;
    version(mid,p,m);return mid;
  }
  // External profiles follow the explicitly selected file/environment on startup.
  // An endpoint change invalidates any queued jobs still referencing the old host.
  if(localReady){
    let endpoint;
    try{endpoint=new URL(local.MARK_URL);}catch{}
    check(endpoint?.protocol==='https:'&&!endpoint.username&&!endpoint.password&&!endpoint.search&&!endpoint.hash,'模型地址需为不带凭据或查询参数的 HTTPS 地址');
    const relayMode=local.MARK_URL===relay+'/v1/chat/completions';
    const profile={name:relayMode?'元点 AI':endpoint.hostname,url:local.MARK_URL,list:'',timeout:120,parallel:3,note:''};
    atomic(()=>{
      const src=env.GPT_CONFIG?'GPT_CONFIG':'env';
      let row=get("SELECT * FROM model_providers WHERE source!='web'");
      if(!row){
        const id=run('INSERT INTO model_providers(source,config,enabled) VALUES(?,?,1)',src,JSON.stringify(profile)).lastInsertRowid;
        row=providerRow(id);
      }else if(row.config!==JSON.stringify(profile)||row.source!==src){
        run('UPDATE model_providers SET config=?,source=?,revision=revision+1 WHERE id=?',JSON.stringify(profile),src,row.id);
      }
      const p=source(row.id);
      const prior=all('SELECT * FROM models WHERE pid=? ORDER BY id',p.id);
      const names=[...new Set([local.MARK_MODEL,...listed.filter(modelName)])];
      const known=new Map(prior.map(row=>[read(row.version).model,row]));
      const keep=new Set();
      for(const model of names){
        const m={model,name:model.slice(0,48),images:true,multi:true,reasoning:relayMode?'low':'',temperature:relayMode?null:0};
        const row=known.get(model);
        if(!row)keep.add(create(p,m));
        else{
          if(read(row.version).revision!==p.revision||row.archived)version(row.id,p,m);
          run('UPDATE models SET archived=0,enabled=1 WHERE id=?',row.id);
          keep.add(row.id);
        }
      }
      for(const m of prior)if(!keep.has(m.id))run('UPDATE models SET archived=1,enabled=0 WHERE id=?',m.id);
      const mid=keep.values().next().value;
      const saved=get('SELECT config FROM model_routes WHERE id=1');
      if(!saved||JSON.parse(saved.config).external)
        run('INSERT OR REPLACE INTO model_routes VALUES(1,?)',JSON.stringify({main:mid,overrides:{},backup:{},external:true}));
    });
  }
  const routes=()=>JSON.parse(get('SELECT config FROM model_routes WHERE id=1')?.config??'{"main":null,"overrides":{},"backup":{}}');
  function model(id){
    const m=get('SELECT * FROM models WHERE id=? AND archived=0',id);
    if(!m)return null;
    const {url,...info}=read(m.version);
    return {...info,enabled:!!m.enabled};
  }
  function health(v){
    const h=get('SELECT * FROM model_health WHERE version=?',v);
    return {...h,paused:h?.blocked===-1||h?.blocked>Date.now()};
  }
  function capabilities(v){
    return Object.fromEntries(all('SELECT level,passed FROM model_capabilities WHERE version=?',v).map(x=>[x.level,!!x.passed]));
  }
  function usable(v,stage,count=1){
    const m=read(v),p=m&&source(m.pid),current=m&&model(m.id);
    if(!m||!p?.enabled||!p.ready||p.url!==m.url||!current?.enabled||health(v).paused||health(current.version).paused)return false;
    const caps=capabilities(v);
    return m.json&&caps.T3!==false&&(!imageStage(stage)||m.images&&(count<=1||m.multi)&&caps.T2!==false);
  }
  function saveRoutes(b){
    const out={main:b.main,overrides:{},backup:{}};
    check(b.main===null||Number.isSafeInteger(b.main)&&b.main>0&&model(b.main),'请选择默认模型');
    for(const k of stages){
      const id=b.overrides?.[k]||b.main;
      const spare=b.backup?.[k];
      if(!id){check(!spare,'请先指定主模型');continue;}
      for(const n of [id,spare].filter(Boolean)){
        const m=Number.isSafeInteger(n)&&model(n);
        check(m&&usable(m.version,k),'模型不可用或能力与任务不匹配，请检查分配',409);
      }
      if(id!==b.main)out.overrides[k]=id;
      if(spare){check(id!==spare,'备用模型不能与主模型相同');out.backup[k]=spare;}
    }
    run('INSERT OR REPLACE INTO model_routes VALUES(1,?)',JSON.stringify(out));
  }
  function change(actor,op,id,b){return atomic(()=>{
    if(op==='quickSetup'){
      check(!routes().main&&!Object.keys(routes().overrides).length,'已有任务分配，请使用模型管理修改',409);
      const config=providerFields(b),target=new URL(config.url);
      if(b.fakeIP===true){
        check(!target.port,'代理兼容仅支持 HTTPS 标准端口 443');
        config.fakeIP=true;
      }
      const model=fields({name:b.model?.slice?.(0,48),model:b.model,images:true,multi:b.multi===true});
      check(b.key&&typeof b.key==='string'&&![config.url,config.name,model.model].some(x=>x.includes(b.key)),'密钥仅可填写在密钥栏');
      const pid=run("INSERT INTO model_providers(source,config,enabled) VALUES('web',?,1)",JSON.stringify(config)).lastInsertRowid;
      run('INSERT INTO model_credentials VALUES(?,?,1)',pid,keys.seal(pid,config.url,b.key));
      const mid=create(source(pid),model);
      saveRoutes({main:mid});
      db.audit(actor,'快速配置默认模型',null,target.host+' #'+mid);
      return {id:mid};
    }
    if(op==='routes')saveRoutes(b);
    else if(op.startsWith('provider')){
      const prev=id&&source(id);
      check(!id||prev?.source==='web','仅可编辑网页配置',403);
      if(op==='providerArchive'){
        run('UPDATE model_providers SET archived=1,enabled=0 WHERE id=?',id);
        run('UPDATE models SET archived=1,enabled=0 WHERE pid=?',id);
        run('DELETE FROM model_credentials WHERE pid=?',id);
      }else if(op==='providerConfirm'){
        const c=get('SELECT * FROM model_credentials WHERE pid=?',id);
        check(prev?.pending&&keys.open(id,prev.url,c.secret),'原主密钥不可用，请重新填写 API Key',409);
        run('UPDATE model_credentials SET confirmed=1 WHERE pid=?',id);
      }else if(op==='providerNetwork'){
        check(prev.url===b.url&&typeof b.fakeIP==='boolean','请刷新后重新确认地址',409);
        check(!b.fakeIP||!new URL(prev.url).port,'代理兼容仅支持 HTTPS 标准端口 443');
        const config=JSON.parse(providerRow(id).config);
        config.fakeIP=b.fakeIP;
        run('UPDATE model_providers SET config=? WHERE id=?',JSON.stringify(config),id);
      }else if(op==='providerToggle'){
        run('UPDATE model_providers SET enabled=1-enabled WHERE id=?',id);
      }else{
        const config=op==='providerKey'?JSON.parse(providerRow(id).config):providerFields(b);
        if(prev?.fakeIP&&prev.url===config.url)config.fakeIP=true;
        check(!b.key||typeof b.key==='string'&&![config.url,config.list,config.name,config.note].some(x=>x.includes(b.key)),'请仅在密钥栏填写密钥');
        check(b.key||prev&&prev.url===config.url&&prev.list===config.list&&op!=='providerKey','请重新填写密钥以确认接口地址');
        if(!id)id=run("INSERT INTO model_providers(source,config,enabled) VALUES('web',?,1)",JSON.stringify(config)).lastInsertRowid;
        else run('UPDATE model_providers SET config=?,revision=revision+1 WHERE id=?',JSON.stringify(config),id);
        if(b.key)run('INSERT OR REPLACE INTO model_credentials VALUES(?,?,1)',id,keys.seal(id,config.url,b.key));
        const p=source(id);
        for(const m of all('SELECT id,version FROM models WHERE pid=? AND archived=0',id))version(m.id,p,read(m.version));
      }
    }else{
      const old=id&&model(id);
      const p=old?source(old.pid):Number.isSafeInteger(b.pid)&&source(b.pid);
      check(p&&(!id||old),'找不到模型或服务商',404);
      if(op==='restore'){
        check(old,'模型不存在',404);
        run('DELETE FROM model_health WHERE version IN (SELECT id FROM model_versions WHERE mid=?)',old.id);
      }else{
        check(p.source==='web','本地配置只读',403);
        if(op==='modelArchive')run('UPDATE models SET enabled=0,archived=1 WHERE id=?',id);
        else if(op==='modelToggle')run('UPDATE models SET enabled=1-enabled WHERE id=?',id);
        else if(id)version(id,p,b);
        else id=create(p,b);
      }
    }
    db.audit(actor,'模型管理',null,op+' #'+(id??''));
    return {ok:true,id};
  });}
  function view(owner){
    const providers=all('SELECT id FROM model_providers WHERE archived=0').map(x=>source(x.id));
    const models=all('SELECT id FROM models WHERE archived=0').map(({id})=>{
      const m=model(id),h=health(m.version);
      const test=get('SELECT level,ts,result FROM model_tests WHERE version=? ORDER BY id DESC LIMIT 1',m.version);
      const live=providers.find(p=>p.id===m.pid);
      return {...m,active:m.enabled&&live.enabled&&live.ready&&!h.paused,health:h,verified:capabilities(m.version),
        last:test&&{ts:test.ts,level:test.level,pass:JSON.parse(test.result).pass}};
    });
    return {providers:owner?providers:providers.map(({id,name,source,enabled,ready})=>({id,name,source,enabled,ready})),models,routes:routes()};
  }
  return {source,credential,read,model,health,usable,change,view,routes};
}
