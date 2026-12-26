const size=n=>n==null?'临时库':n>=1024**3?(n/1024**3).toFixed(1)+' GB':(n/1024**2).toFixed(1)+' MB';
const $=s=>document.querySelector(s);
const labels={site:'站点名称',notice:'首页公告',maxPages:'单批页数',fileMB:'原文件大小（MB）',pixels:'图片长边（像素）',
  quick:'快批',detail:'详批',batch:'逐题试用',points:'按评分点试用',backupDays:'自动备份间隔（天，0 关闭）',keep:'保留自动备份（份）',maintenance:'维护模式 · 暂停新批阅'};
function endpoint(s){
  const url=new URL(s.trim());
  const path=url.pathname.replace(/\/+$/,'');
  url.pathname=path.endsWith('/chat/completions')?path:(path||'/v1')+'/chat/completions';
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('请填写不含凭据的 HTTPS 接口地址');
  return url.href;
}
export function deploymentPage({content,api,go,me,esc,bind,data,refresh,name,tick,numeric,submit,form,toast,table,date,stats,modal}){
  const {health:h,settings:s,policy,history,backups,days,jobs,logs,trend}=data;
  const send=async b=>{await api('v1/admin/deploy',{revision:s.revision,...b});await refresh();toast('操作已完成');};
  const nav=(id,title)=>`<button data-deploy="${id}" class="link">${title} ↗</button>`;
  const status=(ok,title,desc,action='')=>`<div class="deploy-row"><span class="deploy-icon ${ok?'ok':''}">${ok?'✓':'·'}</span><div><b>${title}</b><small>${esc(desc)}</small></div>${action}</div>`;
  const checks=status(h.writable&&h.free!==0,'运行环境','Node.js '+h.node+' · 数据库 '+size(h.disk)+' · 可用空间 '+size(h.free)+(h.free!==null&&h.free<512*1024**2?' · 磁盘空间不足，请尽快处理':'')+(h.writable?'':' · 检查目录权限'))+
    status(true,'管理员与站内点数',me.user.name+' · '+(policy.quota?'余额 '+me.user.balance+' 点，快批 '+policy.quick+' 点，详批 '+policy.detail+' 点':'已关闭点数，云端仍按实际用量收费'),nav('settings','调整'))+
    status(h.online,'模型分配',h.missingKeys?'有 '+h.missingKeys+' 个服务商凭据不可用，请重新配置':h.online?'已读取配置，可在服务商的「网络」中检查连接或开启代理兼容':'未启用整页云端批阅，仍可离线使用',nav('models','模型管理'))+
    status(h.protected&&!h.locked&&!h.uncovered&&!h.unsettled,'API 预算',h.locked?'已暂停调用，请核账':!h.protected?'目前仅记账。请在服务商处设置消费上限。':h.unsettled?'有 '+h.unsettled+' 笔费用须先核账':h.uncovered?'有 '+h.uncovered+' 个模型缺少费用上界':'预算保护已启用，调用前逐笔核验',nav('costs','设置预算'))+
    status(h.papers,'全国卷数学库 · 选配',h.libraryError|| (h.papers?'已加载 '+h.papers+' 套试卷':'陌生题批阅无需导入题库'),nav('library','管理'));
  if(name==='guide'){
    content.innerHTML=`<section class="card deploy-welcome">
      <small>知卷　/　部署向导</small><h2>${h.online?'工作台已接入模型':'管理员已就绪，选择使用方式'}</h2>
      <p>${s.maintenance?'维护中，请在运行维护恢复新批阅。':h.online?'可以先试用示例报告，或用自拟题测试模型。':'可跳过云端配置。离线支持文件预览、示例报告和已导入试卷的选择题核分。'}</p>
      <div class="u-bar"><button class="primary" id="go-home">${h.online?'开始批阅':'先离线使用'} →</button>${nav('sample','示例报告')}${nav('tests','能力测试')}</div></section>
      ${h.assigned?'':`<form id="quick-setup" class="card account-form"><h2>快速接入云端批阅</h2>
        <p>填写兼容 Chat Completions 的视觉模型。保存后直接设为默认模型，不会发起收费请求。</p>
        <label>服务商地址 · Base URL 或完整接口<input name="url" type="url" required placeholder="https://api.example.com/v1" autocomplete="off"></label>
        <small id="final-url">仅支持 HTTPS。请核对最终地址再输入密钥。</small>
        <div class="u-pair"><label>模型 ID<input name="model" required maxlength="128" placeholder="服务商提供的模型名称"></label>
        <label>API Key<input required type="password" name="key" autocomplete="new-password" maxlength="2048" placeholder="粘贴密钥，不含 Bearer"></label></div>
        ${tick('multi','模型支持一次接收多张图片',true)}
        ${tick('fakeIP','启用代理兼容（仅限本机使用可信 TUN / Fake-IP 代理时）',false)}
        ${submit('保存并设为默认模型')}</form>`}
      <section class="card"><div class="between"><h2>部署检查</h2><button id="recheck">重新检查</button></div>${checks}
      <small>本地检查不会向模型发送数据。T1 至 T4 测试需要单独确认。</small></section>`;
    bind('#go-home',()=>go('home'));bind('#recheck',()=>refresh());
    const f=$('#quick-setup');
    if(f){
      f.elements.url.oninput=e=>{
        let msg;
        try{msg='最终请求地址　'+endpoint(e.target.value);}catch{msg='请填写有效的 HTTPS 地址';}
        $('#final-url').textContent=msg;
      };
      form('#quick-setup',async b=>{
        const url=endpoint(b.url);
        if(!confirm('请确认此密钥属于以下服务商，后续批阅材料将发送至\n'+url+'\n模型 '+b.model.trim()))return;
        await api('v1/admin/quick-setup',{url,key:b.key.trim(),model:b.model.trim(),multi:!!b.multi,fakeIP:!!b.fakeIP});
        f.reset();await refresh();toast('默认模型已保存，建议配置预算');
      });
    }
  }
  if(name==='settings'){
    content.innerHTML=`<form class="card account-form" id="site-settings"><div class="between"><h2>工作台与功能开关</h2><button type="button" id="reset-site">恢复站点默认值</button></div>
      <div class="u-grid"><label>站点名称<input required name="site" value="${esc(s.site)}" maxlength="18"></label>
        <label>首页公告<input name="notice" value="${esc(s.notice)}" maxlength="240"></label>
        ${['quick','detail','points','batch'].map(k=>tick(k,labels[k],s[k])).join('')}
        ${[['maxPages',1,8],['fileMB',1,20],['pixels',1000,2200],['backupDays',0,30],['keep',1,30]].map(([k,min,max])=>numeric(k,labels[k],s[k],min,max)).join('')}
        ${tick('maintenance',labels.maintenance,s.maintenance)}</div>
      <small>文件大小和像素限制用于本地导入，服务端另校验页数与上传总量。原图不落库，不自动采集学生样本。自动备份仅清理过期的自动副本。</small>
      ${submit('保存站点设置')}</form>
      <section class="card"><h2>模型与数据</h2>${nav('models','模型与超时')} ${nav('costs','预算与预警')} ${nav('library','知识库')} ${nav('ops','备份与维护')}
      <details><summary>配置历史 · 最近 40 次</summary>${table(['时间','配置','操作人','操作'],history.map(x=>`<tr><td>${date(x.ts)}</td><td>${x.kind==='site'?'站点设置':'用户与额度'}</td><td>#${x.actor}</td><td><button data-setting="${x.id}">查看与恢复</button></td></tr>`))}</details></section>`;
    form('#site-settings',b=>{
      const config={};
      for(const [key,v] of Object.entries(data.defaults))config[key]=typeof v==='boolean'?!!b[key]:typeof v==='number'?+b[key]:b[key].trim();
      if(config.keep<s.keep&&!confirm('下次自动备份会按新保留数清理旧的自动副本，继续？'))return;
      return send({op:'settings',config});
    });
    bind('#reset-site',()=>{if(confirm('恢复站点默认值并退出维护模式？用户、额度与模型配置将保留。'))return send({op:'reset'});});
    bind('[data-setting]',el=>{
      const x=history.find(x=>x.id===+el.dataset.setting);
      const current=x.kind==='site'?s:policy;
      const diff=Object.keys(x.config).filter(k=>k!=='revision'&&current[k]!==x.config[k]);
      modal(`<h2>恢复 ${date(x.ts)} 的设置</h2>${table(['设置项','当前','恢复后'],diff.map(k=>`<tr><td>${esc(labels[k]||k)}</td><td>${esc(current[k])}</td><td>${esc(x.config[k])}</td></tr>`))}
        <p>恢复前请检查注册、维护和数据保留期限。缩短期限可能导致到期数据被清理。</p><button id="restore-setting" ${diff.length?'':'disabled'}>确认恢复</button>`);
      bind('#restore-setting',()=>send({op:'restore',id:x.id,confirm:true,previous:policy}));
    });
  }
  if(name==='ops'){
    const calls=trend.reduce((n,x)=>n+x.n,0);
    content.innerHTML=stats([['版本',h.version],['运行时间',Math.floor(h.uptime/60000)+' 分'],['报告数',h.reports],['可用模型',h.models]])+
      `<section class="card"><div class="between"><h2>${s.maintenance?'维护中':'正常开放'} · 进行中的任务</h2><button id="maintenance">${s.maintenance?'恢复接收任务':'暂停新批阅'}</button></div>
      ${table(['提交时间','用户 / 任务','进度','预留','操作'],jobs.map((j,i)=>`<tr><td>${date(j.ts)}</td><td>#${j.uid} · ${esc(j.rid)}</td><td>${j.status==='partial'?'待恢复':'批阅中'}</td><td>${j.cost} 点</td><td><button data-end="${i}">结束</button></td></tr>`),'当前没有未完成的任务')}</section>
      <section class="card"><div class="between"><h2>数据库备份</h2><button id="backup-now" class="primary" ${h.disk?'':'disabled'}>立即备份</button></div>
      <p>${s.backupDays?'每 '+s.backupDays+' 天自动备份，保留 '+s.keep+' 份':'未开启自动备份'} · ${nav('settings','设置周期')}</p>
      <small>保存在本机 data/backups。另行保管主密钥与外部配置。恢复请先停服，在控制台选择「恢复备份」。源码版运行 restore.cmd。</small>
      ${table(['时间','大小','文件','操作'],backups.map((f,i)=>`<tr><td>${date(f.ts)}</td><td>${size(f.size)}</td><td>${esc(f.name)}</td><td><button data-verify="${i}">校验</button></td></tr>`),'尚无备份')}</section>
      <section class="card"><div class="between"><h2>模型调用 · ${calls} 次</h2><div>${[7,30,90].map(n=>`<button data-days="${n}" ${days===n?'disabled':''}>${n} 天</button>`).join('')}</div></div>
      ${table(['日期','调用','成功','平均耗时 ms','Token'],trend.map(x=>`<tr><td>${x.date}</td><td>${x.n}</td><td>${x.ok}</td><td>${x.ms??'—'}</td><td>${x.tokens??'—'}</td></tr>`))}
      ${nav('usage','请求诊断')} ${nav('costs','费用与预算')}</section>
      <section class="card"><h2>运行记录</h2>${nav('audit','登录与管理日志')}
      ${table(['时间','操作','账号'],logs.map(x=>`<tr><td>${date(x.ts)}</td><td>${esc(x.action)}</td><td>${x.actor??'系统'}</td></tr>`))}</section>`;
    bind('[data-days]',el=>go('manage','ops?days='+el.dataset.days));
    bind('#backup-now',async el=>{el.disabled=true;try{await send({op:'backup'});}finally{el.disabled=false;}});
    bind('[data-verify]',async el=>{await api('v1/admin/deploy',{op:'verify',name:backups[+el.dataset.verify].name});toast('备份完整性检查通过');});
    bind('#maintenance',()=>send({op:'settings',config:{...s,maintenance:!s.maintenance}}));
    bind('[data-end]',el=>{
      const {uid,rid}=jobs[+el.dataset.end];
      if(confirm('结束该任务并释放预留点数？已发送的模型请求仍可能计费。'))return send({op:'cancel',uid,rid});
    });
  }
  bind('[data-deploy]',el=>{
    const dest=el.dataset.deploy;
    return dest==='sample'?go('sample'):['models','tests','costs','usage'].includes(dest)?go('models',dest):go('manage',dest);
  });
}
