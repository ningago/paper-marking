import {manager} from './accounts.mjs';
import {batches} from './batches.mjs';
import {layoutNames} from './layout.mjs';
import {reviewInbox} from './review-inbox.mjs';
import * as reviews from './review.mjs';
import {markPoints} from './scoring/pipeline.mjs';
import {reportView} from './scoring/index.mjs';
import {libraryAdmin} from './library-admin.mjs';
import {deployment} from './deployment.mjs';
import {localRecord} from './knowledge.mjs';
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdirSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,extname} from 'node:path';
import {store,requireThat,token} from './store.mjs';
import {modelManager} from './model-manager.mjs';
import {checkPages,validate} from './model.mjs';
const base=fileURLToPath(new URL('.',import.meta.url));
const mime={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.wasm':'application/wasm'};
function file(path){
  if(path==='/'||path==='/setup')return 'public/index.html';
  if(['/app.js','/style.css','/example.js','/review.js','/review-inbox.js','/review-state.js','/review.css','/regions.js','/layout-view.js','/manual.js','/batch.js','/pilot.js','/accounts.js','/accounts.css','/models.js','/models.css','/costs.js','/deployment.js','/libraries.js','/deployment.css'].includes(path))return 'public'+path;
  if(/^\/katex\/(katex\.min\.(js|css)|fonts\/[a-zA-Z0-9_-]+\.(woff2?|ttf))$/.test(path))return 'node_modules/katex/dist/'+path.slice(7);
  if(/^\/pdf\/(build\/pdf(\.worker|\.renderer)?\.min\.mjs|(cmaps|standard_fonts|wasm|iccs)\/[a-zA-Z0-9_.-]+\.(bcmap|pfb|ttf|js|wasm|icc))$/.test(path))return 'node_modules/pdfjs-dist/'+path.slice(5);
}
async function body(req,limit){
  requireThat(req.headers['content-type']?.startsWith('application/json'),'请求格式错误',415);
  let size=0;const chunks=[];for await(const part of req){size+=part.length;requireThat(size<=limit,'文件过大，请拆分上传',413);chunks.push(part);}
  try{const value=JSON.parse(Buffer.concat(chunks));if(value&&typeof value==='object'&&!Array.isArray(value))return value;}catch{}requireThat(false,'请求格式无效');
}
export function application({env=process.env,path=':memory:',mark,transport,knowledge:provided,onSetup,onDesktop}={}){
  const db=store(path,env.ADMIN_PASSWORD,env);
  const inbox=reviewInbox(db.storage);
  let models;
  try{models=modelManager(db,{env,path,mark,transport});}catch(e){db.close();throw e;}
  const knowledge=libraryAdmin(db,path,provided),deploy=deployment(db,path,models,knowledge);
  const localOnly=!env.PUBLIC_ORIGIN;
  let setupCode=db.ready()?null:token(12).toUpperCase(),expires=Date.now()+600000;
  if(setupCode&&onSetup)onSetup(setupCode);
  db.cleanup();
  const cleaner=setInterval(()=>{db.cleanup();deploy.tick();},60000);cleaner.unref();
  const secure=env.PUBLIC_ORIGIN?.startsWith('https://');const limits=new Map();let active=0;
  const batch=batches(db,mark,{available:()=>active<3,take:()=>active++,release:()=>active--},models);
  const cookie=(key,seconds)=>`pm=${key}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${secure?'; Secure':''}`;
  const server=createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; worker-src 'self' blob:");
    const send=(data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
    try{
      const url=new URL(req.url,'http://localhost');let route=url.pathname;
      const aliases={'auth/me':'me','auth/register':'signup','auth/login':'login','auth/logout':'logout','auth/password':'password',
        'auth/sessions':'sessions','auth/reset':'reset','auth/logout-all':'logout-all','user/redeem':'redeem','user/ledger':'ledger','admin/codes':req.method==='POST'?'issue':'codes'};
      if(route.startsWith('/api/v1/')){
        const part=route.slice(8);
        if(Object.hasOwn(aliases,part))route='/api/'+aliases[part];
      }
      const modelApi=/^\/api\/v1\/admin\/(quick-setup|providers|models|model-routes|model-usage|model-health|model-tests|model-samples|model-estimate|costs)(\/|$)/.test(route);
      const post=modelApi&&['PUT','DELETE','PATCH'].includes(req.method)||req.method==='POST'||req.method==='PATCH'&&route==='/api/v1/user/profile';
      requireThat(post||req.method==='GET','仅支持 GET 或 POST',405);
      if(env.PUBLIC_ORIGIN)requireThat(req.headers.host===new URL(env.PUBLIC_ORIGIN).host,'访问地址与部署地址不符',403);
      else requireThat(/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host),'请配置部署域名',403);
      if(!route.startsWith('/api/')){
        if(route==='/setup'&&db.ready()){res.writeHead(303,{Location:'/'});return res.end();}
        const name=file(route);requireThat(name&&!post,'资源不存在',404);
        const bytes=readFileSync(resolve(base,name));res.writeHead(200,{'Content-Type':mime[extname(name)]||'application/octet-stream'});return res.end(bytes);
      }
      const key=/\bpm=([a-f0-9]{64})\b/.exec(req.headers.cookie||'')?.[1]||'';
      batch.sweep();
      let u=db.fromCookie(key);
      const expected=req.headers['x-paper-user'];
      if(expected!==undefined&&expected!==String(u?.id??0)){
        return send({error:'登录账号已变化，请刷新页面后继续',accountChanged:true},409);
      }
      const policy=db.policy(),ua=req.headers['user-agent']||'';
      const signIn=(id,remember=false)=>{
        db.logout(key);
        const account=db.user(id),seconds=manager(account)?43200:remember?2592000:86400;
        res.setHeader('Set-Cookie',cookie(db.session(id,ua,remember),seconds));return send(account);
      };
      const eligible=()=>requireThat(u.status==='active'&&!u.mustChange,'请先完成账号审核或修改密码',403);
      if(!post){
        if(route==='/api/me')return send({user:u||null,pending:u?.status==='active'?inbox.count(u.id).pending:0,setup:!db.ready(),localSetup:!env.PUBLIC_ORIGIN,pilot:!!u&&db.pilot.allowed(u.id),online:models.online(),site:deploy.client(),libraryRevision:knowledge.revision(),
          quota:policy.quota,registrationLocked:env.ALLOW_SIGNUP==='false',signup:db.ready()&&policy.registration!=='closed',registration:policy.registration,redeem:policy.redeem,costs:db.prices(),papers:knowledge.catalog});
        requireThat(u,'请先登录',401);
        if(u.status!=='closing'||!['/api/report','/api/history','/api/ledger','/api/v1/user/quota'].includes(route))eligible();
        if(route==='/api/sessions')return send(db.devices(u.id,key));
        if(route==='/api/v1/user/profile')return send(u);
        if(route==='/api/v1/user/quota')return send(db.quota(u.id));
        if(route==='/api/v1/user/permissions')return send({manager:manager(u),owner:u.role==='owner',pilot:db.pilot.allowed(u.id)});
        if(['/api/v1/admin/deploy','/api/v1/admin/library'].includes(route)){
          requireThat(u.role==='owner','仅超级管理员可使用',403);
          return send(route.endsWith('library')?knowledge.view(true):deploy.status(u,url.searchParams));
        }
        if(modelApi)return send(models.admin(u,'GET',route.slice(14),url.searchParams));
        if(route==='/api/model-offers'){
          const count=Number(url.searchParams.get('pages'));
          requireThat(Number.isSafeInteger(count)&&count>=1&&count<=8,'页数无效');
          return send(models.offers(count));
        }
        if(route.startsWith('/api/v1/admin/'))return send(db.adminView(u,route.slice(14),url.searchParams));
        if(route==='/api/pilot')return send(db.pilot.admin(u.id));
        if(route==='/api/batch')return send(batch.read(u.id,url.searchParams.get('rid')||'',url.searchParams.get('edit')==='1'));
        if(route==='/api/review-items')return send(inbox.list(u.id,url.searchParams));
        if(route==='/api/history')return send(db.history(u.id));
        if(route==='/api/ledger')return send(db.ledger(u.id));
        if(route==='/api/codes'){requireThat(manager(u),'仅管理员可操作',403);return send(db.codes());}
        if(route==='/api/report'){
          const j=db.job(u.id,url.searchParams.get('rid')||'');
          requireThat(j?.status==='done','报告不存在',404);
          const result=reportView(JSON.parse(j.result));
          const comparison=result.batch&&db.pilot.comparison(u.id,j.rid);
          return send({...j,result,review:inbox.count(u.id,j.rid),models:models.trace(u.id,j.rid),...(comparison?{comparison}:{})});
        }
        return send({error:'无此接口'},404);
      }
      requireThat(req.headers.origin===(env.PUBLIC_ORIGIN||'http://'+req.headers.host),'请求来源不符',403);
      if(['/api/login','/api/signup','/api/redeem','/api/password','/api/local','/api/reset','/api/setup','/api/verify'].includes(route)){
        const shared=['/api/signup','/api/login'].includes(route);
        const k=(req.socket.remoteAddress||'local')+route+(shared?'':u?.id??'');const now=Date.now();
        if(limits.size>500)for(const [id,times] of limits)if(times.at(-1)<=now-60000)limits.delete(id);
        const arr=(limits.get(k)||[]).filter(t=>now-t<60000);requireThat(arr.length<(shared?60:12),'操作过于频繁，请稍后再试',429);limits.set(k,arr.concat(now));
      }
      if(route==='/api/setup'){
        const b=await body(req,4096);
        requireThat(!db.ready()&&setupCode,'系统已经初始化',409);
        requireThat(localOnly&&(env.PM_CONTAINER==='local'||['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)),'请在本机初始化，或首次启动前配置 ADMIN_PASSWORD',403);
        requireThat(Date.now()<expires&&b.code===setupCode,'初始化验证码错误或已过期，请检查启动窗口，必要时重启服务',403);
        const id=db.initialize(b);setupCode=null;return signIn(id);
      }
      requireThat(db.ready(),'请先在本机完成系统初始化',403);
      if(['/api/login','/api/signup','/api/reset'].includes(route)){
        const b=await body(req,4096);
        if(route==='/api/reset'){db.reset(b);return send({ok:true});}
        const id=route==='/api/login'?db.login(b.name,b.password,ua):db.register(b);
        return signIn(id,b.remember===true);
      }
      requireThat(u,'请先登录',401);
      if(route==='/api/mark')requireThat(models.online(),'云端未配置或暂时不可用，未扣点',503);
      if(['/api/v1/admin/deploy','/api/v1/admin/library'].includes(route)){
        eligible();
        requireThat(u.role==='owner'&&(localOnly||secure),'仅限本机或 HTTPS 超级管理员',403);
        db.recent(key);
        const b=await body(req,route.endsWith('library')?20*1024**2:8192);
        u=db.fromCookie(key);
        requireThat(u?.role==='owner','登录已失效',403);eligible();db.recent(key);
        return send(route.endsWith('library')?knowledge.change(u.id,b):deploy.change(u,b));
      }
      const b=await body(req,route==='/api/mark'?24*1024**2:route==='/api/batch'?256*1024:8192);
      // A slow upload can span a password reset, revocation or role change.
      u=db.fromCookie(key);requireThat(u,'登录已失效',401);
      if(['/api/logout','/api/logout-all','/api/password'].includes(route)){
        if(route==='/api/password')db.change(u,b.old,b.next);
        else if(route==='/api/logout-all')db.logoutAll(u.id);
        else db.logout(key);
        res.setHeader('Set-Cookie',cookie('',0));return send({ok:true});
      }
      if(route==='/api/v1/user/cancel-deactivation'&&u.status==='closing'){
        db.personal(u,key,'cancel-deactivation',b);return send({ok:true});
      }
      if(u.status!=='closing'||route!=='/api/v1/user/export')eligible();
      if(route==='/api/verify'){db.verify(u,b.password,key);return send({ok:true});}
      if(route.startsWith('/api/v1/user/'))return send(db.personal(u,key,route.slice(13),b)??{ok:true});
      if(modelApi){
        requireThat(u.role==='owner','仅超级管理员可操作',403);
        requireThat(!env.PUBLIC_ORIGIN||secure,'外网模型管理必须使用 HTTPS',403);
        db.recent(key);
        return send(await models.admin(u,req.method,route.slice(14),url.searchParams,b,()=>!res.destroyed&&db.fromCookie(key)?.role==='owner'));
      }
      if(route==='/api/v1/admin/manage'||['/api/issue','/api/revoke','/api/pilot'].includes(route)){
        requireThat(manager(u),'仅管理员可操作',403);db.recent(key);
        if(route==='/api/v1/admin/manage'){
          try{return send(db.manage(u,b)??{ok:true});}
          catch(e){
            if(e.status)db.audit(u.id,'管理操作未完成',null,e.message);
            throw e;
          }
        }
      }
      if(route==='/api/pilot')return send(db.pilot.admin(u.id,b));
      if(route==='/api/batch'){
        if(['preview','start'].includes(b.action))deploy.allow(b.mode,'batch',b.pages);
        return send(await batch.run(u.id,b));
      }
      if(route==='/api/review-items')return send(inbox.save(u.id,b));
      if(route==='/api/review'){
        const out=db.review(u.id,b,reviews);
        return send(out.rows?{...out,layoutNames}:out);
      }
      if(route==='/api/issue')return send({codes:db.issue(u.id,b.amount,b.days,b.count,b.label)});
      if(route==='/api/revoke'){db.revoke(u.id,b.id);return send({ok:true});}
      if(route==='/api/redeem')return send({amount:db.redeem(u.id,b.code)});
      if(route==='/api/delete'){db.remove(u.id,String(b.rid));return send({ok:true});}
      if(route==='/api/mark'||route==='/api/local'){
        const {rid,mode,pages,title,subject}=b;
        requireThat(subject==='math','未支持该科目');requireThat(typeof rid==='string'&&/^[0-9a-f-]{36}$/.test(rid)&&typeof title==='string'&&title.length<=70&&title.trim()&&(route==='/api/local'?mode==='local':['quick','detail'].includes(mode)),'任务参数有误');
        const prev=db.job(u.id,rid);if(prev){requireThat(prev.status==='done','任务处理中或已结束，请查看历史记录',409);return send({rid});}
        deploy.allow(mode,b.engine,pages);
        const reference=knowledge.select(b);
        if(mode==='local'){
          const result=localRecord(reference,b.choices);
          db.hold(u.id,rid,mode,title);db.finish(u.id,rid,result);return send({rid});
        }
        requireThat(b.engine===undefined||['classic','points'].includes(b.engine),'未知评分方式');
        const compare=b.compare===true;
        if(compare)requireThat(db.pilot.allowed(u.id)&&b.engine==='classic'&&!b.paperId&&!b.hint,'仅已开通试用的通用整题批阅可参与对照',403);
        checkPages(pages);requireThat(active<3,'批改队列繁忙，未扣额度',429);
        const q=models.quote(mode,b.engine==='points'?'points':'classic',b.alternate===true,pages.length);
        const plan=models.confirm(q,b.consent);
        if(b.paperId||b.hint)plan.libraryRevision=knowledge.revision();
        db.hold(u.id,rid,mode,title,compare?{flow:'classic',pages}:null,b.cost,plan);active++;
        let stage=mode;
        const tracked=req=>{stage=req.stage||mode;return models.dispatch(u.id,rid,req);};
        try{
          if(b.engine==='points'){
            const record=await markPoints({mark:tracked,mode,pages,reference});
            db.finish(u.id,rid,record,{refund:record.report.summary.graded===0});
          }else{
            const raw=await tracked({mode,pages,context:reference?.prompt});
            const result=validate(raw,pages.filter(p=>p.type==='answer').length,pages.some(p=>p.type==='rubric'),mode,reference);
            db.finish(u.id,rid,result,{refund:!result.items.some(x=>x.score!==null)});
          }
        }catch(err){
          if(db.job(u.id,rid)?.status==='running')db.finish(u.id,rid,null);
          else requireThat(false,'任务已终止，请查看任务记录与额度流水',409);
          if(err.status===422){models.invalid(u.id,rid,stage);throw err;}
          requireThat(false,models.reason(err)+'，额度已退回',err.kind?.startsWith('budget_')?429:502);
        }finally{active--;}
        return send({rid});
      }
      send({error:'无此接口'},404);
    }catch(e){send({error:e.status?e.message:'服务异常，请查看任务记录'},e.status||500);}
  });
  // This interface is handed only to the local desktop host, never to an HTTP client.
  onDesktop?.({
    status:()=>({ready:db.ready(),online:models.online(),active,setup:Date.now()<expires?setupCode:null,expires}),
    backup:()=>{requireThat(db.ready(),'请先完成初始化');deploy.desktopBackup();}
  });
  server.on('listening',()=>{
    if(db.ready())db.audit(null,'服务启动');
    if(path===':memory:'||onDesktop)return;
    const owner=db.owner();
    if(owner)console.log('超级管理员已初始化 · '+owner.name+'\n忘记密码请停机运行 reset-admin.cmd');
    else if(!env.PUBLIC_ORIGIN)console.log('请在本机打开 http://127.0.0.1:'+server.address().port+'/setup\n初始化验证码（10 分钟有效） '+setupCode);
    else console.log('请先移除外网配置在本机初始化，或设置 ADMIN_PASSWORD 后重启。');
    console.log('注册政策 · '+db.policy().registration+'  模型 · '+(models.online()?'配置已读取':'离线'));
  });
  server.on('close',()=>{clearInterval(cleaner);batch.stop();if(db.ready())db.audit(null,'服务停止');db.close();});return server;
}
if(resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const dir=resolve(base,'data');mkdirSync(dir,{recursive:true,mode:0o700});
  const port=Number(process.env.PORT||3210);const host=process.env.HOST||'127.0.0.1';
  if(host!=='127.0.0.1'&&!process.env.PUBLIC_ORIGIN&&process.env.PM_CONTAINER!=='local')throw new Error('非本机部署请设置 PUBLIC_ORIGIN');
  // Keep a process-lifetime lock before migrations or recovery touch an existing instance.
  const lock=new DatabaseSync(resolve(dir,'instance.sqlite'));
  try{lock.exec('BEGIN EXCLUSIVE');}catch{
    console.error('此目录的知卷已在运行，请使用原启动窗口中的地址。');process.exit(1);
  }
  const path=resolve(dir,'paper.sqlite');
  if(existsSync(path)&&!process.env.MIGRATE_OWNER&&process.stdin.isTTY){
    const old=new DatabaseSync(path,{readOnly:true});
    let choose=false;
    try{
      const tables=old.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x=>x.name);
      choose=tables.includes('users')&&!tables.includes('schema_migrations')&&old.prepare("SELECT count(*) n FROM users WHERE role='admin'").get().n>1;
    }finally{old.close();}
    if(choose){
      const {createInterface}=await import('node:readline/promises');
      const rl=createInterface({input:process.stdin,output:process.stdout});
      try{process.env.MIGRATE_OWNER=(await rl.question('旧库存在多个管理员，请输入要升级为超级管理员的原用户名 ')).trim();}
      finally{rl.close();}
    }
  }
  const server=application({path});
  server.once('close',()=>lock.close());
  let retried=false;
  server.on('error',err=>{
    if(!retried&&err.code==='EADDRINUSE'&&!process.env.PORT&&!process.env.PUBLIC_ORIGIN&&host==='127.0.0.1'){
      retried=true;
      console.log('默认端口已占用，正在选择可用的本机端口。');
      server.listen(0,host);
      return;
    }
    console.error(err.code==='EADDRINUSE'?'端口已占用，请确认是否已启动知卷。':'启动失败，请检查监听地址及权限。');
    process.exitCode=1;
    server.close();
  });
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close());
  server.once('listening',()=>{
    const origin=process.env.PUBLIC_ORIGIN||'http://127.0.0.1:'+server.address().port;
    console.log('Paper Marking  '+origin);
    if(port!==0&&process.platform==='win32'&&process.env.PM_OPEN==='1'&&!process.env.PUBLIC_ORIGIN&&host==='127.0.0.1')
      import('node:child_process').then(({spawn})=>spawn('rundll32.exe',['url.dll,FileProtocolHandler',origin],{windowsHide:true,stdio:'ignore'}).on('error',()=>console.log('请手动打开上述地址')).unref());
  });
  server.listen(port,host);
}
