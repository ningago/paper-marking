import {costPage,costText} from './costs.js';
const $=s=>document.querySelector(s);
const tabs={providers:'服务商',models:'模型列表',routes:'任务分配',tests:'能力测试',usage:'调用记录',costs:'费用与预算'};
const stages={quick:'整题快批',detail:'整题详批',read:'图片识别',rules:'制定规则',judge:'证据判定',review:'异常复核',explain:'详细解答'};
const levels={T0:'T0 · 本地配置',T1:'T1 · 文字连接',T2:'T2 · 双页公式识别',T3:'T3 · 结构化评分',T4:'T4 · 数学评分评测'};
const format=n=>n==null?'—':Number(n.toPrecision(7));
const percent=(n,d)=>d?Math.round(n*1000/d)/10+'%':'—';
const total=(list,k)=>list.reduce((n,x)=>n+(x[k]??0),0);
const submit=text=>`<p class="error" role="alert"></p><button class="primary" type="submit">${text}</button>`;
const tick=(name,label,checked)=>`<label class="tick"><input type="checkbox" name="${name}" ${checked?'checked':''}>${label}</label>`;
const number=(key,label,n,min,max)=>`<label>${label}<input required type="number" name="${key}" min="${min}" max="${max}" value="${n}"></label>`;
const keyField=required=>`<label>API Key${required?'':' · 留空沿用原密钥'}<input name="key" type="password" maxlength="2048" autocomplete="new-password" ${required?'required':''} placeholder="保存后不可查看，请勿填写 Bearer 前缀"></label>`;

