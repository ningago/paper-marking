import {library,localReport} from './knowledge.mjs';
import {createServer} from 'node:http';
import {readFileSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,extname} from 'node:path';
import {store,requireThat,costs} from './store.mjs';
import {provider,checkPages,validate} from './model.mjs';
const base=fileURLToPath(new URL('.',import.meta.url));
const mime={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.wasm':'application/wasm'};
function file(path){
  if(path==='/')return 'public/index.html';
  if(['/app.js','/style.css','/example.js'].includes(path))return 'public'+path;
  if(/^\/katex\/(katex\.min\.(js|css)|fonts\/[a-zA-Z0-9_-]+\.(woff2?|ttf))$/.test(path))return 'node_modules/katex/dist/'+path.slice(7);
  if(/^\/pdf\/(build\/pdf(\.worker|\.renderer)?\.min\.mjs|(cmaps|standard_fonts|wasm|iccs)\/[a-zA-Z0-9_.-]+\.(bcmap|pfb|ttf|js|wasm|icc))$/.test(path))return 'node_modules/pdfjs-dist/'+path.slice(5);
}
async function body(req,limit){
  requireThat(req.headers['content-type']?.startsWith('application/json'),'请求格式错误',415);
  let size=0;const chunks=[];for await(const part of req){size+=part.length;requireThat(size<=limit,'文件过大，请拆分上传',413);chunks.push(part);}
  try{const value=JSON.parse(Buffer.concat(chunks));if(value&&typeof value==='object')return value;}catch{}requireThat(false,'请求格式无效');
}
export function application({env=process.env,path=':memory:',mark=provider(env),knowledge=library()}={}){
  const db=store(path,env.ADMIN_PASSWORD);const enabled=env.ALLOW_SIGNUP!=='false';
  const secure=env.PUBLIC_ORIGIN?.startsWith('https://');const limits=new Map();let active=0;
  const cookie=(key,seconds)=>`pm=${key}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${secure?'; Secure':''}`;
  const server=createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; worker-src 'self' blob:");
    const send=(data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
    try{
      const url=new URL(req.url,'http://localhost');const route=url.pathname;const post=req.method==='POST';
      requireThat(post||req.method==='GET','仅支持 GET 或 POST',405);
      if(env.PUBLIC_ORIGIN)requireThat(req.headers.host===new URL(env.PUBLIC_ORIGIN).host,'访问地址与部署地址不符',403);
      else requireThat(/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host),'请配置部署域名',403);
      if(!route.startsWith('/api/')){
        const name=file(route);requireThat(name&&!post,'资源不存在',404);
        const bytes=readFileSync(resolve(base,name));res.writeHead(200,{'Content-Type':mime[extname(name)]||'application/octet-stream'});return res.end(bytes);
      }
      const key=/\bpm=([a-f0-9]{64})\b/.exec(req.headers.cookie||'')?.[1]||'';
      const u=db.fromCookie(key);
      if(!post){
        if(route==='/api/me')return send({user:u||null,online:!!mark,signup:enabled,costs,papers:knowledge.catalog});
        requireThat(u,'请先登录',401);
        if(route==='/api/history')return send(db.history(u.id));
        if(route==='/api/ledger')return send(db.ledger(u.id));
        if(route==='/api/codes'){requireThat(u.role==='admin','仅管理员可操作',403);return send(db.codes());}
        if(route==='/api/report'){const j=db.job(u.id,url.searchParams.get('rid')||'');requireThat(j?.status==='done','报告不存在',404);return send({...j,result:JSON.parse(j.result)});}
        return send({error:'无此接口'},404);
      }
      requireThat(req.headers.origin===(env.PUBLIC_ORIGIN||'http://'+req.headers.host),'请求来源不符',403);
      if(['/api/login','/api/signup','/api/redeem','/api/password','/api/local'].includes(route)){
        const k=(u?.id||req.socket.remoteAddress)+route;const now=Date.now();
        const arr=(limits.get(k)||[]).filter(t=>now-t<60000);requireThat(arr.length<12,'操作过于频繁，请稍后再试',429);limits.set(k,arr.concat(now));
      }
      if(['/api/login','/api/signup'].includes(route)){
        const {name,password}=await body(req,4096);if(route==='/api/signup')requireThat(enabled,'注册已关闭',403);
        const id=route==='/api/login'?db.login(name,password):db.create(name,password);
        db.logout(key);res.setHeader('Set-Cookie',cookie(db.session(id),86400));return send(db.user(id));
      }
      requireThat(u,'请先登录',401);
      if(route==='/api/mark')requireThat(mark,'部署者尚未启用云端批改，不扣额度',503);
      const b=await body(req,route==='/api/mark'?24*1024**2:8192);
      if(route==='/api/logout'){db.logout(key);res.setHeader('Set-Cookie',cookie('',0));return send({ok:true});}
      if(route==='/api/password'){db.change(u,b.old,b.next);res.setHeader('Set-Cookie',cookie('',0));return send({ok:true});}
      if(route==='/api/issue')return send({codes:db.issue(u.id,b.amount,b.days,b.count)});
      if(route==='/api/revoke'){db.revoke(u.id,b.id);return send({ok:true});}
      if(route==='/api/redeem')return send({amount:db.redeem(u.id,b.code)});
      if(route==='/api/delete'){db.remove(u.id,String(b.rid));return send({ok:true});}
      if(route==='/api/mark'||route==='/api/local'){
        const {rid,mode,pages,title,subject}=b;
        requireThat(subject==='math','未支持该科目');requireThat(typeof rid==='string'&&/^[0-9a-f-]{36}$/.test(rid)&&typeof title==='string'&&title.length<=70&&title.trim()&&(route==='/api/local'?mode==='local':['quick','detail'].includes(mode)),'任务参数有误');
        const prev=db.job(u.id,rid);if(prev){requireThat(prev.status==='done','任务处理中或已结束，请查看历史记录',409);return send({rid});}
        const reference=knowledge.select(b);
        if(mode==='local'){
          const result=localReport(reference,b.choices);
          db.hold(u.id,rid,mode,title);db.finish(u.id,rid,result);return send({rid});
        }
        checkPages(pages);requireThat(active<3,'批改队列繁忙，未扣额度',429);db.hold(u.id,rid,mode,title);active++;
        try{const raw=await mark({mode,pages,context:reference?.prompt});const result=validate(raw,pages.filter(p=>p.type==='answer').length,pages.some(p=>p.type==='rubric'),mode,reference);
          db.finish(u.id,rid,result);
        }catch(err){db.finish(u.id,rid,null);if(err.status===422)throw err;requireThat(false,'云端未返回有效结果，额度已退回',502);}finally{active--;}
        return send({rid});
      }
      send({error:'无此接口'},404);
    }catch(e){send({error:e.status?e.message:'服务异常，请查看任务记录'},e.status||500);}
  });
  server.on('close',()=>db.close());return server;
}
if(resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const dir=resolve(base,'data');mkdirSync(dir,{recursive:true,mode:0o700});
  const port=Number(process.env.PORT||3210);const host=process.env.HOST||'127.0.0.1';
  if(host!=='127.0.0.1'&&!process.env.PUBLIC_ORIGIN)throw new Error('非本机部署请设置 PUBLIC_ORIGIN');
  application({path:resolve(dir,'paper.sqlite')}).listen(port,host,()=>console.log(`Paper Marking  ${process.env.PUBLIC_ORIGIN||'http://127.0.0.1:'+port}`));
}
