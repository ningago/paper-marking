import {deploymentPage} from './deployment.js';
import {libraries} from './libraries.js';
const $=s=>document.querySelector(s);
const roles={owner:'超级管理员',admin:'管理员',user:'普通用户'};
const statuses={active:'正常',pending:'待审核',disabled:'已禁用',rejected:'已拒绝',closing:'待注销'};
const modes={personal:'个人使用',teaching:'私有教学',open:'开放平台'};
const registrations={closed:'关闭注册',invite:'邀请码注册',approval:'管理员审核',open:'开放注册'};
const opts=(choices,value)=>Object.entries(choices).map(([k,v])=>`<option value="${k}" ${k===value?'selected':''}>${v}</option>`).join('');
const numeric=(name,label,value,min=0,max=10000)=>`<label>${label}<input required type="number" name="${name}" value="${value}" min="${min}" max="${max}"></label>`;
const tick=(name,label,on=false)=>`<label class="tick"><input type="checkbox" name="${name}" ${on?'checked':''}>${label}</label>`;
const submit=title=>`<p class="error" role="alert"></p><button type="submit" class="primary">${title}</button>`;
const codeField=`<label>一次性恢复凭证<input name="code" required maxlength="128" autocomplete="off"></label>`;
const password=(name,title='新密码')=>`<label>${title}<input type="password" required name="${name}" minlength="12" maxlength="128" autocomplete="new-password" placeholder="12 至 128 位"></label>`;
const loginField=`<label>用户名<input required name="name" minlength="3" maxlength="32" pattern="[a-z0-9_]{3,32}" autocomplete="username" placeholder="小写字母、数字或下划线"></label>`;
const note=`<p class="note">只在此设备上保存下载的资料。请勿共享密码或恢复凭证。</p>`;
export const roleName=role=>roles[role];
export const isManager=u=>['owner','admin'].includes(u?.role);
export function download(name,content,type='application/json'){
  const href=URL.createObjectURL(new Blob([content],{type}));
  const a=document.createElement('a');a.href=href;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(href),3000);
}
export function reauth(){
  const d=document.createElement('dialog');document.body.append(d);
  d.innerHTML=`<form><h2>验证管理员身份</h2><p>本次验证在当前设备上有效 10 分钟。</p><label>登录密码<input type="password" required autocomplete="current-password"></label>${submit('验证并继续')} <button type="button">取消</button></form>`;
  return new Promise((resolve,reject)=>{
    d.onclose=()=>{d.remove();if(d.returnValue!=='ok')reject(Error('已取消验证'));};
    d.querySelector('[type=button]').onclick=()=>d.close();
    d.querySelector('form').onsubmit=async e=>{
      e.preventDefault();
      try{
        const r=await fetch('/api/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:d.querySelector('input').value})});
        if(!r.ok)throw Error((await r.json()).error);
        d.close('ok');resolve();
      }catch(err){d.querySelector('.error').textContent=err.message;}
    };
    d.showModal();
  });
}
export function recover({modal,form,api,auth,toast}){
  modal(`<h2>找回密码</h2><p>请联系管理员核实身份并领取 15 分钟有效的一次性凭证。超级管理员请在本机停服后选择控制台的「重设管理员密码」，源码版运行 reset-admin.cmd。</p>
    <form id="recover">${loginField}${codeField}${password('next')}${password('repeat','确认新密码')}${submit('设置新密码')}</form>`);
  form('#recover',async b=>{
    if(b.next!==b.repeat)throw Error('两次密码不一致');
    await api('reset',b);auth();toast('密码已更新，请重新登录');
  });
}

function policyFields(p){
  return `<div class="u-grid"><label>部署方式<select name="mode">${opts(modes,p.mode)}</select></label>
    <label>注册政策<select name="registration">${opts(registrations,p.registration)}</select></label>
    ${tick('quota','启用站内点数',p.quota)}${tick('redeem','允许兑换',p.redeem)}
    ${numeric('quick','快速批阅 · 点',p.quick)}${numeric('detail','详细批阅 · 点',p.detail)}
    ${numeric('bonus','注册赠送 · 点',p.bonus)}${numeric('parallel','单账号并发上限',p.parallel,1,3)}
    ${numeric('dailyJobs','每日快批与详批次数',p.dailyJobs)+numeric('dailyPoints','每日消耗上限 · 点',p.dailyPoints)+
      numeric('loginDays','登录记录保留天数',p.loginDays,1,3650)+numeric('auditDays','管理日志保留天数',p.auditDays,1,3650)+
      numeric('usageDays','用量记录保留天数',p.usageDays,1,3650)+numeric('reportDays','历史报告保留天数',p.reportDays,0,3650)}
    </div><p>关闭点数后云端仍会计费。个人模式关闭新注册。每日上限填 0 表示不限，报告保留天数填 0 表示不自动删除。</p>`;
}
function wirePolicy(locked){
  const mode=$('[name=mode]'),registration=$('[name=registration]');
  mode.onchange=()=>{if(locked)return;registration.value={personal:'closed',teaching:'invite',open:'open'}[mode.value];registration.disabled=mode.value==='personal';};
  if(locked)registration.value='closed';
  registration.disabled=locked||mode.value==='personal';
}
function policyData(f){
  const data={};
  for(const el of f.querySelectorAll('.u-grid input,.u-grid select'))data[el.name]=el.type==='checkbox'?el.checked:el.type==='number'?Number(el.value):el.value;
  return data;
}
export function setupScreen({view,form,api,me}){
  $('#rail').innerHTML='<div class="logo"><strong>知卷</strong><small>数学</small></div><div class="setup-steps"><b>01　验证本机</b><b>02　创建管理员</b><b>03　选择使用方式</b><b>04　接入模型或离线使用</b></div>';
  $('#bar').innerHTML='<b>首次部署</b><small>v1.3.8</small>';
  if(!me.localSetup){
    view.innerHTML='<section class="card account-form"><h1>等待部署者完成初始化</h1><p>请在服务器本机先完成设置，或在首次启动前配置 ADMIN_PASSWORD 并重启服务。公开地址无法创建超级管理员。</p></section>';
    return;
  }
  const p={mode:'personal',registration:'closed',quick:1,detail:3,parallel:3,bonus:0,quota:false,redeem:false};
  view.innerHTML=`<form id="setup" class="card account-form"><h1>设置你的知卷工作台</h1><small>服务与数据库已启动 · 无需编辑配置文件</small><p>请从本机启动窗口复制验证码。验证码 10 分钟有效，过期后重启服务。</p>
    <label>初始化验证码<input name="code" required maxlength="40" autocomplete="off" autofocus></label>
    <div class="u-pair"><label>超级管理员用户名<input required name="name" value="admin" pattern="[a-z0-9_]{3,32}" autocomplete="username"></label>
    <label>显示名称<input name="display" value="系统管理员" maxlength="30"></label>${password('password','登录密码')}${password('repeat','确认密码')}</div>
    <div class="source">${me.online?'已读取开发者的模型配置，初始化不调用云端。':'下一步可在网页填写接口、密钥和模型名称，也可直接离线试用。'}</div>
    <h2>使用方式与额度</h2>${me.registrationLocked?'<p>当前环境变量 ALLOW_SIGNUP=false 已锁定关闭注册。</p>':''}
    <div class="u-grid"><label>使用方式<select name="mode">${opts(modes,p.mode)}</select></label><label>注册政策<select name="registration">${opts(registrations,p.registration)}</select></label></div>
    <details><summary>高级设置 · 站内点数和并发限制</summary>
      <div class="u-grid">${tick('quota','启用站内点数')}${tick('redeem','允许兑换')}${numeric('quick','快批 · 点',1)}${numeric('detail','详批 · 点',3)}${numeric('bonus','注册赠送 · 点',0)}${numeric('parallel','并发上限',3,1,3)}</div></details>
    <small id="mode-note">个人使用默认关闭注册和站内点数，云端 API 费用由你承担。</small>${submit('创建管理员，继续部署 →')}</form>`;
  wirePolicy(me.registrationLocked);
  $('[name=mode]').addEventListener('change',e=>{
    $('#mode-note').textContent=e.target.value==='personal'?'个人使用默认关闭注册和站内点数，云端 API 费用由你承担。':'教学和开放平台默认启用站内点数。管理员也需在用户管理中分配点数。';
    for(const name of ['quota','redeem'])$('#setup [name='+name+']').checked=e.target.value!=='personal';
  });
  form('#setup',async b=>{
    if(b.password!==b.repeat)throw Error('两次密码不一致');
    await api('setup',{name:b.name,display:b.display,password:b.password,code:b.code.trim(),...policyData($('#setup'))});
    history.replaceState(null,'','/#manage');location.reload();
  });
}
export function restricted({view,me,api,form,bind,date,esc}){
  const u=me.user;
  $('#rail').innerHTML='<div class="logo"><strong>知卷</strong><small>数学</small></div>';
  $('#bar').textContent='账号设置';
  const body=u.status==='pending'?'注册申请正在等待审核。审核通过后请重新登录。':u.status==='closing'?
    `账号将在 ${date(u.deleteAt)} 后清理。<p><button id="cancel-close">撤销注销</button> <button id="export">导出个人数据</button></p>`:
    `首次使用临时密码，请先设置自己的密码。<form id="force">${password('old','临时密码')}${password('next')}${password('repeat','确认新密码')}${submit('修改并重新登录')}</form>`;
  view.innerHTML=`<section class="card account-form"><h2>${esc(u.name)}</h2><p>${body}</p><button class="link" id="exit">退出登录</button></section>`;
  if($('#force'))form('#force',async b=>{if(b.next!==b.repeat)throw Error('两次密码不一致');await api('password',b);location.reload();});
  bind('#exit',async()=>{await api('logout',{});location.reload();});
  bind('#cancel-close',async()=>{await api('v1/user/cancel-deactivation',{});location.reload();});
}
export function sensitive({modal,form,api},action){
  const close=action==='deactivate';
  modal(`<h2>${close?'申请注销':'导出个人数据'}</h2><p>${close?'正在进行的任务将结束并释放预留，全部设备退出。7 天内可重新登录撤销，之后将删除报告、清除个人资料，保留必要的额度与审计记录。':'下载的 JSON 包含个人资料、额度流水、登录记录和批阅报告。'}</p>
    <form id="sensitive"><label>登录密码<input required type="password" autocomplete="current-password" name="password"></label>${submit(close?'确认申请注销':'验证并下载')}</form>`);
  form('#sensitive',async b=>{
    const out=await api('v1/user/'+action,b);
    if(close)return location.reload();
    download('paper-marking-export.json',JSON.stringify(out,null,2));$('#modal').close();
  });
}
export async function profile(ctx){
  const {api,view,heading,table,esc,me,form,bind,date,toast,go,current,account}=ctx;
  const devices=await api('sessions');if(!current())return;
  const u=me.user;
  view.innerHTML=heading('账号设置',`${roles[u.role]}　·　UID ${u.id}　·　${u.name}`)+`
  <section class="card"><h2>个人资料</h2><form id="profile" class="u-bar"><label>显示名称<input required maxlength="30" name="display" value="${esc(u.display)}"></label>${submit('保存')}</form>
  <p>${me.pilot?'已开通逐题试用':'逐题试用未开放'}　·　已预留 ${u.reserved} 点</p></section>
  <section class="card"><div class="between"><h2>登录设备</h2><button id="edit-password">修改密码</button></div>
    ${table(['设备','登录时间','最近活动','到期时间','操作'],devices.map(x=>`<tr><td>${esc(x.device)}</td><td>${x.created?date(x.created):'—'}</td><td>${x.seen?date(x.seen):'—'}</td><td>${date(x.expires)}</td><td>${x.current?'当前设备':`<button data-off="${x.sid}">退出</button>`}</td></tr>`))}
    <button class="link" id="exit-all">退出全部设备</button></section>
  <section class="card"><h2>个人数据</h2>${note}<div class="u-bar"><button id="export">导出个人数据</button>${u.role==='user'?'<button id="deactivate" class="loss">注销账号</button>':''}</div></section>`;
  form('#profile',async b=>{await api('v1/user/profile',b);await go('profile');toast('显示名称已保存');});
  bind('[data-off]',async el=>{await api('v1/user/disconnect',{sid:el.dataset.off});await go('profile');});
  bind('#exit-all',async()=>{if(confirm('退出所有已登录的设备？')){await api('logout-all',{});location.reload();}});
  bind('#edit-password',account);bind('#export',()=>sensitive(ctx,'export'));bind('#deactivate',()=>sensitive(ctx,'deactivate'));
}

export async function management(ctx,section='dashboard'){
  const {api,view,me,esc,date,table,form,modal,bind,go,current,heading,toast}=ctx;
  const owner=me.user.role==='owner';
  const tabs={...(owner?{guide:'部署向导'}:{}),dashboard:'数据概览',users:'用户管理',invitations:'邀请码','code-batches':'兑换批次',ledger:'额度流水',audit:'操作日志',...(owner?{library:'知识库',settings:'系统设置',ops:'运行维护'}:{})};
  const [name,search='']=section.split('?');
  const query=new URLSearchParams(search);
  const deploy=['guide','ops','settings'].includes(name);
  const data=await api('v1/admin/'+(deploy?'deploy?'+search:section));if(!current())return;
  const send=b=>api('v1/admin/manage',b);
  const refresh=async()=>{if($('#modal').open)$('#modal').close();await go('manage',section);};
  const manage=async b=>{await send(b);await refresh();};
  const showCode=(title,code)=>modal(`<h2>${title}</h2><p>完整凭证仅显示一次，请私下交付给指定用户。</p><input readonly value="${esc(code)}" aria-label="一次性凭证">`);
  const rows=(list,fields)=>list.map(x=>'<tr>'+fields.map(f=>'<td>'+esc(typeof f==='string'?x[f]:f(x))+'</td>').join('')+'</tr>');
  const stats=pairs=>`<div class="stats">${pairs.map(([k,v])=>`<div><small>${k}</small><strong>${esc(v)}</strong></div>`).join('')}</div>`;
  view.innerHTML=heading('管理后台',roles[me.user.role]+' · '+tabs[name],'<button id="refresh-users">刷新</button>')+
    `<div class="u-tabs">${Object.entries(tabs).map(([k,v])=>`<button data-manage="${k}" aria-pressed="${k===name}">${v}</button>`).join('')}</div><div class="admin-content"></div>`;
  bind('[data-manage]',el=>go('manage',el.dataset.manage));bind('#refresh-users',refresh);
  const content=$('.admin-content');
  if(name==='library')return libraries({...ctx,content,data,refresh,download,submit});
  if(deploy){
    deploymentPage({...ctx,content,data,refresh,name,tick,numeric,submit,stats});
    if(name!=='settings')return;
  }
  if(name==='dashboard'){
    const max=Math.max(1,...data.tasks.map(x=>x.n));
    const today=new Date().toLocaleDateString('sv-SE');
    content.innerHTML=stats([['账号总数',data.users],['今日活动会话账号',data.active],['待审核',data.pending],['账目不平账号',data.mismatch]])+
      `<section class="card"><div class="between"><h2>近 30 天批阅量</h2><button data-pending>处理注册申请</button></div>
      ${table(['日期','任务量','快批','详批','失败','消耗点数'],data.tasks.map(x=>`<tr><td>${x.date===today?'今天':x.date}</td><td><div class="u-trend"><i style="width:${x.n/max*80}%"></i> ${x.n}</div></td><td>${x.quick}</td><td>${x.detail}</td><td>${x.failed}</td><td>${x.points}</td></tr>`))}
      <small>按提交日期汇总，含本地任务。历史报告删除后仍保留任务次数。</small></section>
      <section class="card"><h2>近 30 天模型调用</h2>${table(['日期','请求数','已知 tokens','账单覆盖','已知金额','单位'],rows(data.usage,['date','n',x=>x.tokens??'—',x=>x.known+' / '+x.n,x=>x.amount==null?'未知':Number(x.amount.toFixed(8)),x=>x.unit||'未知']))}
      <p>仅汇总升级后记录的请求，未知费用请查供应商账单。</p></section>`;
    bind('[data-pending]',()=>go('manage','users?status=pending'));
  }
  if(name==='users'){
    const filter=query.get('status')||'',term=query.get('q')||'';
    content.innerHTML=`<section class="card"><form class="u-bar" id="filter-users"><input aria-label="搜索" name="q" placeholder="搜索用户名或显示名称" value="${esc(term)}"><select name="status">${opts({'':'所有状态',...statuses},filter)}</select><select name="sort">${opts({id:'最新账号',name:'按用户名',balance:'按余额',last:'最近登录'},query.get('sort')||'id')}</select><button>查询</button></form>
      <div class="between u-toolbar"><h2>共 ${data.total} 个账号</h2><div><button id="bulk">批量调整额度</button> <button class="primary" id="add-user">新建账号</button></div></div>
      ${table(['选择','账号 / UID','角色','状态','可用 / 预留','试用资格','操作'],data.rows.map(u=>`<tr><td><input type="checkbox" data-pick-user="${u.id}" aria-label="选择 ${esc(u.name)}" ${u.status==='active'?'':'disabled'}></td><td>${esc(u.display)}<small>${esc(u.name)} · ${u.id}</small></td><td>${roles[u.role]}</td><td>${statuses[u.status]}</td><td>${u.balance} / ${u.reserved}</td><td>${u.pilot||isManager(u)?'已开通':'—'}</td><td><button class="link" data-user="${u.id}">管理</button></td></tr>`))}
      <div class="u-bar"><button data-page-no="${data.page-1}" ${data.page<=1?'disabled':''}>上一页</button>第 ${data.page} 页<button data-page-no="${data.page+1}" ${data.page*25>=data.total?'disabled':''}>下一页</button></div></section>`;
    $('#filter-users').onsubmit=e=>{e.preventDefault();go('manage','users?'+new URLSearchParams(new FormData(e.target)));};
    bind('[data-page-no]',el=>{query.set('page',el.dataset.pageNo);return go('manage','users?'+query);});
    bind('#add-user',()=>{
      modal(`<h2>新建账号</h2><p>首次登录需修改临时密码。</p><form id="create-user">${loginField}<label>显示名称<input name="display" maxlength="30"></label>${password('password','临时密码')}
        <label>角色<select name="role">${opts(owner?{user:'普通用户',admin:'管理员'}:{user:'普通用户'},'user')}</select></label>${submit('创建账号')}</form>`);
      form('#create-user',b=>manage({...b,op:'create'}));
    });
    function adjust(ids){
      if(!ids.length)return toast('请先选择账号');
      const ref=crypto.randomUUID();
      modal(`<h2>调整 ${ids.length} 个账号的额度</h2><p>每人增加正数或扣减负数。预留点数不会被扣减。</p>
        <form id="quota-adjust">${numeric('delta','每人调整点数',10,-10000)}<label>调整原因<input name="reason" maxlength="120" required></label>${submit('确认调整')}</form>`);
      form('#quota-adjust',b=>{if(confirm(`确认调整 ${ids.length} 个账号，每人 ${b.delta} 点？`))return manage({op:'adjust',ref,ids,delta:Number(b.delta),reason:b.reason});});
    }
    bind('#bulk',()=>adjust([...document.querySelectorAll('[data-pick-user]:checked')].map(x=>Number(x.dataset.pickUser))));
    bind('[data-user]',async el=>{
      const id=Number(el.dataset.user),info=await api('v1/admin/detail?id='+id);
      const u={...info.user,pilot:data.rows.find(x=>x.id===id).pilot};
      if(!current())return;
      const actions=[];
      if(u.status==='active')actions.push(['adjust','调整额度']);
      if(u.role!=='owner'){
        if(u.status==='pending')actions.push(['approve','通过审核'],['reject','拒绝申请']);
        if(u.status==='disabled')actions.push(['enable','恢复账号']);
        if(u.status==='active'){
          actions.push(['reset','生成恢复凭证'],['logout','强制退出'],['disable','禁用账号']);
          if(u.role==='user')actions.push(['pilot',u.pilot?'撤销试用':'开通试用']);
          if(owner)actions.push(['role',u.role==='user'?'设为管理员':'改为普通用户']);
        }
      }
      modal(`<div class="user-detail"><h2>${esc(u.display)} · ${esc(u.name)}</h2>
        <p>${roles[u.role]}　${statuses[u.status]}　UID ${id}　提交 ${info.jobs} 次</p><p>注册 ${u.created?date(u.created):'旧版账号'}　上次登录 ${u.lastLogin?date(u.lastLogin):'暂无'}</p>
        ${stats([['可用',u.balance],['预留',u.reserved],['已消耗',info.quota.spent],['对账',info.quota.balanced?'一致':'异常']])}
        <div class="u-bar">${actions.map(([op,label])=>`<button data-action="${op}">${label}</button>`).join('')}</div>
        ${table(['调用','已知费用','单位'],rows(info.usage,['n',x=>x.amount??'未知',x=>x.unit||'未知']))}
        ${table(['最近流水','项目','点数'],rows(info.ledger,[x=>date(x.ts),'kind','delta']))}</div>`);
      bind('[data-action]',async button=>{
        const op=button.dataset.action;
        if(op==='adjust')return adjust([id]);
        const reason=op==='disable'?prompt('请输入禁用原因。正在进行的批阅会结束并退回预留。'):undefined;
        if(op==='disable'&&!reason)return;
        const note=u.role==='admin'&&['disable','role'].includes(op)?' 该管理员签发的未使用凭证、邀请码和兑换码都会失效。':'';
        if(!confirm(`${button.textContent} · ${u.name}？${note}`))return;
        if(op==='reset')return showCode('恢复凭证 · 15 分钟内有效',(await send({op,id})).code);
        await manage({op,id,reason,enabled:!u.pilot,role:u.role==='user'?'admin':'user'});
      });
    });
  }
  if(name==='invitations'){
    content.innerHTML=`<section class="card"><h2>生成注册邀请码</h2><p>请先在系统设置中启用邀请码注册。附赠点数与注册赠送累加。</p>
      <form id="invite" class="account-form"><div class="u-grid"><label>名称<input name="label" required maxlength="30" placeholder="高三数学一班"></label>
      ${numeric('capacity','注册名额',30,1)}${numeric('amount','每人附赠点数',0)}${numeric('days','有效天数',30,1,365)}${tick('pilot','附带逐题试用资格')}</div>${submit('生成邀请码')}</form></section>
      <section class="card"><h2>最近发放</h2>${table(['名称','尾号','注册人数','赠送','到期时间','操作'],data.map(x=>`<tr><td>${esc(x.label)}</td><td>${x.tail}</td><td>${x.used} / ${x.capacity}</td><td>${x.amount} 点</td><td>${date(x.expires)}</td><td>${x.revoked?'已撤销':x.expires<=Date.now()?'已过期':`<button data-recall="${x.id}">撤销</button>`}</td></tr>`))}</section>`;
    form('#invite',async b=>{
      const {code}=await send({op:'invite',label:b.label,capacity:Number(b.capacity),amount:Number(b.amount),days:Number(b.days),pilot:!!b.pilot});
      showCode('邀请码已生成',code);await go('manage',name);
    });
  }
  if(name==='code-batches'){
    content.innerHTML=`<section class="card"><div class="between"><h2>兑换码批次</h2><button class="primary" id="issue-batch">生成兑换码</button></div>
      ${table(['批次','发放时间','已兑 / 总数','已兑 / 总点数','操作'],data.map(x=>`<tr><td>${esc(x.label)} · #${x.id}</td><td>${date(x.created)}</td><td>${x.used} / ${x.n}</td><td>${x.redeemed} / ${x.amount}</td><td><button data-recall="${x.id}">撤销未使用码</button></td></tr>`))}</section>`;
    bind('#issue-batch',()=>go('admin'));
  }
  bind('[data-recall]',el=>{if(confirm('撤销后无法继续使用，确认操作？'))return manage({op:name==='invitations'?'revokeInvite':'revokeBatch',id:Number(el.dataset.recall)});});
  if(name==='settings'){
    content.insertAdjacentHTML('beforeend',`<form class="card account-form" id="policy"><h2>部署、额度与保留期限</h2>
      <p>新价格只适用于后续提交。${me.registrationLocked?'当前环境变量 ALLOW_SIGNUP=false 已锁定关闭注册。':''}</p>${policyFields(data.policy)}${submit('保存设置')}</form>`);
    wirePolicy(me.registrationLocked);
    form('#policy',async()=>{
      const policy=policyData($('#policy'));
      if(policy.reportDays&&(!data.policy.reportDays||policy.reportDays<data.policy.reportDays)&&!confirm('保存后将定期清除超过保留期限的历史报告，确认已完成备份？'))return;
      if(policy.registration!==data.policy.registration&&!confirm('注册政策将改为「'+registrations[policy.registration]+'」，确认继续？'))return;
      await manage({op:'settings',policy,previous:data.policy});toast('系统设置已保存');
    });
  }
  if(name==='ledger')content.innerHTML=`<section class="card"><h2>最近 200 条额度流水</h2>${table(['时间','用户 ID','项目','点数','业务编号'],rows(data,[x=>date(x.ts),'uid','kind','delta','ref']))}</section>`;
  if(name==='audit')content.innerHTML=`<section class="card"><h2>管理与账号操作</h2>${table(['时间','操作人 ID','对象 ID','操作','说明'],rows(data.logs,[x=>date(x.ts),x=>x.actor??'本机',x=>x.target??'—','action','detail']))}</section>
    <section class="card"><h2>近期登录验证</h2>${table(['时间','用户 ID','设备','结果'],rows(data.logins,[x=>date(x.ts),x=>x.uid??'—','device',x=>x.success?'成功':'失败']))}</section>`;
}
