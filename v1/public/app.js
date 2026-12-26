import {setupScreen,restricted,sensitive,profile,management,roleName,isManager,recover,reauth,download} from './accounts.js';
import {costText} from './costs.js';
import {modelsPage} from './models.js';
import {pilotPage} from './pilot.js';
import {batchForm,batchProgress,fingerprint} from './batch.js';
import {manualLayout} from './manual.js';
import {reviewInbox} from './review-inbox.js';
import {reviewScreen} from './review.js';
import {pointExample} from './example.js';
const $=s=>document.querySelector(s), all=s=>[...document.querySelectorAll(s)];
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const math=t=>String(t).split(/(\$[^$\n]+\$)/g).map((part,i)=>i%2?katex.renderToString(part.slice(1,-1),{throwOnError:false,trust:false,strict:'ignore',maxExpand:500,maxSize:15}):esc(part)).join('');
const date=t=>new Date(t).toLocaleString('zh-CN',{hour12:false});
const icons={review:'M3 9V4h5 M16 4h5v5 M21 15v5h-5 M8 20H3v-5 M7 12l3 3 7-7',mark:'M5 3h10l4 4v14H5z M14 3v5h5 M8 14l3 3 6-6',home:'M3 4h7v7H3z M14 4h7v4h-7z M3 15h7v5H3z M14 12h7v8h-7z',history:'M3 10a9 9 0 1 1 1 7 M3 4v6h6 M12 7v6l4 2',wallet:'M3 7h17v13H3z M3 7V5l14-2v4 M21 11h-6v5h6z',admin:'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4z M14 5v3m0 3v2m0 3v3',sample:'M4 3h12v4h4v14H4z M8 10h4m-4 4h8m-8 4h6',upload:'M12 16V3m-5 5 5-5 5 5 M4 15v5h16v-5',print:'M5 9V3h14v6 M5 17H2V9h20v8h-3 M5 14h14v7H5z',user:'M4 21v-2a8 6 0 0 1 16 0v2 M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0'};
const icon=i=>`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[i]}"/></svg>`;
let paperId='',hint='',trial=false;
let me,tab='home',mode='detail',pages=[],title='',timer,busy=false,reading=false,reportId='',currentReport='',subject='数学';
const view=$('#view'),dialog=$('#modal');
let reviewDirty,screenVersion=0;
const sections={models:'模型管理',profile:'账号设置',manage:'管理后台',pilot:'逐题试用',batch:'逐题批阅',review:'识别核对',home:'新建批阅',history:'批阅记录',sample:'示例报告',wallet:'我的额度',admin:'兑换码管理',report:'批阅报告'};
async function api(path,body,retry=true,method='POST'){
  const headers=me?.user?{'X-Paper-User':String(me.user.id)}:{};
  const r=await fetch('/api/'+path,body===undefined?{headers}:{method,headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await r.json();
  if(data.accountChanged){
    modal('<h2>登录状态已变化</h2><p>请刷新页面并核对当前账号。刷新将清空浏览器中未保存的改动。</p><button class="primary" id="reload-account">刷新页面</button>');
    bind('#reload-account',()=>location.reload());
    throw Error(data.error);
  }
  if(r.status===428&&retry){await reauth();return api(path,body,false,method);}
  if(!r.ok)throw new Error(data.error||'请求失败');
  return data;
}
function toast(msg){clearTimeout(timer);$('#toast').textContent=msg;$('#toast').hidden=false;timer=setTimeout(()=>$('#toast').hidden=true,4200);}
function bind(sel,fn){all(sel).forEach(el=>el.onclick=()=>Promise.resolve().then(()=>fn(el)).catch(e=>toast(e.message)));}
dialog.addEventListener('close',()=>{if(!dialog.open)dialog.replaceChildren();});
function modal(content){dialog.innerHTML=`<button id="close" class="x" aria-label="关闭">×</button>${content}`;if(!dialog.open)dialog.showModal();$('#close').onclick=()=>dialog.close();}
const field=(label,name,type='text',params='')=>`<label>${label}<input type="${type}" name="${name}" required ${params}></label>`;
function form(sel,fn){const f=$(sel);f.onsubmit=async e=>{e.preventDefault();const btn=f.querySelector('button[type=submit]');btn.disabled=true;const err=f.querySelector('.error');err.textContent='';try{await fn(Object.fromEntries(new FormData(f)));}catch(e){err.textContent=e.message}finally{btn.disabled=false;}};}
function auth(signup=false,dest=tab){
  const approval=signup&&me.registration==='approval';
  const extra=signup?'<label>显示名称（可选）<input name="display" maxlength="30"></label>'+(me.registration==='invite'?field('邀请码','invite','text','maxlength="128" autocomplete="off"'):''):
    '<label class="tick"><input type="checkbox" name="remember">在此设备保持登录 30 天（仅普通用户）</label>';
  modal(`<h2>${signup?'注册普通账号':'登录知卷'}</h2><p>账号仅在本部署实例内有效。</p><form id="auth">${field('用户名','name','text','autocomplete="username" placeholder="3–32 位小写字母、数字或下划线"')}${field('密码','password','password',`minlength="12" autocomplete="${signup?'new':'current'}-password" placeholder="至少 12 位"`)}${extra}<p class="error"></p><button class="primary wide" type="submit">${approval?"提交审核":signup?'注册并登录':'登录'}</button></form>${signup?'':'<button id="forgot" class="link">忘记密码</button>'}${me.signup?`<button id="toggle" class="link">${signup?'已有账号，去登录':'新用户注册'}</button>`:''}`);
  bind('#forgot',()=>recover({modal,form,api,auth,toast}));bind('#toggle',()=>auth(!signup,dest));form('#auth',async b=>{await api(signup?'signup':'login',{...b,remember:!!b.remember});dialog.close();await go(dest);});}
function account(){if(reading||busy)return toast('请等待当前任务完成');if(!me.user)return auth();modal(`<h2>${esc(me.user.name)}</h2><p>${roleName(me.user.role)} · ${me.user.balance} 点可用</p><form id="password">${field('原密码','old','password','autocomplete="current-password"')}${field('新密码','next','password','minlength="12" autocomplete="new-password"')}<p class="error"></p><button type="submit">修改密码并重新登录</button></form><button class="link" id="exit">退出登录</button>`);
  bind('#exit',async()=>{await api('logout',{});location.reload()});form('#password',async b=>{await api('password',b);location.reload()});}
function shell(){const u=me.user;
  $('#rail').innerHTML=`<div class="logo"><i>${icon('mark')}</i><strong>${esc(me.site.site)}</strong><small>数学</small></div><small class="group">批阅工作台</small>${['home','review','history','sample'].map(menu).join('')}<small class="group">账号</small>${menu('wallet')}${u?menu('profile'):''}${isManager(u)?menu('manage')+menu('models')+menu('admin')+menu('pilot'):''}<div class="spacer"></div><div class="quota"><small>${me.quota?'可用额度':'站内点数'}${u?.reserved?' · 预留 '+u.reserved+' 点':''}</small><b>${me.quota?(u?u.balance:'—'):'已关闭'} <em>${me.quota?'点':''}</em></b><button data-tab="wallet">${me.redeem?'兑换额度':'查看流水'} ↗</button></div><button class="account" id="account">${icon('user')} ${u?esc(u.display):me.signup?'登录 / 注册':'登录'}<span>›</span></button>`;
  function menu(k){return `<button class="nav ${tab===k||k==='history'&&['batch','report'].includes(tab)?'active':''}" data-tab="${k}">${icon(k==='models'?'mark':k==='pilot'?'review':k==='manage'?'home':k==='profile'?'user':k)}${sections[k]}${k==='review'&&me.pending?`<em class="inbox-count">${me.pending}</em>`:''}</button>`;}
  $('#bar').innerHTML=`<span>工作台　 /　 <b>${sections[tab]}</b></span><span class="status ${me.online?'ok':''}">${me.online?'已配置云端批改':'本地预览 · 整页云端不可用'}</span>`;
  bind('[data-tab]',el=>go(el.dataset.tab));bind('#account',account);
}
async function go(k,rid,focus){if(busy||reading)return toast('请等待当前任务完成');if(reviewDirty?.()&&!confirm('离开将丢失未保存的核对改动，继续吗？'))return;
  const version=++screenVersion;
  const latest=await api('me');if(version!==screenVersion)return;
  me=latest;if(!me.site.batch)me.pilot=false;
  const ctx={api,view,me,esc,date,table,form,modal,bind,go,current:()=>version===screenVersion,heading,toast,account};
  if(me.setup)return setupScreen(ctx);
  if(me.user&&(me.user.status!=='active'||me.user.mustChange)){
    restricted(ctx);bind('#export',()=>sensitive(ctx,'export'));return;
  }
  if(!me.user&&!['home','sample'].includes(k))return auth(false,k);
  reviewDirty=null;tab=k;shell();window.scrollTo(0,0);document.title='知卷 · '+sections[k];view.innerHTML='';
  if(['manage','admin','pilot','models'].includes(k)&&!isManager(me.user))return go('home');
  if(k==='profile')return profile(ctx);
  if(k==='manage')return management(ctx,rid==='guide'&&me.user.role!=='owner'?'dashboard':rid);
  if(k==='models')return modelsPage(ctx,rid);
  if(k==='pilot')return pilotPage({view,heading,table,api,esc,date,bind,current:()=>version===screenVersion,go,toast});
  if(k==='batch')return batchProgress({api,view,current:()=>version===screenVersion,go,esc,table,date,heading},rid);
  if(k==='review'){
    if(typeof rid!=='string')return reviewInbox({...ctx,math,modeName,reviseBatch,original:(id,n)=>id===reportId&&currentReport?.[n-1]},rid);
    const current=()=>version===screenVersion;
    const dirty=await reviewScreen({view,api,esc,math,go,toast,lock:value=>busy=value,current},rid);
    if(current())reviewDirty=dirty;
    return;
  }
  if(k==='home')return home();if(k==='sample')return showReport(pointExample);if(k==='report'){
    const job=await api('report?rid='+encodeURIComponent(rid));
    if(ctx.current())showReport(job,undefined,focus);
    return;
  }
  if(k==='history')return history();if(k==='wallet')return wallet();if(k==='admin')return admin();}
const heading=(a,b,extra='')=>`<div class="between heading"><div><h1>${esc(a)}</h1><p>${esc(b)}</p></div>${extra}</div>`;
const types={answer:'学生答卷',question:'题目原卷',rubric:'答案或细则'};
const modeName=m=>({quick:'快速批改',detail:'详细批改',local:'本地选项核分',review:'识别核对练习'})[m];
function localForm(selected){
  if(!me.user)return auth();
  modal(`<h2>录入选择题</h2><p>${esc(selected.title)}</p><p>只填要核对的题，多选连写字母。空白跳过。仅在本站核分，无需上传图片，不扣点。</p><form id="manual"><div class="slots">${selected.slots.map(q=>`<label>${q.n} · ${q.multi?'多选':'单选'}<input name="${q.n}" maxlength="${q.multi?4:1}" pattern="[a-dA-D]+" autocomplete="off"></label>`).join('')}</div><p class="error"></p><button class="primary wide" type="submit">核分并保存报告</button></form>`);
  form('#manual',async values=>{
    const choices=Object.fromEntries(Object.entries(values).filter(([,v])=>v));
    if(!Object.keys(choices).length)throw Error('请至少填一道题');
    const rid=crypto.randomUUID();
    await api('local',{subject:'math',libraryRevision:me.libraryRevision,paperId:selected.id,mode:'local',rid,choices,title:title.trim()||selected.title});
    dialog.close();await go('report',rid);
  });
}
function referenceControls(){
  const box=$('#reference');
  if(subject!=='数学'||!me.papers?.length){box.innerHTML='';return;}
  const selected=me.papers.find(p=>p.id===paperId);
  box.innerHTML=`<div class="refrow"><label>评分参考<select id="paper"><option value="">通用批阅 · 陌生题</option>${me.papers.map(p=>`<option value="${esc(p.id)}" ${p.id===paperId?'selected':''}>${esc(p.title)}</option>`).join('')}</select></label>
    ${selected?`<div class="keyinfo"><b>${selected.size} 道原题</b><small>${selected.keys?`${selected.keys} 道选择题可核对答案`:'仅提供考点与方法参考'}</small></div>`:`<label>考点或题干片段 <small>选填</small><input id="hint" maxlength="120" value="${esc(hint)}" placeholder="例如　函数单调性与最值"></label>`}</div>
    <small class="refnote">${selected?'请保留原题号并附题干。解析只作参考，过程分以所附细则为准。':`已加载 ${me.papers.length} 套全国卷。原卷可在上方选择，陌生题可填考点检索方法。`}</small>${selected?.keys?'<button class="entry" id="entry">直接录入选择题　·　本地核分 0 点</button>':''}`;
  bind('#entry',()=>localForm(selected));
  $('#paper').onchange=e=>{paperId=e.target.value;hint='';referenceControls();};
  if($('#hint')){$('#hint').disabled=trial;$('#hint').oninput=e=>hint=e.target.value;}
}
function home(){
  if(!me.site.points)trial=false;
  if(paperId&&!me.papers.some(p=>p.id===paperId))paperId='';
  if(!me.site[mode])mode=me.site.quick?'quick':'detail';
  view.innerHTML=heading('新建批阅','先核对答卷页序，再选择批阅方式。','<button id="preview">'+icon('sample')+' 查看示例报告</button>')+`${me.site.maintenance?'<p class="source">维护中，暂不接受新批阅。</p>':''}${me.site.notice?'<p class="source">'+esc(me.site.notice)+'</p>':''}<div class="workspace"><div class="card"><div class="between"><h2>上传材料</h2><span class="muted" id="pagecount">${pages.length} / ${me.site.maxPages} 页</span></div><div class="fields"><label>科目<select id="subject">${['数学','语文','英语','物理','化学','生物','历史','政治','地理'].map(s=>`<option ${s===subject?'selected':''} value="${s}">${s}${s!=='数学'?' · 未支持该科目':''}</option>`).join('')}</select></label><label>批阅名称<input id="title" maxlength="70" value="${esc(title)}" placeholder="例如　函数专题练习"></label></div><div id="reference"></div><div id="uploadArea"></div></div><div class="side"><div class="card"><h2>批阅方式</h2><div id="modes"></div><div id="submitBox"></div></div><div class="help"><h3>怎样提高识别效果？</h3><ol><li>保留题号和完整推导，遮住姓名与考号。</li><li>答题卡没有题干时，请另附题目原卷。</li><li>上传给分细则可帮助判断过程分。</li><li>手写识别尚未验证。多选题容易漏读，建议直接录入。</li></ol></div></div></div>`;
  bind('#preview',()=>go('sample'));$('#title').oninput=e=>title=e.target.value;$('#subject').onchange=e=>{subject=e.target.value;home();};
  referenceControls();
  $('#uploadArea').innerHTML=subject!=='数学'?'<div class="empty"><h2>未支持该科目</h2><p>当前版本仅支持数学。切回数学可继续编辑。</p></div>':`<label class="drop" id="drop"><span class="upload">${icon('upload')}</span><b>将答卷拖到这里，或<span>选择文件</span></b><small>PDF、JPG、PNG、WebP　·　单文件最多 ${me.site.fileMB} MB</small><input type="file" multiple hidden id="files" accept=".pdf,.jpg,.jpeg,.png,.webp"></label><div id="list"></div><button class="entry" id="annotate" hidden>手动标注版面${me.pilot?' / 逐题批阅 · 试用':''}</button><div class="between add"><button data-add="question">＋ 添加试题</button><button data-add="rubric">＋ 添加答案或细则</button><small>选填</small></div><p class="note">上传前在浏览器本地转为清晰图像。只在提交批阅后发送页面，历史记录保留文字材料与批阅结果，不保存原图。</p>`;
  if(subject==='数学'){
    const input=$('#files');let type='answer';input.onchange=async()=>{const files=[...input.files];const kind=type;type='answer';input.value='';await readFiles(files,kind);};input.oncancel=()=>type='answer';
    bind('[data-add]',el=>{type=el.dataset.add;input.click()});const drop=$('#drop');drop.ondragover=e=>{e.preventDefault();drop.classList.add('over')};drop.ondragleave=()=>drop.classList.remove('over');drop.ondrop=e=>{e.preventDefault();drop.classList.remove('over');readFiles([...e.dataTransfer.files],'answer');};paintPages();
  }settings();}
function settings(){for(const control of all('#subject,#title,#paper,#hint,#entry'))control.disabled=busy||reading||control.id==='hint'&&trial;const unsupported=subject!=='数学';$('#modes').innerHTML=(unsupported||!me.site.points?'':`<label class="trial"><input type="checkbox" id="points" ${trial?'checked':''} ${busy||reading?'disabled':''}>按评分点批阅 <small>解答题试用</small></label><small class="trialhelp">${trial?'客观题只标待核，暂停考点检索。无有效得分退回点数。':'默认由模型整题估分。勾选后可查看逐点证据。'}</small>`)+['quick','detail'].filter(m=>me.site[m]).map(m=>`<button data-mode="${m}" class="choice ${mode===m?'chosen':''}"><div class="between"><b>${m==='quick'?'快速批改':'详细批改'}</b><strong>${me.costs[m]} 点</strong></div><p>${m==='quick'?(trial?'分数和失分点，可免费展开逐点证据':'小问得分、失分原因与订正建议'):(trial?'含逐点证据，另生成完整参考解法':'含快速批改、分步说明与参考解法')}</p></button>`).join('');
  if($('#points'))$('#points').onchange=e=>{trial=e.target.checked;settings()};
  bind('[data-mode]',el=>{if(!busy){mode=el.dataset.mode;settings()}});
  const need=me.costs[mode],low=me.user?.balance<need;
  $('#submitBox').innerHTML=`<div class="between estimate"><span>本次预计消耗</span><b>${need} 点</b></div><button class="primary wide" id="send" ${unsupported||reading||busy||me.site.maintenance||!me.site[mode]?'disabled':''}>${busy?'正在批阅，请勿关闭…':reading?'读取中…':unsupported?'未支持该科目':!me.site[mode]?'云端批阅已关闭':!me.user?'登录后批阅':!me.online?(me.user.role==='owner'?'配置云端批阅':'整页云端不可用'):low?(me.redeem?'前往兑换额度':'查看余额'):'提交批阅　→'}</button><small class="center">${!me.online?'可本地预览文件和示例报告':'批阅失败自动退回额度'}</small>`;
  bind('#send',async()=>{if(!me.user)return auth();if(!me.online){const latest=await api('me');if(!latest.online)return me.user.role==='owner'?go('manage','guide'):toast('请联系部署者检查模型管理中的分配和状态。');return go('home');}if(low)return go('wallet');if(!pages.some(p=>p.type==='answer'))return toast('请先添加学生答卷');
    const version=screenVersion,selection=mode,points=trial,count=pages.length;
    const offers=await api('model-offers?pages='+count);
    if(version!==screenVersion||mode!==selection||trial!==points||count!==pages.length||busy||reading)return;
    const q=offers[(trial?'points':'classic')+'-'+mode];
    if(!q.ready&&!q.alternate)return toast('该模式的模型暂不可用，或不支持本次图片数量。请联系管理员。');
    const choice=q.alternate?'<label class="tick"><input id="alt-model" type="checkbox" '+(!q.ready?'checked disabled':'')+'>手动改用备用配置 · '+esc(q.alternate.destinations.join('、'))+'</label><small>'+esc(costText(q.alternate.estimate))+'</small>':'';
    modal(`<h2>确认提交数学批阅</h2><div class="source">${q.ready?'默认接收方 · '+esc(q.destinations.join('、'))+'<p>'+esc(costText(q.estimate))+'</p>':'默认服务不可用，本次仅可选备用配置。'}${choice}</div><p>将把 ${pages.length} 页材料${trial?(paperId?'及所选卷名、匹配的已审核规则':''):paperId?'及所选卷的考点、方法和选择题评分提示':hint.trim()?'及匹配的考点和方法提示':''}发送给部署者配置的云端模型，本次预留 ${need} 点。${trial?`按评分点试用通常发起 ${mode==='detail'?4:3} 次模型请求。${mode==='detail'?'含额外生成参考解法。':''}客观题暂不出分，全批待核退回点数。`:''}请确认已遮挡个人信息，且有权使用这些材料。仅作学习参考。</p>${me.pilot&&!trial&&!paperId&&!hint.trim()?'<label class="compare-option"><input type="checkbox" id="pair-classic">作为逐题对照的整题基线</label><small>记录耗时、用量和页面指纹。提交后可另行确认逐题批阅，另计点数。管理员仅见汇总数据。</small>':''}<button class="primary" id="confirm">确认发送${need?'并预留点数':''}</button>`);bind('#confirm',()=>{const alt=!!$('#alt-model')?.checked;return submit(alt?q.alternate:q,alt);});});}
let comparison=null;
async function submit(offer,alternate){const compare=$('#pair-classic')?.checked===true;dialog.close();busy=true;settings();const rid=crypto.randomUUID();let dest='home';try{await api('mark',{consent:offer.consent,alternate,cost:me.costs[mode],subject:'math',compare,libraryRevision:me.libraryRevision,paperId,engine:trial?'points':'classic',hint:trial?'':hint.trim(),title:title.trim()||me.papers?.find(p=>p.id===paperId)?.title||'数学练习',pages:pages.map(({type,data})=>({type,data})),mode,rid});comparison=compare?{rid,pages,mode,title:title.trim()||'数学练习'}:null;dest='report';reportId=rid;currentReport=pages.filter(p=>p.type==='answer').map(p=>p.data);pages=[];title='';paperId='';hint='';}catch(e){toast(e.message+'　如遇断网，请先检查批阅记录。');}finally{busy=false;await go(dest,rid);}}
function annotate(pair=null,started=performance.now()){
  manualLayout(pair?.pages??pages,{modal,esc,check:me.pilot?manifest=>{
    confirmBatch({pages:manifest,mode:pair?.mode??mode,title:pair?.title||title.trim()||'数学练习',compareRid:pair?.rid},pair,started);
  }:null});
}
let sourcePages=new Map();
function confirmBatch(draft,pair=null,started=performance.now()){
  const images=new Map(sourcePages);
  for(const p of pair?.pages??pages)if(p.annotations)images.set(p.annotations.id,p.data);
  batchForm({modal,esc,math,api,images,started,back:draft.parent?()=>dialog.close():()=>annotate(pair,started),open:async(rid,manifest)=>{
    sourcePages=new Map(manifest.map(m=>[m.id,images.get(m.id)]));
    currentReport=manifest.map(m=>images.get(m.id));reportId=rid;
    if(pair)comparison=null;
    else{pages=pages.filter(p=>!sourcePages.has(p.annotations?.id));title='';}
    await go('batch',rid);
  }},draft);
}
async function reviseBatch(rid){
  const draft=await api('batch?edit=1&rid='+encodeURIComponent(rid));
  const extra=pages.filter(p=>p.annotations?.regions.length&&!draft.pages.some(m=>m.id===p.annotations.id));
  if(extra.length&&confirm('将新建批阅中已标注的 '+extra.length+' 页追加到本次修订？请核对题号与段序。'))draft.pages.push(...extra.map(p=>p.annotations));
  confirmBatch(draft);
}
function paintPages(){if(!$('#list'))return;
  $('#annotate').hidden=!pages.length;
  $('#annotate').onclick=()=>{if(!busy&&!reading)annotate()};$('#pagecount').textContent=`${pages.length} / ${me.site.maxPages} 页`;$('#list').innerHTML=pages.map((p,i)=>`<div class="file"><button class="thumb" data-page="${i}"><img src="${p.data}" alt="查看第 ${i+1} 页"></button><div><b>${esc(p.name)}</b><small>${types[p.type]} · 第 ${pages.slice(0,i+1).filter(x=>x.type===p.type).length} 页</small></div><button title="前移" data-up="${i}" ${i?'':'disabled'}>↑</button><button title="移除" data-del="${i}">×</button></div>`).join('');
  bind('[data-del]',el=>{if(!busy&&!reading){pages.splice(+el.dataset.del,1);paintPages();}});bind('[data-up]',el=>{if(!busy&&!reading){const i=+el.dataset.up;[pages[i-1],pages[i]]=[pages[i],pages[i-1]];paintPages();}});bind('[data-page]',el=>modal(`<img class="zoom" alt="原页预览" src="${pages[+el.dataset.page].data}">`));}
async function convertFiles(files,type,existing){
  const fresh=[];
  function pack(c,name){const data=c.toDataURL('image/jpeg',.9);if(data.length>4000000)throw Error('页面过大，请裁切或降低图片分辨率');fresh.push({data,name,type});c.width=0;c.height=0;}
  for(const f of files){const left=me.site.maxPages-existing.length-fresh.length;if(left<1||!f.size||f.size>me.site.fileMB*1024*1024)throw Error('最多 '+me.site.maxPages+' 页，单文件最多 '+me.site.fileMB+' MB');
    const c=document.createElement('canvas'),ctx=c.getContext('2d',{alpha:false});
    if(/\.pdf$/i.test(f.name)){
      const pdf=await import('/pdf/build/pdf.min.mjs');pdf.GlobalWorkerOptions.workerSrc='/pdf/build/pdf.worker.min.mjs';
      const load=pdf.getDocument({data:new Uint8Array(await f.arrayBuffer()),cMapUrl:'/pdf/cmaps/',cMapPacked:true,standardFontDataUrl:'/pdf/standard_fonts/',wasmUrl:'/pdf/wasm/',iccUrl:'/pdf/iccs/',isEvalSupported:false});
      try{const doc=await load.promise;if(doc.numPages>left)throw Error('PDF 页数超限，请拆分后再导入');for(let n=1;n<=doc.numPages;n++){
        const page=await doc.getPage(n),v=page.getViewport({scale:1}),viewport=page.getViewport({scale:me.site.pixels/Math.max(v.width,v.height)});c.width=Math.ceil(viewport.width);c.height=Math.ceil(viewport.height);await page.render({canvasContext:ctx,viewport}).promise;pack(c,f.name+' · '+n);page.cleanup();}}
      finally{await load.destroy();}
    }else if(/\.(png|jpe?g|webp)$/i.test(f.name)){
      const bitmap=await createImageBitmap(f);const scale=Math.min(1,me.site.pixels/Math.max(bitmap.width,bitmap.height));c.width=Math.max(1,Math.round(bitmap.width*scale));c.height=Math.max(1,Math.round(bitmap.height*scale));ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(bitmap,0,0,c.width,c.height);bitmap.close();pack(c,f.name);
    }else throw Error('仅支持 PDF、JPG、PNG、WebP');
  }
  if([...existing,...fresh].reduce((a,b)=>a+b.data.length,0)>23*1024**2)throw Error('图片合计过大，请拆分任务');
  return fresh;
}
async function readFiles(files,type){if(busy||reading||!files.length)return;reading=true;settings();
  try{pages.push(...await convertFiles(files,type,pages));paintPages();}
  catch(e){toast(/[\u4e00-\u9fff]/.test(e.message)?e.message:'未能读取文件，请检查格式、加密和完整性。');}finally{reading=false;settings();}}
const table=(headers,rows,empty='暂无记录')=>`<table><thead><tr>${headers.map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.length?rows.join(''):`<tr><td colspan="${headers.length}" class="center">${empty}</td></tr>`}</tbody></table>`;
const origins={attached:'所附细则',national:'全国卷解析',key:'答案核对',simulated:'模拟评分'};
const scoreLabel=x=>x.failure&&x.score===null?'<span class="tag warn">技术失败</span>':x.score===null?'<span class="tag warn">待核</span>':`<b class="${x.score<x.max?'loss':'gain'}">${x.score} / ${x.max}</b>`;
function pointDetails(x){
  if(!x.points?.length)return '';
  const rows=x.points.map(p=>{
    const first=x.firstError===p.id;
    const refs=p.evidence.map(ref=>`<div class="cite"><small>${ref.page?'答卷第 '+esc(ref.page)+' 页 · ':''}${esc(ref.line)}</small>${math(ref.quote)}</div>`).join('');
    return `<tr><td><b>${esc(p.id)}　${math(p.target)}</b>${first?'<span class="first">首错</span>':''}<small>${esc(origins[p.source]||'')}</small></td>
      <td>${scoreLabel(p)}</td><td>${refs||'—'}</td><td>${math(p.reason)}${p.condition?`<small>所选档位 · ${math(p.condition)}</small>`:''}${p.adjustment?`<small class="warn">${math(p.adjustment)}</small>`:''}</td></tr>`;
  });
  return `<section class="rubric"><h3>评分点明细${x.score===null?' · 待核，暂不计分':''}</h3>
    ${table(['评分点','得分','作答证据','判定与调整'],rows)}
    ${(x.caps||[]).map(c=>`<p class="warn">本题封顶 ${esc(c.limit)} 分 · ${math(c.reason)}</p>`).join('')}
    ${x.equivalent?`<p><b>等价方法　</b>${math(x.equivalent)}</p>`:''}
    ${x.advice?`<p><b>订正建议　</b>${math(x.advice)}</p>`:''}</section>`;
}
function showReport(j,detail=j.mode==='detail',focus){
  const r=j.result,demo=!j.rid,local=j.mode==='local',structured=!!r.pipeline||r.items.some(x=>x.points?.length);
  const done=r.items.filter(x=>x.score!==null),sum=key=>done.reduce((a,i)=>a+i[key],0);
  const summary=r.summary??{graded:done.length,pending:r.items.length-done.length,score:sum('score'),max:sum('max')};
  const original=!demo&&j.rid===reportId&&currentReport;
  const subtitle=[local?'全国卷解析':r.basis,modeName(j.mode),demo?'演示数据，未调用模型':date(j.ts)];
  if(j.models?.length)subtitle.push('模型配置 '+[...new Set(j.models.map(x=>x.model+' · v'+x.version))].join(' / '));
  if(r.batch)subtitle.push('预留 '+r.batch.held+' 点，结算 '+r.batch.charged+' 点');
  else if(!demo&&r.pipeline&&j.cost===0&&!summary.graded)subtitle.push('本批无有效得分，已退回点数');
  const controls=structured?`<div class="switcher"><button data-display="quick" aria-pressed="${!detail}">快批摘要</button><button data-display="detail" aria-pressed="${detail}">详批明细</button></div>`:'';
  const actions=`<div class="actions">${controls}${r.batch&&me.pilot?'<button id="revise-batch">修订或补页</button>':''}<button class="primary" id="print">${icon('print')} 导出 PDF</button></div>`;
  const note=structured?`<div class="viewnote"><span>${detail?'详批明细':'快批摘要'} · 共用同一份评分记录，切换不扣点</span>${j.mode==='quick'?'<span>快批未生成完整参考解法</span>':''}</div>`:'';
  const batch=r.batch,pair=j.comparison;
  const outcome={complete:'批阅结束',failed:'恢复后仍有技术失败',expired:'已过期',cancelled:'已主动结束'};
  const relink=batch?.pages?.every(p=>p.fingerprint)&&batch.pages.some((p,i)=>!original?.[i]);
  const warning=batch?`<p>${outcome[batch.end]} · 本次模型请求 ${batch.requests} 次${batch.tokens===null?'':' · '+batch.tokens+' tokens'}${batch.retried?' · 已恢复一次':''}。${batch.held&&!batch.charged?'预留已释放。':''}逐题评分仍在试用，请复核给分依据。</p>
    ${relink?'<button id="relink">重新关联原页</button><input hidden id="original-files" type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp"><small class="no-print"> 请按原顺序选择全部 '+batch.pages.length+' 页，仅在本机核对。</small>':''}
    ${batch.pending.length?'<p class="warn">待核题号　'+batch.pending.map(esc).join('、')+'</p>':''}
    ${batch.failed.length?'<p class="warn">技术失败或未完成　'+batch.failed.map(esc).join('、')+'。已判部分保留。</p>':''}
    ${batch.parent?'<p>修订原因　'+esc(batch.reason)+' <button id="prior-batch">查看上一版</button></p>':''}` :j.mode==='review'?`<p>${r.excluded.length?'已排除第 '+r.excluded.map(x=>esc(x.id)).join('、')+' 题。':''}核对修订仅用于本次自测。</p>`:local||demo?'':`<p class="warn">未经用户核对的转写 · ${structured?'按评分点批阅仍在试用，请复核过程分和首错。':'整题批阅由模型直接估分，请核对作答与分值。'}</p>`;
  const rows=r.items.map((x,i)=>`<tr${local?' id="item'+i+'"':''}><td>${local?esc(x.id):`<a href="#item${i}">${esc(x.id)}</a>`}</td><td>${local?esc(x.evidence):esc(x.page??'—')}</td><td>${scoreLabel(x)}</td><td>${math(x.reason)}${x.check?`<small class="checked ${x.score===null?'warn':'gain'}">${esc(x.check)}</small>`:''}</td></tr>`);
  const article=(x,i)=>{
    const pages=[...new Set([x.page,...(x.refs??[]).map(r=>r.page),...(x.points||[]).flatMap(p=>p.evidence.map(e=>e.page))].filter(n=>original?.[n-1]))];
    const links=pages.map(n=>`<button data-origin="${n-1}">查看${batch?'原页':'答卷'}第 ${n} 页</button>`).join(' ');
    const steps=!structured&&x.steps?.length?`<ul>${x.steps.map(s=>`<li>${math(s)}</li>`).join('')}</ul>`:'';
    const audit=r.audit?.find(a=>a.unitId===x.unitId);
    const source=[x.basis,x.source,audit?.state==='hold'?'用户保留待核':x.transcription].filter(Boolean).join(' · ');
    const locations=(x.refs??audit?.refs)?.map(ref=>`${({question:'题干',answer:'作答',shared:'共享材料',rubric:'细则'})[ref.role]}${ref.total>1?ref.part:''} P${ref.page}`).join(' · ');
    const materialHistory=(r.layoutChanges??[]).filter(c=>c.action==='material'&&audit?.materials?.some(m=>m.id===c.region));
    const revision=audit?.changes.map(c=>`<div class="audit-note">${esc(date(c.at))} · 用户修订${({answer:'作答',stem:'题干',max:'满分'})[c.field]}　${esc(c.from||'空')} → ${esc(c.to||'空')}</div>`).join('')||'';
    return `<article class="card" id="item${i}"><div class="between"><h2>第 ${esc(x.id)} 题</h2>${scoreLabel(x)}</div>
      ${source?`<small>${esc(source)}</small>`:''}${revision}
      ${batch?`<small class="trace">${x.reused?'复用上一版结果':'请求 '+x.attempts+' 次'} · ${Object.entries(x.versions).filter(([,v])=>v).map(([k,v])=>({question:'题干',answer:'作答',rule:'规则',judgment:'判定'})[k]+' '+esc(v.slice(0,8))).join(' · ')}</small>`:''}
      ${locations?`<p class="audit-note">${esc(locations)}</p>`:''}
      ${materialHistory.map(c=>`<p class="audit-note">共享材料修订　${esc(c.from)} → ${esc(c.to)}</p>`).join('')}
      <div class="compare"><div><small>${x.page?'作答摘录　/　第 '+esc(x.page)+' 页':'作答摘录'}</small><p class="excerpt">${x.blank||audit?.state==='blank'?'已确认未答':audit?.state==='hold'?esc(audit.answer||'未确认作答'):math(!x.page&&x.evidence===x.reason?'未定位到有效作答':x.evidence)}</p>${links}</div>
      <div><small>${x.failure?'技术中断':x.score===null?'待复核原因':'评分说明'}</small><p>${math(x.reason)}</p>${steps}</div></div>
      ${structured&&detail?pointDetails(x):''}
      ${(!structured||detail)&&x.solution?`<div class="solution"><b>参考解法　</b>${math(x.solution)}</div>`:''}</article>`;
  };
  view.innerHTML=heading(j.title,subtitle.join('　·　'),actions)+`<div class="card report">${note}<div class="between"><div><h2>答卷批阅与订正</h2><p>本批 ${r.items.length}${local?' 道已录入选择题':' 个计分项'}　·　已判 ${summary.graded} 项${summary.pending?'　·　待核 '+summary.pending+' 项，不计入得分和满分':''}</p></div><div class="score"><small>已判部分</small>${summary.graded?summary.score+' <em>/ '+summary.max+'</em>':summary.failed&&!summary.pending?'未出分':'待核'}</div></div>
  ${me.pilot&&j.rid&&j.rid===comparison?.rid?'<div class="pair-note no-print"><button id="pair-start">用同一批原页逐题对照</button><small>保留原批阅方式，单独确认费用。原页在刷新前可用。</small></div>':''}
  ${pair?`<div class="source">同页对照　两次均已判且满分相同 ${pair.both} 项，其中同分 ${pair.same} 项。仅整题列出 ${pair.oldOnly} 项，仅逐题列出 ${pair.newOnly} 项，满分不符 ${pair.fullMismatch} 项，含未判 ${pair.unscored} 项。请对照原卷核查差异。 <button id="pair-report">查看整题报告</button></div>`:''}
  ${j.review?.total?`<div class="between source no-print"><span>个人核对进度　${j.review.reviewed} / ${j.review.total}　·　不影响原评分</span><button id="to-review">${j.review.pending?'去核对 '+j.review.pending+' 题':'查看核对记录'}</button></div>`:''}
  ${warning}${r.source?`<div class="source">${esc(r.source)}</div>`:''}
  ${demo?`<p class="problem">设 ${math('$f(x)=x^2-4x+5$')}。（1）求顶点坐标。（2）求该函数在区间 ${math('$[0,3]$')} 上的最小值和最大值。</p>`:''}
  ${table(['题号',local?'作答':'答卷页','得分','评分依据'],rows)}
  ${r.tips.length?`<div class="help"><h3>优先订正</h3><ol>${r.tips.map(x=>`<li>${math(x)}</li>`).join('')}</ol></div>`:''}</div>
  ${local?'':r.items.map(article).join('')}<p class="note">知卷 · AI 辅助学习报告　|　仅供练习参考，请对照原卷核查识别结果、缺失小问与给分依据。</p>`;
  bind('#to-review',()=>go('review',{rid:j.rid,title:j.title,done:!j.review.pending}));
  if(focus){
    const item=document.getElementById('item'+focus.pos);
    if(item){
      const back=document.createElement('button');
      back.textContent='返回核对列表';
      back.className='link';
      back.onclick=()=>go('review',focus.state).catch(e=>toast(e.message));
      (local?item.lastElementChild:item).append(back);
      item.classList.add('inbox-focus');
      item.tabIndex=-1;item.focus({preventScroll:true});item.scrollIntoView({block:'center'});
    }
  }
  if(relink){
    bind('#relink',()=>$('#original-files').click());
    $('#original-files').onchange=async e=>{
      const files=[...e.target.files],version=screenVersion;e.target.value='';
      try{
        const images=await convertFiles(files,'answer',[]);
        const hashes=await Promise.all(images.map(p=>fingerprint(p.data)));
        if(hashes.length!==batch.pages.length||hashes.some((hash,i)=>hash!==batch.pages[i].fingerprint))throw Error('页面内容或顺序与提交时不一致，未关联');
        if(version!==screenVersion)return;
        reportId=j.rid;currentReport=images.map(p=>p.data);
        sourcePages=new Map(batch.pages.map((p,i)=>[p.id,currentReport[i]]));showReport(j,detail,focus);
      }catch(e){toast(e.message);}
    };
  }
  bind('#pair-report',()=>go('report',pair.rid));
  bind('#pair-start',()=>annotate(comparison));
  bind('#revise-batch',()=>reviseBatch(j.rid));bind('#prior-batch',()=>go('report',batch.parent));
  bind('[data-display]',el=>showReport(j,el.dataset.display==='detail',focus));
  bind('#print',()=>window.print());bind('[data-origin]',el=>modal(`<img class="zoom" alt="答卷原页" src="${original[el.dataset.origin]}">`));
}
async function history(){const rows=await api('history');if(tab!=='history')return;
  view.innerHTML=heading('批阅记录','显示最近 100 条任务入口，重新查看或导出不扣额度。')+`<div class="card">${table(['批阅名称','提交时间','模式','状态','操作'],rows.map(j=>`<tr><td>${esc(j.title)}</td><td>${date(j.ts)}</td><td>${modeName(j.mode)}</td><td>${{done:j.batch?(j.cost?'已结算':'已结束 · 0 点'):'已完成',running:'批阅中',failed:'已退回',grading:'逐题批阅中',partial:'待恢复'}[j.status]}</td><td>${j.status==='done'?`<button data-view="${j.rid}" class="link">查看</button>`:''}${['grading','partial'].includes(j.status)?`<button data-progress="${j.rid}" class="link">查看进度 / 继续</button>`:j.status!=='running'?`<button data-remove="${j.rid}" class="link">删除</button>`:''}</td></tr>`),'尚未提交批阅任务')}</div>`;
  bind('[data-progress]',el=>go('batch',el.dataset.progress));
  bind('[data-view]',el=>go('report',el.dataset.view));bind('[data-remove]',async el=>{if(confirm('删除将移除报告和关联的全部修订版，原额度流水会保留。继续删除？')){await api('delete',{rid:el.dataset.remove});if(comparison?.rid===el.dataset.remove)comparison=null;if(reportId===el.dataset.remove){reportId='';currentReport='';sourcePages.clear()}await go('history')}});}
async function wallet(){const [list,q]=await Promise.all([api('ledger'),api('v1/user/quota')]);if(tab!=='wallet')return;view.innerHTML=heading('我的额度','兑换码由本站管理员发放，每个码只能使用一次。')+`<div class="card wallet"><div><small>当前可用额度</small><div class="score">${q.balance} <em>点</em></div><p>到账 ${q.earned}　调整 ${q.adjusted}　预留 ${q.reserved}　消耗 ${q.spent}　·　${q.balanced?'账目一致':'请联系管理员核对'}</p><p>快速 ${me.costs.quick} 点　·　详细 ${me.costs.detail} 点　·　本地核分 0 点</p></div><form id="redeem">${field('兑换码','code','text','autocomplete="off" placeholder="输入或粘贴兑换码" maxlength="90"')}<p class="error"></p><button class="primary" type="submit">确认兑换</button></form></div><div class="card"><h2>额度流水</h2>${table(['时间','项目','点数变化'],list.map(r=>`<tr><td>${date(r.ts)}</td><td>${esc(r.kind)}</td><td>${r.delta>0?'+':''}${r.delta}</td></tr>`))}</div>`;
  if(!me.redeem){$('#redeem').textContent='管理员已关闭兑换';return;}
  form('#redeem',async b=>{const out=await api('redeem',b);await go('wallet');toast(`兑换成功，已增加 ${out.amount} 点。`)});}
async function admin(){const list=await api('codes');if(tab!=='admin')return;
  view.innerHTML=heading('兑换码管理','管理员可生成一次性兑换码。请将兑换码通过你选择的渠道单独发放。')+`<div class="card"><h2>生成兑换码</h2><form id="issue" class="issue">${field('批次名称','label','text','value="日常发放" maxlength="40"')}${field('每码额度（点）','amount','number','value="30" min="1" max="10000"')}${field('生成数量','count','number','value="1" min="1" max="50"')}${field('有效天数','days','number','value="30" min="1" max="365"')}<button class="primary" type="submit">生成一次性兑换码</button><span class="error"></span></form></div><div class="card"><h2>最近发放</h2>${table(['批次','尾号','额度','有效期至','状态','使用者','操作'],list.map(c=>{const state=c.used?'已兑换':c.revoked?'已撤销':c.expires<=Date.now()?'已过期':'未使用';return `<tr><td>${c.batch?'#'+c.batch:'旧版'}</td><td>··· ${esc(c.tail)}</td><td>${c.amount} 点</td><td>${date(c.expires)}</td><td>${state}</td><td>${esc(c.recipient||'—')}</td><td>${state==='未使用'?`<button data-revoke="${c.id}" class="link">撤销</button>`:'—'}</td></tr>`}))}</div>`;
  form('#issue',async data=>{const result=await api('issue',Object.fromEntries(Object.entries(data).map(([k,v])=>[k,k==='label'?v:Number(v)])));modal(`<h2>已生成 ${result.codes.length} 个兑换码</h2><p>完整兑换码只显示这一次，请在关闭前复制。</p><textarea readonly rows="6" id="codes">${esc(result.codes.join('\n'))}</textarea><button class="primary" id="copy">复制全部</button> <button id="csv">导出 CSV</button>`);bind('#csv',()=>download('codes.csv','code\r\n'+result.codes.join('\r\n'),'text/csv'));bind('#copy',async()=>{$('#codes').select();await navigator.clipboard.writeText($('#codes').value);$('#copy').textContent='已复制';});await go('admin');});
  bind('[data-revoke]',async el=>{if(confirm('确定撤销此兑换码？')){await api('revoke',{id:Number(el.dataset.revoke)});await go('admin')}});}
window.addEventListener('beforeunload',e=>{if(busy||reviewDirty?.()){e.preventDefault();e.returnValue=true;}});
const start=location.hash==='#manage'?'manage':'home';
if(start==='manage')window.history.replaceState(null,'','/');
go(start,start==='manage'?'guide':undefined).catch(e=>toast(e.message));