export async function modelsPage(ctx,section='providers'){
  const {view,me,go,current,modal,api,esc,heading,toast,table,form,bind,date}=ctx;
  const owner=me.user.role==='owner';
  const [tab,query='']=section.split('?');
  const call=(url,b,method='POST')=>api('v1/admin/'+url,b,true,method);
  const [info,stats,history]=await Promise.all([call('models'),tab==='costs'?{groups:[]}:call('model-usage?'+query),tab==='tests'?call('model-tests'):[]]);
  if(!current())return;
  const {providers,models,routes,reasons,testing}=info;
  const provider=id=>providers.find(x=>x.id===id);
  const model=id=>models.find(x=>x.id===id);
  const options=(list,value)=>list.map(([k,v])=>`<option value="${esc(k)}" ${String(value)===String(k)?'selected':''}>${esc(v)}</option>`).join('');
  const select=(map,value)=>options(Object.entries(map),value);
  const choices=models.map(m=>[m.id,m.name+' · '+m.provider+(m.active?'':'（不可用）')]);
  const action=(name,id,label,disabled=false)=>`<button class="link" data-op="${name}" data-mid="${id}" ${disabled?'disabled':''}>${label}</button>`;
  const badge=(label,state='')=>`<span class="m-state ${state}">${esc(label)}</span>`;
  const refresh=async(where=section)=>{if($('#modal').open)$('#modal').close();if(current())await go('models',where);};
  const save=async(path,b,method='POST',where=section)=>{
    const out=await call(path,b,method);await refresh(where);toast('配置已更新');return out;
  };
  const cards=[['服务商',providers.length],['启用中的模型',models.filter(x=>x.active).length],
    ['近 7 天请求',total(stats.groups,'n')],['请求成功率',percent(total(stats.groups,'ok'),total(stats.groups,'n'))]];
  view.innerHTML=heading('模型管理',owner?'管理服务商、模型与批阅任务。费用由部署者承担。':'只读视图 · 配置和测试由超级管理员管理。','<button id="refresh-models">刷新</button>')+
    `<div class="u-tabs">${Object.entries(tabs).map(([k,v])=>`<button data-model-tab="${k}" aria-pressed="${k===tab}">${v}</button>`).join('')}</div>
    <div id="model-view">${tab==='providers'?`<div class="stats">${cards.map(([k,v])=>`<div><small>${k}</small><strong>${v}</strong></div>`).join('')}</div>`:''}</div>`;
  bind('[data-model-tab]',el=>go('models',el.dataset.modelTab));
  bind('#refresh-models',()=>refresh());
  const content=$('#model-view');
  if(tab==='costs')return costPage({...ctx,query,call,save,content,owner,refresh,info,select});
  function providerForm(p){
    modal(`<form class="model-dialog" id="provider-form"><h2>${p?'编辑':'添加'}服务商</h2>
      <p>使用兼容 OpenAI Chat Completions 的 HTTPS 接口。请核对域名，密钥仅发送至所填服务商。</p>
      <label>服务商名称<input name="name" required maxlength="48" value="${esc(p?.name)}" placeholder="例如 元点 AI"></label>
      <label>Base URL（可选，用于拼接地址）<input type="url" id="base-url" placeholder="https://api.example.com"></label>
      <label>完整请求地址<input required name="url" type="url" value="${esc(p?.url)}" placeholder="https://api.example.com/v1/chat/completions"></label>
      <label>同源模型列表地址（可选）<input type="url" name="list" value="${esc(p?.list)}" placeholder="https://api.example.com/v1/models"></label>
      ${keyField(!p)}
      <div class="u-pair">${number('parallel','并发上限',p?.parallel??3,1,3)}${number('timeout','超时（秒）',p?.timeout??120,5,120)}</div>
      <label>备注（选填）<input name="note" maxlength="200" value="${esc(p?.note)}"></label>
      <p>修改任一地址需重新填写密钥。保存不会请求服务商。</p>${submit('保存服务商')}</form>`);
    $('#base-url').onchange=e=>{
      const root=e.target.value.trim().replace(/\/+$/,'');
      if(!root)return;
      const prefix=/\/v1$/i.test(root)?root:root+'/v1';
      const f=$('#provider-form').elements;
      f.url.value=prefix+'/chat/completions';f.list.value=prefix+'/models';
    };
    form('#provider-form',b=>save('providers'+(p?'/'+p.id:''),{...b,parallel:+b.parallel,timeout:+b.timeout},p?'PATCH':'POST'));
  }
  function modelForm(m,pid,discovered=''){
    const sources=providers.filter(x=>x.source==='web');
    if(!sources.length)return toast('请先添加网页服务商。本地配置请在服务器上修改。');
    modal(`<form id="model-form" class="model-dialog"><h2>${m?'编辑':'添加'}模型</h2>
      <label>所属服务商<select name="pid" ${m?'disabled':''}>${options(sources.map(x=>[x.id,x.name]),m?.pid??pid)}</select></label>
      <div class="u-pair"><label>显示名称<input required maxlength="48" name="name" value="${esc(m?.name??discovered.slice(0,48))}"></label>
      <label>模型 ID<input name="model" required value="${esc(m?.model??discovered)}" maxlength="128"></label></div>
      <p>按服务商声明选择能力。可在保存后通过「能力测试」验证。</p>
      <div class="u-bar">${tick('images','图片',m?.images)}${tick('multi','多图',m?.multi)}${tick('json','JSON',m?.json??true)}</div>
      <div class="u-pair">${number('context','上下文长度（未知填 0）',m?.context??0,0,10000000)}${number('maxTokens','最大输出 Token',m?.maxTokens??8192,64,131072)}
      <label>推理强度<select name="reasoning">${select({'':'使用服务商默认值',low:'低',medium:'中',high:'高'},m?.reasoning)}</select></label>
      <label>温度（选填）<input name="temperature" type="number" step="0.1" min="0" max="2" value="${esc(m?.temperature)}"></label></div>
      <p>保存后重新验证能力，新配置只影响后续任务。</p>${submit('保存模型')}</form>`);
    const f=$('#model-form').elements;
    f.multi.onchange=()=>{if(f.multi.checked)f.images.checked=true;};
    f.images.onchange=()=>{if(!f.images.checked)f.multi.checked=false;};
    form('#model-form',b=>save('models'+(m?'/'+m.id:''),{...b,pid:m?.pid??+b.pid,images:!!b.images,multi:!!b.multi,json:!!b.json,
      context:+b.context,maxTokens:+b.maxTokens,temperature:b.temperature===''?null:+b.temperature},m?'PATCH':'POST','models'));
  }
  if(tab==='providers'){
    const main=model(routes.main);
    content.insertAdjacentHTML('beforeend',`<section class="card m-focus"><div><small>默认批阅模型</small><h2>${main?esc(main.name):'尚未选择'}</h2>
      <p>${main?esc(main.provider+' · '+main.model):'添加服务商和模型，在任务分配中启用。离线功能可正常使用。'}</p></div>
      <button id="assign">查看任务分配</button></section>
      <section class="card"><div class="between"><h2>服务商</h2>${owner?'<button class="primary" id="add-provider">＋ 添加服务商</button>':''}</div>
      ${table(['服务商','来源','模型数','配置状态','操作'],providers.map(p=>`<tr><td><b>${esc(p.name)}</b>${p.note?`<small>${esc(p.note)}</small>`:''}${p.url?`<small>${esc(p.url)}</small>`:''}</td><td>${p.source==='web'?'网页':p.source==='env'?'环境变量':'本地文件'}</td><td>${models.filter(m=>m.pid===p.id).length}</td>
        <td>${!p.enabled?badge('已停用'):p.pending?badge('待确认','warn'):p.ready?badge('已配置','ok'):badge('缺少密钥','warn')}</td>
        <td>${owner&&p.source==='web'?[action('new',p.id,'添加模型'),p.list?action('discover',p.id,'获取列表'): '',p.pending?action('confirm',p.id,'确认恢复'):'',
          action('network',p.id,p.fakeIP?'网络 · 代理兼容':'网络'),action('editProvider',p.id,'编辑'),action('key',p.id,'更换密钥'),action('providers/toggle',p.id,p.enabled?'停用':'启用'),action('providers/delete',p.id,'归档')].join(''):action('list',p.id,'查看模型')}</td></tr>`),'暂无服务商')}
      <p>本地 .env 和 GPT_CONFIG 只读。网页配置优先使用任务分配中选定的模型。配置状态不代表已通过测试。</p></section>`);
    bind('#add-provider',()=>providerForm());bind('#assign',()=>go('models','routes'));
  }
  if(tab==='models'){
    const status=m=>!m.enabled?'已停用':m.health.paused?reasons[m.health.error]:!m.active?'服务商不可用':
      Object.values(m.verified).includes(false)?'部分可用':m.verified.T1?'连接通过':'待验证';
    content.innerHTML=`<section class="card"><div class="between"><h2>模型列表</h2>${owner?'<button class="primary" id="add-model">＋ 添加模型</button>':''}</div>
      ${table(['名称 / ID','服务商','声明能力','最近测试','运行状态','操作'],models.map(m=>`<tr>
      <td><b>${esc(m.name)}</b><small>${esc(m.model)} · v${m.version}</small></td><td>${esc(m.provider)}</td>
      <td>文本${m.images?' / 图片':''}${m.multi?' / 多图':''}${m.json?' / JSON':''}<small>${Object.entries(m.verified).map(([k,v])=>k+(v?' ✓':' ×')).join('　')}</small></td>
      <td>${m.last?`${m.last.level} · ${m.last.pass?'通过':'未通过'}<small>${date(m.last.ts)}</small>`:'—'}</td>
      <td>${badge(status(m),!m.active?'warn':m.verified.T1?'ok':'')}${m.health.paused&&m.health.blocked>0?`<small>至 ${date(m.health.blocked)}</small>`:''}</td>
      <td>${owner?action('test',m.id,'测试')+(m.health.paused?action('models/restore',m.id,'解除暂停'):'')+
        (provider(m.pid).source==='web'?action('editModel',m.id,'编辑')+action('models/toggle',m.id,m.enabled?'停用':'启用')+action('models/delete',m.id,'归档'):''):'只读'}</td></tr>`),'先在服务商页面添加接入配置')}
      <p>型号和能力按声明展示。通过 T2 可验证双页公式识别，T3 验证评分结构。手写识别尚未验证。</p></section>`;
    bind('#add-model',()=>modelForm());
  }
  if(tab==='routes'){
    const advanced=Object.keys(routes.overrides).length+Object.keys(routes.backup).length>0;
    content.innerHTML=`<form id="route-form" class="card"><h2>任务分配</h2>
      <p>简单模式为所有任务使用默认模型。高级模式可按阶段指定，留空时沿用默认模型。只有学生确认后才会使用备用配置。</p>
      <fieldset ${owner?'':'disabled'}><div class="u-bar"><label>默认模型<select name="main">${options([['','不启用'],...choices],routes.main)}</select></label>${tick('advanced','高级模式',advanced)}</div>
      <div id="overrides" ${advanced?'':'hidden'}>${table(['阶段','主模型','备用模型'],Object.entries(stages).map(([k,v])=>`<tr><td>${v}<small>${['read','quick','detail'].includes(k)?'图片 + 文本':'文本'}</small></td>
        <td><select name="main-${k}">${options([['','沿用默认'],...choices],routes.overrides[k])}</select></td>
        <td><select name="backup-${k}">${options([['','关闭'],...choices],routes.backup[k])}</select></td></tr>`))}</div>
      ${owner?submit('保存分配'):''}</fieldset>
      <p>变更仅影响新提交的任务。停用服务商或模型可阻止已有任务继续发送。</p></form>`;
    $('#route-form [name=advanced]').onchange=e=>$('#overrides').hidden=!e.target.checked;
    if(owner)form('#route-form',b=>{
      const map=prefix=>Object.fromEntries(Object.keys(stages).filter(k=>b.advanced&&b[prefix+k]).map(k=>[k,+b[prefix+k]]));
      return save('model-routes',{main:+b.main||null,overrides:map('main-'),backup:map('backup-')},'PUT');
    });
  }

  if(tab==='tests'){
    function detail(r){
      if(r.matches)return r.matches.map(x=>x.key+' '+x.result).join(' · ');
      if(!r.samples)return r.error?reasons[r.error]:r.pass?'通过':'未通过';
      return `有效出分 ${r.scored}/${r.expectedScores} · 完全一致 ${percent(r.exact,r.expectedScores)} · MAE ${format(r.meanAbsoluteError)} · 评分点 ${percent(r.correct,r.points)} · 误判零分 ${r.falseZero} · 待核 ${r.holds} · 高估 ${r.looser} · 低估 ${r.stricter} · 缺失或无效 ${r.missingOrInvalid}`;
    }
    const name=id=>model(id)?.name??'#'+id;
    const sampleSize=n=>n===50?'完整 · 50 份':n===20?'标准 · 20 份':'快速 · 5 份';
    content.innerHTML=`${owner?`<section class="card"><h2>检查模型能力</h2>
      <p>只有 T0 完全离线。其他检查使用内置自拟样本，不读取学生材料。T4 每份作答调用一次，来自 10 道母题，不代表正式阅卷准确率。</p>
      <form id="check-model" class="u-bar"><label>目标模型<select name="id" required>${options(choices,query)}</select></label>
      <label>测试类型<select name="level">${select(levels,'T0')}</select></label>
      <label id="sample-count" hidden>样本量<select name="size">${options([5,20,50].map(n=>[n,sampleSize(n)]),5)}</select></label>
      ${submit('查看材料与测试')}</form><div id="test-progress"></div></section>`:''}
      <section class="card"><div class="between"><h2>测试记录与对比</h2><select id="compare-size" aria-label="按测试类型筛选">${options([['','全部测试'],...Object.entries(levels).slice(0,-1),...[5,20,50].map(n=>['T4-'+n,sampleSize(n)])],'')}</select></div>
      <p>仅比较同档样本。T4 完成表示返回了有效评分，分数质量请看误差和覆盖。手写识别未验证。</p><div id="test-history"></div></section>`;
    function render(filter){
      const selected=history.filter(t=>!filter||filter===(t.level==='T4'?'T4-'+t.result.total:t.level));
      $('#test-history').innerHTML=table(['模型 / 时间','测试','结果','指标','用量 / 已知费用'],selected.map(t=>{
        const r=t.result;
        return `<tr><td>${esc(t.name)} · v${t.version}<small>${esc(t.provider+' · '+t.model)}</small><small>${date(t.ts)}</small></td><td>${esc(t.level)}<small>${r.done}/${r.total} 份完成</small></td>
        <td>${badge(r.error?reasons[r.error]:r.pass?'通过':'未通过',r.pass?'ok':'warn')}</td><td>${esc(detail(r))}</td>
        <td>${t.calls.map(x=>esc((x.tokens??'未知')+' tokens · '+(x.elapsed??'—')+' ms · '+(x.known?format(x.amount)+' '+(x.unit||'未知单位'):'费用未知')+' ('+x.known+'/'+x.n+')')).join('<br>')||'—'}</td></tr>`;
      }));
    }
    render('');$('#compare-size').onchange=e=>render(e.target.value);
    if(owner){
      const progress=$('#test-progress');
      function show(id,done,totalCount){
        progress.innerHTML=`<p>${esc(name(id))} · 已完成 ${done} / ${totalCount}。已发出的请求无法撤回。</p><button id="cancel-test">取消后续请求</button>`;
        bind('#cancel-test',async el=>{await call('models/'+id+'/cancel',{});el.disabled=true;el.textContent='已请求取消';});
      }
      for(const [id,t] of Object.entries(testing))show(+id,t.done,t.total);
      $('#check-model [name=level]').onchange=e=>$('#sample-count').hidden=e.target.value!=='T4';
      form('#check-model',async b=>{
        const id=+b.id,m=model(id),level=b.level,size=+b.size;
        const query='?level='+level+'&size='+size+'&version='+m.version;
        const [jobs,estimate]=await Promise.all([call('model-samples'+query),call('model-estimate'+query)]);
        if(!current())return;
        modal(`<section class="model-dialog"><h2>${esc(levels[level])}</h2><p>${esc(m.provider)} · ${esc(m.model)} · v${m.version}</p><small>${esc(provider(m.pid)?.url)}</small>
          <div class="source">${jobs.length?esc(costText(estimate,true))+' 测试不扣站内点数。':'检查配置与密钥是否可用，不联网。'}</div>
          ${jobs.map((j,i)=>`<details><summary>请求 ${i+1} · 最多 ${Math.min(m.maxTokens,j.maxTokens)} 个输出 Token</summary><pre>${esc(j.instructions)}\n${esc(j.context)}</pre>${j.pages.map(p=>`<img src="${p.data}" alt="自拟数学题">`).join('')}</details>`).join('')}
          <button class="primary" id="run-test">${jobs.length?'确认费用风险并开始':'开始本地检查'}</button></section>`);
        bind('#run-test',async el=>{
          el.disabled=true;$('#modal').close();show(id,0,jobs.length);
          const timer=setInterval(async()=>{
            if(!current())return clearInterval(timer);
            try{
              const t=(await call('models')).testing[id];
              if(t&&current()&&!t.stop)show(id,t.done,t.total);
            }catch{clearInterval(timer);}
          },2500);
          try{
            const r=await call('models/'+id+'/test',{level,size,confirm:true,version:m.version,consent:estimate.consent});
            if(current()){await refresh('tests?'+id);toast(r.error?reasons[r.error]:r.pass?'测试完成':'测试未通过，请查看记录');}
          }finally{clearInterval(timer);if(current())progress.replaceChildren();}
        });
      });
    }
  }
  if(tab==='usage'){
    const params=new URLSearchParams(query);
    const day=ts=>new Date(ts).toLocaleDateString('sv-SE');
    const start=Number(params.get('start')||Date.now()-6*86400000),end=Number(params.get('end')||Date.now()+1)-1;
    content.innerHTML=`<section class="card"><h2>模型调用统计</h2><form id="usage-range" class="u-bar">
      <label>起始日期<input required type="date" name="start" value="${day(start)}"></label><label>结束日期<input required type="date" name="end" value="${day(end)}"></label>
      <button>查询</button><button type="button" data-days="7">7 天</button><button type="button" data-days="30">30 天</button></form>
      <p>按模型、用途与费用单位汇总。未知费用不折算为零，费用覆盖显示已知请求数与总数。历史数据可能缺少状态。</p>
      <div class="model-scroll">${table(['模型 / 用途','任务 / 请求','成功率','格式异常','复核次数','平均 / P95 ms','输入 / 输出 / 合计','已知费用 / 覆盖'],
        stats.groups.map(x=>`<tr><td>${esc(x.model||'旧记录')}<small>${x.purpose==='test'?'测试':'批阅'} · ${esc(provider(x.model_id&&model(x.model_id)?.pid)?.name||'—')}</small></td><td>${x.tasks} / ${x.n}</td>
        <td>${percent(x.ok,x.n)}</td><td>${x.formatErrors} 次<small>${percent(x.formatErrors,x.n)}</small></td><td>${x.reviews} 次<small>${percent(x.reviews,x.n)}</small></td><td>${format(x.mean)} / ${x.p95??'—'}</td>
        <td>${x.input??'—'} / ${x.output??'—'} / ${x.tokens??'—'}</td><td>${format(x.cost)} ${esc(x.unit)}<small>${x.known} / ${x.n}</small></td></tr>`))}</div>
      <p>${stats.errors.map(x=>esc(reasons[x.error_type])+' × '+x.n).join('　')}</p></section>
      ${owner?`<section class="card"><h2>最近 200 次请求</h2>
      ${table(['时间 / 请求编号','用户 / 任务编号','模型 / 阶段','状态','耗时 ms','Token'],stats.recent.map(x=>`<tr>
        <td>${date(x.ts)}<small>${esc(x.request_id)}</small></td><td>UID ${x.uid}<small>${esc(x.rid)}</small></td>
        <td>${esc(x.model)} · v${x.model_version??'—'}<small>${esc(stages[x.stage]||x.stage)}${x.returned_model?' · 返回 '+esc(x.returned_model):''}</small></td>
        <td>${esc(reasons[x.error_type]||({success:'成功',running:'运行中',unknown:'未知',failed:'失败'})[x.status])}</td><td>${x.duration_ms??'—'}</td><td>${x.tokens??'—'}</td></tr>`))}</section>`:''}`;
    const range=(a,b)=>go('models','usage?start='+a+'&end='+b);
    $('#usage-range').onsubmit=e=>{
      e.preventDefault();const f=e.target.elements;
      const a=new Date(f.start.value+'T00:00:00'),b=new Date(f.end.value+'T00:00:00');b.setDate(b.getDate()+1);
      if(a>=b||b-a>366*86400000)return toast('请选择不超过一年的有效范围');
      range(+a,+b);
    };
    bind('[data-days]',el=>range(Date.now()-Number(el.dataset.days)*86400000,Date.now()+1));
  }
  bind('[data-op]',async el=>{
    const id=Number(el.dataset.mid),op=el.dataset.op;
    if(op==='list')return go('models','models');
    if(op==='test')return go('models','tests?'+id);
    if(op==='new')return modelForm(null,id);
    if(op==='editModel')return modelForm(model(id));
    if(op==='editProvider')return providerForm(provider(id));
    if(op==='network'){
      const p=provider(id),path='providers/'+id;
      modal(`<form id="provider-network" class="model-dialog"><h2>服务商网络</h2>
        <p>${esc(p.name)} · ${esc(new URL(p.url).origin)}</p>
        ${tick('fakeIP','启用代理兼容（TUN / Fake-IP）',p.fakeIP)}
        <p>仅在本机使用可信代理时开启。允许此域名在 HTTPS 443 端口使用代理虚拟地址，仍校验证书。关闭代理后也可直接连接。</p>
        ${submit('保存网络设置')}
        <hr><p>用已保存的设置检查连接，不发送密钥、试卷或模型请求。</p>
        <button type="button" id="probe">检查连接</button><p role="status" id="probe-result"></p></form>`);
      form('#provider-network',b=>save(path+'/network',{url:p.url,fakeIP:!!b.fakeIP}));
      bind('#probe',async btn=>{
        const result=$('#probe-result');
        if($('#provider-network').elements.fakeIP.checked!==!!p.fakeIP){result.textContent='请先保存设置，再检查连接。';return;}
        btn.disabled=true;result.textContent='正在检查 HTTPS 连接…';
        try{
          const {status}=await call(path+'/probe',{url:p.url,fakeIP:!!p.fakeIP});
          result.textContent='HTTPS 已连通（HTTP '+status+'）。'+(status>=300&&status<400?'未跟随跳转，请检查接口地址。':'未验证密钥和模型权限。');
        }catch(e){result.textContent=e.message;}finally{btn.disabled=false;}
      });
      return;
    }
    if(op==='key'){
      modal(`<form id="replace-key"><h2>更换密钥</h2><p>${esc(provider(id).url)}</p>${keyField(true)}${submit('确认更换')}</form>`);
      return form('#replace-key',b=>save('providers/'+id+'/credential',b));
    }
    if(op==='discover'){
      if(!confirm('确认向 '+provider(id).list+' 请求模型列表？将携带该服务商的密钥。'))return;
      const ids=await call('providers/'+id+'/discover',{confirm:true});
      if(!current())return;
      modal(`<h2>选择模型 · ${ids.length} 个</h2><p>单个添加可编辑参数。批量添加默认仅启用文本和 JSON，图片能力需另行配置。</p><button id="add-many">添加已勾选的模型</button><input id="find-model" placeholder="搜索模型 ID"><div id="discovered"></div>`);
      const selected=new Set();
      const search=()=>{
        $('#discovered').innerHTML=ids.filter(x=>x.toLowerCase().includes($('#find-model').value.toLowerCase())).map(x=>`<div class="tick"><input type="checkbox" aria-label="选择 ${esc(x)}" data-pick-model="${esc(x)}" ${selected.has(x)?'checked':''}><button class="link" data-discovered="${esc(x)}">${esc(x)}</button></div>`).join('');
        for(const el of document.querySelectorAll('[data-pick-model]'))el.onchange=()=>el.checked?selected.add(el.dataset.pickModel):selected.delete(el.dataset.pickModel);
        bind('[data-discovered]',btn=>modelForm(null,id,btn.dataset.discovered));
      };
      $('#find-model').oninput=search;search();
      bind('#add-many',async btn=>{
        if(!selected.size)return toast('请先勾选模型');
        btn.disabled=true;
        try{
          for(const m of [...selected]){
            await call('models',{name:m.slice(0,48),pid:id,model:m});
            selected.delete(m);
          }
          await refresh('models');
        }finally{btn.disabled=false;if($('#discovered'))search();}
      });return;
    }
    if(op==='confirm'){
      if(confirm('确认恢复此服务商的密钥？请核对 '+provider(id).url))await save('providers/'+id+'/confirm',{});
      return;
    }
    const [group,cmd]=op.split('/');
    if(!confirm('确认'+el.textContent+'？停用或归档会影响进行中的任务，归档无法直接恢复。'))return;
    await save(group+'/'+id+(cmd==='delete'?'':'/'+cmd),{},cmd==='delete'?'DELETE':'POST');
  });
}
