import {example} from './example.js';
const $=s=>document.querySelector(s), all=s=>[...document.querySelectorAll(s)];
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const math=t=>String(t).split(/(\$[^$\n]+\$)/g).map((part,i)=>i%2?katex.renderToString(part.slice(1,-1),{throwOnError:false,trust:false,strict:'ignore',maxExpand:500,maxSize:15}):esc(part)).join('');
const date=t=>new Date(t).toLocaleString('zh-CN',{hour12:false});
const icons={mark:'M5 3h10l4 4v14H5z M14 3v5h5 M8 14l3 3 6-6',home:'M3 4h7v7H3z M14 4h7v4h-7z M3 15h7v5H3z M14 12h7v8h-7z',history:'M3 10a9 9 0 1 1 1 7 M3 4v6h6 M12 7v6l4 2',wallet:'M3 7h17v13H3z M3 7V5l14-2v4 M21 11h-6v5h6z',admin:'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4z M14 5v3m0 3v2m0 3v3',sample:'M4 3h12v4h4v14H4z M8 10h4m-4 4h8m-8 4h6',upload:'M12 16V3m-5 5 5-5 5 5 M4 15v5h16v-5',print:'M5 9V3h14v6 M5 17H2V9h20v8h-3 M5 14h14v7H5z',user:'M4 21v-2a8 6 0 0 1 16 0v2 M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0'};
const icon=i=>`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[i]}"/></svg>`;
let paperId='',hint='';
let me,tab='home',mode='detail',pages=[],title='',timer,busy=false,reading=false,reportId='',currentReport='',subject='数学';
const view=$('#view'),dialog=$('#modal');
const sections={home:'新建批阅',history:'批阅记录',sample:'示例报告',wallet:'我的额度',admin:'兑换码管理',report:'批阅报告'};
async function api(path,body){const r=await fetch('/api/'+path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await r.json();if(!r.ok)throw new Error(data.error||'请求失败');return data;}
function toast(msg){clearTimeout(timer);$('#toast').textContent=msg;$('#toast').hidden=false;timer=setTimeout(()=>$('#toast').hidden=true,4200);}
function bind(sel,fn){all(sel).forEach(el=>el.onclick=()=>Promise.resolve().then(()=>fn(el)).catch(e=>toast(e.message)));}
function modal(content){dialog.innerHTML=`<button id="close" class="x" aria-label="关闭">×</button>${content}`;if(!dialog.open)dialog.showModal();$('#close').onclick=()=>dialog.close();}
const field=(label,name,type='text',params='')=>`<label>${label}<input type="${type}" name="${name}" required ${params}></label>`;
function form(sel,fn){const f=$(sel);f.onsubmit=async e=>{e.preventDefault();const btn=f.querySelector('button[type=submit]');btn.disabled=true;const err=f.querySelector('.error');err.textContent='';try{await fn(Object.fromEntries(new FormData(f)));}catch(e){err.textContent=e.message}finally{btn.disabled=false;}};}
function auth(signup=false,dest=tab){modal(`<h2>${signup?'注册普通账号':'登录知卷'}</h2><p>账号仅在本部署实例内有效。</p><form id="auth">${field('用户名','name','text','autocomplete="username" placeholder="3–32 位小写字母、数字或下划线"')}${field('密码','password','password',`minlength="12" autocomplete="${signup?'new':'current'}-password" placeholder="至少 12 位"`)}<p class="error"></p><button class="primary wide" type="submit">${signup?'注册并登录':'登录'}</button></form>${me.signup?`<button id="toggle" class="link">${signup?'已有账号，去登录':'新用户注册'}</button>`:''}`);
  bind('#toggle',()=>auth(!signup,dest));form('#auth',async b=>{await api(signup?'signup':'login',b);dialog.close();await go(dest);});}
function account(){if(reading||busy)return toast('请等待当前任务完成');if(!me.user)return auth();modal(`<h2>${esc(me.user.name)}</h2><p>${me.user.role==='admin'?'管理员':'普通用户'} · ${me.user.balance} 点可用</p><form id="password">${field('原密码','old','password','autocomplete="current-password"')}${field('新密码','next','password','minlength="12" autocomplete="new-password"')}<p class="error"></p><button type="submit">修改密码并重新登录</button></form><button class="link" id="exit">退出登录</button>`);
  bind('#exit',async()=>{await api('logout',{});location.reload()});form('#password',async b=>{await api('password',b);location.reload()});}
function shell(){const u=me.user;
  $('#rail').innerHTML=`<div class="logo"><i>${icon('mark')}</i><strong>知卷</strong><small>数学</small></div><small class="group">批阅工作台</small>${['home','history','sample'].map(menu).join('')}<small class="group">账号</small>${menu('wallet')}${u?.role==='admin'?menu('admin'):''}<div class="spacer"></div><div class="quota"><small>可用额度</small><b>${u?u.balance:'—'} <em>点</em></b><button data-tab="wallet">兑换额度 ↗</button></div><button class="account" id="account">${icon('user')} ${u?esc(u.name):'登录 / 注册'}<span>›</span></button>`;
  function menu(k){return `<button class="nav ${tab===k||k==='history'&&tab==='report'?'active':''}" data-tab="${k}">${icon(k)}${sections[k]}</button>`;}
  $('#bar').innerHTML=`<span>工作台　 /　 <b>${sections[tab]}</b></span><span class="status ${me.online?'ok':''}">${me.online?'已配置云端批改':'本地预览 · 云端未配置'}</span>`;
  bind('[data-tab]',el=>go(el.dataset.tab));bind('#account',account);
}
async function go(k,rid){if(busy||reading)return toast('请等待当前任务完成');me=await api('me');if(!me.user&&!['home','sample'].includes(k))return auth(false,k);
  tab=k;shell();window.scrollTo(0,0);document.title='知卷 · '+sections[k];view.innerHTML='';
  if(k==='home')return home();if(k==='sample')return showReport(example);if(k==='report')return showReport(await api('report?rid='+encodeURIComponent(rid)));
  if(k==='history')return history();if(k==='wallet')return wallet();if(k==='admin')return admin();}
const heading=(a,b,extra='')=>`<div class="between heading"><div><h1>${esc(a)}</h1><p>${esc(b)}</p></div>${extra}</div>`;
const types={answer:'学生答卷',question:'题目原卷',rubric:'答案或细则'};
const modeName=m=>({quick:'快速批改',detail:'详细批改',local:'本地选项核分'})[m];
function localForm(selected){
  if(!me.user)return auth();
  modal(`<h2>录入选择题</h2><p>${esc(selected.title)}</p><p>只填要核对的题，多选连写字母。空白跳过。仅在本站核分，无需上传图片，不扣点。</p><form id="manual"><div class="slots">${selected.slots.map(q=>`<label>${q.n} · ${q.multi?'多选':'单选'}<input name="${q.n}" maxlength="${q.multi?4:1}" pattern="[a-dA-D]+" autocomplete="off"></label>`).join('')}</div><p class="error"></p><button class="primary wide" type="submit">核分并保存报告</button></form>`);
  form('#manual',async values=>{
    const choices=Object.fromEntries(Object.entries(values).filter(([,v])=>v));
    if(!Object.keys(choices).length)throw Error('请至少填一道题');
    const rid=crypto.randomUUID();
    await api('local',{subject:'math',paperId:selected.id,mode:'local',rid,choices,title:title.trim()||selected.title});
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
  if($('#hint'))$('#hint').oninput=e=>hint=e.target.value;
}
function home(){
  view.innerHTML=heading('新建批阅','先核对答卷页序，再选择批阅方式。','<button id="preview">'+icon('sample')+' 查看示例报告</button>')+`<div class="workspace"><div class="card"><div class="between"><h2>上传材料</h2><span class="muted" id="pagecount">${pages.length} / 8 页</span></div><div class="fields"><label>科目<select id="subject">${['数学','语文','英语','物理','化学','生物','历史','政治','地理'].map(s=>`<option ${s===subject?'selected':''} value="${s}">${s}${s!=='数学'?' · 未支持该科目':''}</option>`).join('')}</select></label><label>批阅名称<input id="title" maxlength="70" value="${esc(title)}" placeholder="例如　函数专题练习"></label></div><div id="reference"></div><div id="uploadArea"></div></div><div class="side"><div class="card"><h2>批阅方式</h2><div id="modes"></div><div id="submitBox"></div></div><div class="help"><h3>怎样提高识别效果？</h3><ol><li>保留题号和完整推导，遮住姓名与考号。</li><li>答题卡没有题干时，请另附题目原卷。</li><li>上传给分细则可帮助判断过程分。</li><li>手写识别尚未验证。多选题容易漏读，建议直接录入。</li></ol></div></div></div>`;
  bind('#preview',()=>go('sample'));$('#title').oninput=e=>title=e.target.value;$('#subject').onchange=e=>{subject=e.target.value;home();};
  referenceControls();
  $('#uploadArea').innerHTML=subject!=='数学'?'<div class="empty"><h2>未支持该科目</h2><p>当前版本仅支持数学。切回数学可继续编辑。</p></div>':`<label class="drop" id="drop"><span class="upload">${icon('upload')}</span><b>将答卷拖到这里，或<span>选择文件</span></b><small>PDF、JPG、PNG、WebP　·　单文件最多 20 MB</small><input type="file" multiple hidden id="files" accept=".pdf,.jpg,.jpeg,.png,.webp"></label><div id="list"></div><div class="between add"><button data-add="question">＋ 添加试题</button><button data-add="rubric">＋ 添加答案或细则</button><small>选填</small></div><p class="note">上传前在浏览器本地转为清晰图像。只在提交批阅后发送页面，历史记录仅保存文字报告。</p>`;
  if(subject==='数学'){
    const input=$('#files');let type='answer';input.onchange=async()=>{const files=[...input.files];const kind=type;type='answer';input.value='';await readFiles(files,kind);};input.oncancel=()=>type='answer';
    bind('[data-add]',el=>{type=el.dataset.add;input.click()});const drop=$('#drop');drop.ondragover=e=>{e.preventDefault();drop.classList.add('over')};drop.ondragleave=()=>drop.classList.remove('over');drop.ondrop=e=>{e.preventDefault();drop.classList.remove('over');readFiles([...e.dataTransfer.files],'answer');};paintPages();
  }settings();}
function settings(){for(const control of all('#subject,#title,#paper,#hint,#entry'))control.disabled=busy||reading;const unsupported=subject!=='数学';$('#modes').innerHTML=['quick','detail'].map(m=>`<button data-mode="${m}" class="choice ${mode===m?'chosen':''}"><div class="between"><b>${m==='quick'?'快速批改':'详细批改'}</b><strong>${me.costs[m]} 点</strong></div><p>${m==='quick'?'小问得分、失分原因与订正建议':'含快速批改、分步说明与参考解法'}</p></button>`).join('');
  bind('[data-mode]',el=>{if(!busy){mode=el.dataset.mode;settings()}});
  const need=me.costs[mode],low=me.user?.balance<need;
  $('#submitBox').innerHTML=`<div class="between estimate"><span>本次预计消耗</span><b>${need} 点</b></div><button class="primary wide" id="send" ${unsupported||reading||busy?'disabled':''}>${busy?'正在批阅，请勿关闭…':reading?'读取中…':unsupported?'未支持该科目':!me.user?'登录后批阅':!me.online?'云端尚未配置':low?'前往兑换额度':'提交批阅　→'}</button><small class="center">${!me.online?'可本地预览文件和示例报告':'批阅失败自动退回额度'}</small>`;
  bind('#send',()=>{if(!me.user)return auth();if(!me.online)return toast('请部署者在服务端配置视觉模型后重启。');if(low)return go('wallet');if(!pages.some(p=>p.type==='answer'))return toast('请先添加学生答卷');
    modal(`<h2>确认提交数学批阅</h2><p>将把 ${pages.length} 页材料${paperId?'及所选卷的考点、方法和选择题评分提示':hint.trim()?'及匹配的考点和方法提示':''}发送给部署者配置的云端模型，扣除 ${need} 点。请确认已遮挡个人信息，且有权使用这些材料。仅作学习参考。</p><button class="primary" id="confirm">确认发送并扣点</button>`);bind('#confirm',submit);});}
async function submit(){dialog.close();busy=true;settings();const rid=crypto.randomUUID();let dest='home';try{await api('mark',{subject:'math',paperId,hint:hint.trim(),title:title.trim()||me.papers?.find(p=>p.id===paperId)?.title||'数学练习',pages:pages.map(({type,data})=>({type,data})),mode,rid});dest='report';reportId=rid;currentReport=pages.filter(p=>p.type==='answer').map(p=>p.data);pages=[];title='';paperId='';hint='';}catch(e){toast(e.message+'　如遇断网，请先检查批阅记录。');}finally{busy=false;await go(dest,rid);}}
function paintPages(){if(!$('#list'))return;$('#pagecount').textContent=`${pages.length} / 8 页`;$('#list').innerHTML=pages.map((p,i)=>`<div class="file"><button class="thumb" data-page="${i}"><img src="${p.data}" alt="查看第 ${i+1} 页"></button><div><b>${esc(p.name)}</b><small>${types[p.type]} · 第 ${pages.slice(0,i+1).filter(x=>x.type===p.type).length} 页</small></div><button title="前移" data-up="${i}" ${i?'':'disabled'}>↑</button><button title="移除" data-del="${i}">×</button></div>`).join('');
  bind('[data-del]',el=>{if(!busy&&!reading){pages.splice(+el.dataset.del,1);paintPages();}});bind('[data-up]',el=>{if(!busy&&!reading){const i=+el.dataset.up;[pages[i-1],pages[i]]=[pages[i],pages[i-1]];paintPages();}});bind('[data-page]',el=>modal(`<img class="zoom" alt="原页预览" src="${pages[+el.dataset.page].data}">`));}
async function readFiles(files,type){if(busy||reading||!files.length)return;reading=true;settings();const fresh=[];
  function pack(c,name){const data=c.toDataURL('image/jpeg',.9);if(data.length>4000000)throw Error('页面过大，请裁切或降低图片分辨率');fresh.push({data,name,type});c.width=0;c.height=0;}
  try{for(const f of files){const left=8-pages.length-fresh.length;if(left<1||!f.size||f.size>20*1024*1024)throw Error('最多 8 页，单个文件应在 20 MB 以内');
    const c=document.createElement('canvas'),ctx=c.getContext('2d',{alpha:false});
    if(/\.pdf$/i.test(f.name)){
      const pdf=await import('/pdf/build/pdf.min.mjs');pdf.GlobalWorkerOptions.workerSrc='/pdf/build/pdf.worker.min.mjs';
      const load=pdf.getDocument({data:new Uint8Array(await f.arrayBuffer()),cMapUrl:'/pdf/cmaps/',cMapPacked:true,standardFontDataUrl:'/pdf/standard_fonts/',wasmUrl:'/pdf/wasm/',iccUrl:'/pdf/iccs/',isEvalSupported:false});
      try{const doc=await load.promise;if(doc.numPages>left)throw Error('PDF 页数超限，请先拆分到 8 页以内');for(let n=1;n<=doc.numPages;n++){
        const page=await doc.getPage(n),v=page.getViewport({scale:1}),viewport=page.getViewport({scale:2200/Math.max(v.width,v.height)});c.width=Math.ceil(viewport.width);c.height=Math.ceil(viewport.height);await page.render({canvasContext:ctx,viewport}).promise;pack(c,f.name+' · '+n);page.cleanup();}}
      finally{await load.destroy();}
    }else if(/\.(png|jpe?g|webp)$/i.test(f.name)){
      const bitmap=await createImageBitmap(f);const scale=Math.min(1,2200/Math.max(bitmap.width,bitmap.height));c.width=Math.max(1,Math.round(bitmap.width*scale));c.height=Math.max(1,Math.round(bitmap.height*scale));ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(bitmap,0,0,c.width,c.height);bitmap.close();pack(c,f.name);
    }else throw Error('仅支持 PDF、JPG、PNG、WebP');
  }if([...pages,...fresh].reduce((a,b)=>a+b.data.length,0)>23*1024**2)throw Error('图片合计过大，请拆分任务');pages.push(...fresh);paintPages();}
  catch(e){toast(/[\u4e00-\u9fff]/.test(e.message)?e.message:'未能读取文件，请检查格式、加密和完整性。');}finally{reading=false;settings();}}
const table=(headers,rows,empty='暂无记录')=>`<table><thead><tr>${headers.map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.length?rows.join(''):`<tr><td colspan="${headers.length}" class="center">${empty}</td></tr>`}</tbody></table>`;
function showReport(j){const r=j.result,demo=!j.rid,done=r.items.filter(x=>x.score!==null),sum=(items,key)=>items.reduce((a,i)=>a+i[key],0),pending=r.items.length-done.length;
  const original=!demo&&j.rid===reportId&&currentReport;
  const points=x=>x.score===null?'<span class="tag warn">待核</span>':`<b class="${x.score<x.max?'loss':'gain'}">${x.score} / ${x.max}</b>`;
  view.innerHTML=heading(j.title,`${j.mode==='local'?'全国卷解析':r.basis}　·　${modeName(j.mode)}　·　${demo?'演示数据，未调用模型':date(j.ts)}`,`<button class="primary" id="print">${icon('print')} 导出 PDF</button>`)+`<div class="card report"><div class="between"><div><h2>答卷批阅与订正</h2><p>${r.items.length}${j.mode==='local'?' 道已录入选择题':' 个已识别小问'}　·　${pending?pending+' 个待核，不计入已判满分':'全部已判'}　·　仅供练习参考</p></div><div class="score"><small>${pending?'已判部分':'参考得分'}</small>${done.length?sum(done,'score')+' <em>/ '+sum(done,'max')+'</em>':'待核'}</div></div>
  ${r.source?`<div class="source">${esc(r.source)}</div>`:''}
  ${demo?`<p class="problem">设 ${math('$f(x)=x^2-4x+5$')}。（1）求顶点坐标。（2）求该函数在区间 ${math('$[0,3]$')} 上的最小值和最大值。</p>`:''}
  ${table(['题号',j.mode==='local'?'作答':'答卷页','得分','评分依据'],r.items.map((x,i)=>`<tr><td>${j.mode==='local'?esc(x.id):`<a href="#item${i}">${esc(x.id)}</a>`}</td><td>${j.mode==='local'?esc(x.evidence):x.page}</td><td>${points(x)}</td><td>${math(x.reason)}${x.check?`<small class="checked ${x.score===null?'warn':'gain'}">${esc(x.check)}</small>`:''}</td></tr>`))}
  <div class="help"><h3>优先订正</h3><ol>${r.tips.map(x=>`<li>${math(x)}</li>`).join('')}</ol></div></div>
  ${j.mode==='local'?'':r.items.map((x,i)=>`<article class="card" id="item${i}"><div class="between"><h2>第 ${esc(x.id)} 题</h2>${points(x)}</div><div class="compare"><div><small>${x.page?'作答摘录　/　第 '+x.page+' 页':'录入选项'}</small><p>${math(x.evidence)}</p>${original?`<button data-origin="${x.page-1}">查看答卷原页</button>`:''}</div><div><small>${x.score===null?'待复核原因':'评分说明'}</small><p>${math(x.reason)}</p>${x.steps.length?`<ul>${x.steps.map(s=>`<li>${math(s)}</li>`).join('')}</ul>`:''}</div></div>${x.solution?`<div class="solution"><b>参考解法　</b>${math(x.solution)}</div>`:''}</article>`).join('')}<p class="note">知卷 · AI 辅助学习报告　|　请对照原卷核查识别结果、缺失小问与给分依据。</p>`;
  bind('#print',()=>window.print());bind('[data-origin]',el=>modal(`<img class="zoom" alt="答卷原页" src="${original[el.dataset.origin]}">`));}
async function history(){const rows=await api('history');if(tab!=='history')return;
  view.innerHTML=heading('批阅记录','显示最近 100 条任务入口，重新查看或导出不扣额度。')+`<div class="card">${table(['批阅名称','提交时间','模式','状态','操作'],rows.map(j=>`<tr><td>${esc(j.title)}</td><td>${date(j.ts)}</td><td>${j.mode==='quick'?'快速':'详细'}</td><td>${{done:'已完成',running:'批阅中',failed:'已退回'}[j.status]}</td><td>${j.status==='done'?`<button data-view="${j.rid}" class="link">查看</button>`:''}${j.status!=='running'?`<button data-remove="${j.rid}" class="link">删除</button>`:''}</td></tr>`),'尚未提交批阅任务')}</div>`;
  bind('[data-view]',el=>go('report',el.dataset.view));bind('[data-remove]',async el=>{if(confirm('删除后无法恢复报告，原额度流水会保留。继续删除？')){await api('delete',{rid:el.dataset.remove});if(reportId===el.dataset.remove){reportId='';currentReport=''}await go('history')}});}
async function wallet(){const list=await api('ledger');if(tab!=='wallet')return;view.innerHTML=heading('我的额度','兑换码由本站管理员发放，每个码只能使用一次。')+`<div class="card wallet"><div><small>当前可用额度</small><div class="score">${me.user.balance} <em>点</em></div><p>快速 1 点　·　详细 3 点　·　本地核分 0 点</p></div><form id="redeem">${field('兑换码','code','text','autocomplete="off" placeholder="输入或粘贴兑换码" maxlength="90"')}<p class="error"></p><button class="primary" type="submit">确认兑换</button></form></div><div class="card"><h2>额度流水</h2>${table(['时间','项目','点数变化'],list.map(r=>`<tr><td>${date(r.ts)}</td><td>${esc(r.kind)}</td><td>${r.delta>0?'+':''}${r.delta}</td></tr>`))}</div>`;
  form('#redeem',async b=>{const out=await api('redeem',b);await go('wallet');toast(`兑换成功，已增加 ${out.amount} 点。`)});}
async function admin(){const list=await api('codes');if(tab!=='admin')return;
  view.innerHTML=heading('兑换码管理','管理员可生成一次性兑换码。请将兑换码通过你选择的渠道单独发放。')+`<div class="card"><h2>生成兑换码</h2><form id="issue" class="issue">${field('每码额度（点）','amount','number','value="30" min="1" max="10000"')}${field('生成数量','count','number','value="1" min="1" max="50"')}${field('有效天数','days','number','value="30" min="1" max="365"')}<button class="primary" type="submit">生成一次性兑换码</button><span class="error"></span></form></div><div class="card"><h2>最近发放</h2>${table(['尾号','额度','有效期至','状态','使用者','操作'],list.map(c=>{const state=c.used?'已兑换':c.revoked?'已撤销':c.expires<=Date.now()?'已过期':'未使用';return `<tr><td>··· ${esc(c.tail)}</td><td>${c.amount} 点</td><td>${date(c.expires)}</td><td>${state}</td><td>${esc(c.recipient||'—')}</td><td>${state==='未使用'?`<button data-revoke="${c.id}" class="link">撤销</button>`:'—'}</td></tr>`}))}</div>`;
  form('#issue',async data=>{const result=await api('issue',Object.fromEntries(Object.entries(data).map(([k,v])=>[k,Number(v)])));modal(`<h2>已生成 ${result.codes.length} 个兑换码</h2><p>完整兑换码只显示这一次，请在关闭前复制。</p><textarea readonly rows="6" id="codes">${esc(result.codes.join('\n'))}</textarea><button class="primary" id="copy">复制全部</button>`);bind('#copy',async()=>{$('#codes').select();await navigator.clipboard.writeText($('#codes').value);$('#copy').textContent='已复制';});await go('admin');});
  bind('[data-revoke]',async el=>{if(confirm('确定撤销此兑换码？')){await api('revoke',{id:Number(el.dataset.revoke)});await go('admin')}});}
window.addEventListener('beforeunload',e=>{if(busy){e.preventDefault();e.returnValue=true;}});
go('home').catch(e=>toast(e.message));

