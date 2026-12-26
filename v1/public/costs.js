const value=n=>n==null?'':n/1e6;
const money=n=>n==null?'未知':'¥'+value(n);
const channels={test:'模型测试',grading:'批阅'};
const sources={running:'调用中',interrupted:'服务中断',unknown:'无账单',tokens:'用量推算',currency:'币种待核',provider:'接口返回',manual:'人工核账'};
const field=(name,label,n,optional=false)=>`<label>${label}<input type="number" name="${name}" min="0" step="0.000001" value="${value(n)}" ${optional?'':'required'}></label>`;
const tick=(key,title,on)=>`<label class="tick"><input type="checkbox" name="${key}" ${on?'checked':''}>${title}</label>`;
const submit=title=>`<p class="error" role="alert"></p><button type="submit" class="primary">${title}</button>`;
export function costText(q,test=false){
  if(!q?.requests)return '';
  return [q.optimized?'已按预算策略分配模型':'',q.fallback?'上述接收方含备用服务，限流或不可用时可自动切换一次，另计 API 费用。':'',
    '部署者预计调用 '+q.requests+' 次'+(q.images?'，含 '+q.images+' 张图片':''),
    q.tokens==null?'':'输入约 '+q.input+'、输出最多 '+q.output+' Token',
    q.amount==null?'费用未知':'估算 '+money(q.amount),
    q.held!=null?'计划预留上界合计 '+money(q.held):'',q.reason?'当前预算策略可能阻止调用':'',
    test?'':'不含额外复核和切换，学生只扣站内点数。'].filter(Boolean).join(' · ');
}
function csv(lines){
  const cell=x=>'"'+String(x??'').replace(/^\s*[=+\-@]/,"'$&").replaceAll('"','""')+'"';
  const blob=new Blob(['\ufeff',lines.map(r=>r.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a');a.download='API成本.csv';a.href=URL.createObjectURL(blob);a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}
export async function costPage({call,query,current,content,owner,info,refresh,save,modal,form,bind,esc,table,date,select}){
  const r=await call('costs?'+query);
  if(!current())return;
  const {policy:p,day,month,summary:s,dimension,rows,list,page}=r;
  const params=new URLSearchParams(query);
  const dims={model:'模型版本',date:'日期',purpose:'用途',stage:'调用阶段',...(owner?{user:'用户',job:'批阅 / 测试任务'}:{})};
  const names=new Map(r.names.map(x=>[x.version,x.model+' · v'+x.version]));
  const label=x=>({model:names.get(x.label),user:'#'+x.label,job:channels[x.label]+' #'+x.uid+' · '+x.rid,purpose:channels[x.label]})[dimension]??x.label;
  const metric=(title,data,limit)=>`<div><small>${title}占用 · ${data.n} 次</small><h2>${money(data.committed)}${p.enabled?' / '+money(limit):''}</h2>
    ${p.enabled?`<progress max="${limit||1}" value="${limit?Math.min(limit,data.committed):1}"></progress>`:''}
    <small>已确认 ${money(data.actual)} · 预留 ${money(data.outstanding)} · 未知 ${data.unknown} 笔</small></div>`;
  const options={...Object.fromEntries(names)};
  const dayString=n=>{if(!n)return '';const d=new Date(+n);return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,10);};
  const heads=[dims[dimension],'调用','确认笔数','已确认','待核预估','预留','无上界待核','切换'];
  const totals=x=>[label(x),x.n,x.billed,money(x.actual),x.billed===x.n?'—':money(x.projected)+'（'+x.projected_count+' 笔）',money(x.outstanding),x.unknown,x.switches];
  const tr=cells=>'<tr>'+cells.map(x=>'<td>'+esc(x)+'</td>').join('')+'</tr>';
  const currentVersions=new Set(info.models.map(m=>m.version));
  content.innerHTML=`<section class="card cost-overview">
    <div class="between"><h2>API 预算　<span class="m-state ${p.enabled&&!p.locked?'ok':'warn'}">${p.locked?'调用已暂停':p.enabled?'保护已开启':'仅记录费用'}</span></h2>
    ${owner?'<div>'+(p.locked?'<button id="unlock-cost">核对后恢复</button> ':'')+'<button class="primary" id="set-budget">预算与分配</button></div>':''}</div>
    ${r.alerts.map(a=>'<p class="cost-alert" role="alert">'+esc(a)+'</p>').join('')}
    <div class="u-pair">${metric('今日',day,p.day)}${metric('本月',month,p.month)}</div>
    <p>单次 ${p.enabled?money(p.request):'不限'}　每任务 ${p.enabled&&p.job!=null?money(p.job):'不限'}　预警线 ${p.warn}%　自动分配 · ${p.auto?'开':'关'}　故障切换 · ${p.failover?'开':'关'}</p>
    <small>按服务器本地时间统计，自 ${date(p.started)} 起记账。未知费用不计入金额合计。请在供应商侧设置消费上限。</small>
    </section>
    ${owner?`<section class="card"><div class="between"><h2>模型计价</h2><button id="price-history">改价记录</button></div>
      <p>每个模型版本独立定价。文本按百万 Token 计费，单次上界用于预算预留。</p>
      ${table(['版本 / 服务商','输入 / 输出 / 缓存','图片','汇率','质量','人民币上界','操作'],r.prices.filter(x=>currentVersions.has(x.version)).map(({version:v,provider,price:a})=>`<tr>
      <td>${esc(names.get(v))}<small>${esc(provider)}</small></td>${a?`<td>${a.currency} ${[a.input,a.output,a.cached].map(value).join(' / ')}</td>
      <td>${value(a.image)} / ${a.images==='page'?'张':'百万 Token'}</td><td>${value(a.fx)}</td><td>${a.quality}</td><td>${money(a.cap)}</td>`:'<td colspan="5">未设置价格</td>'}
      <td><button class="link" data-price="${v}">设置</button></td></tr>`),'先添加模型即可配置单价。')}</section>`:''}
    <section class="card"><div class="between"><h2>费用报表</h2><button id="cost-export">导出本页汇总 CSV</button></div>
      <form id="cost-filter" class="u-bar">
      <label>统计维度<select name="group">${select(dims,dimension)}</select></label>
      <label>用途<select name="purpose">${select({'':'全部',...channels},params.get('purpose'))}</select></label>
      <label>模型<select name="version"><option value="">全部版本</option>${select(options,params.get('version'))}</select></label>
      <label>开始日期<input name="start" type="date" value="${dayString(params.get('start'))}"></label>
      <label>截止日期<input name="end" type="date" value="${dayString(+params.get('end')-1>0?+params.get('end')-1:null)}"></label>
      ${owner?`<label>用户编号<input name="uid" type="number" min="1" value="${esc(params.get('uid'))}"></label>`:''}
      ${tick('pending','仅待核账',params.get('pending')==='1')}${submit('查询')}</form>
      <p>默认本月 · ${s.n} 次调用，已确认 ${money(s.actual)}（${s.billed} 笔），另有预留 ${money(s.outstanding)}。待核预估仅供参考。</p>
      <div class="cost-scroll">${table(heads,rows.map(x=>tr(totals(x))))}</div>
    </section>
    ${owner?`<section class="card"><h2>请求明细</h2><p>无服务商账单时保留预留金额。核对后补录最终人民币费用，已确认金额不能重复录入。</p>
      ${table(['发起时间 / 用户','版本 / 阶段','估算 / 预留','已确认','来源','操作'],list.map(x=>`<tr>
        <td>${date(x.ts)}<small>#${x.uid} · ${channels[x.purpose]}</small></td><td>v${x.version} · ${esc(x.stage)}${x.switched?' · 切换':''}<small>${x.images} 张图片</small></td>
        <td>${money(x.estimate)} / ${money(x.actual===null?x.held:0)}</td><td>${money(x.actual)}</td>
        <td>${sources[x.source]}<small>${x.raw_cost==null?'':x.raw_cost+' '+(x.unit||'未标单位')}</small></td>
        <td><button class="link" data-receipt="${x.request_id}">${x.actual===null&&x.closed?'核账':'明细'}</button></td></tr>`))}</section>`:''}
    <div class="between"><button id="cost-prev" ${page===1?'disabled':''}>上一页</button>第 ${page} 页 · 汇总与明细各 100 条<button id="cost-next" ${r.more?'':'disabled'}>下一页</button></div>`;
  const jump=n=>{params.set('page',n);return refresh('costs?'+params);};
  bind('#cost-prev',()=>jump(page-1));bind('#cost-next',()=>jump(page+1));
  bind('#cost-export',()=>csv([heads,...rows.map(totals)]));
  form('#cost-filter',b=>{
    const f=new URLSearchParams();
    for(const k of ['group','purpose','uid','version'])if(b[k])f.set(k,b[k]);
    if(b.start)f.set('start',+new Date(b.start+'T00:00:00'));
    if(b.end){const d=new Date(b.end+'T00:00:00');f.set('end',d.setDate(d.getDate()+1));}
    if(b.pending)f.set('pending','1');
    const end=Number(f.get('end')||Date.now());
    if(!b.start&&b.end){const d=new Date(end-1);f.set('start',+new Date(d.getFullYear(),d.getMonth(),1));}
    if(f.has('start')&&(+f.get('start')>=end||end-f.get('start')>366*86400000))throw Error('请按顺序选择一年以内的时间范围');
    return refresh('costs?'+f);
  });
  if(!owner)return;
  bind('#unlock-cost',()=>{if(confirm('已核对服务商账单、当前可用预算和各版本单次上界，确定恢复调用？'))return save('costs',{op:'unlock',confirm:true});});
  bind('#set-budget',()=>{
    modal(`<form class="model-dialog" id="budget-form"><h2>预算与分配</h2>
      ${tick('enabled','启用人民币预算保护，缺少已核实上界时阻止请求',p.enabled)}
      <div class="u-pair">${field('request','单次请求（元）',p.request,true)}${field('job','每任务（元，可留空）',p.job,true)}
      ${field('day','每日（元）',p.day,true)}${field('month','每月（元）',p.month,true)}
      <label>预警比例（%）<input type="number" name="warn" required min="1" max="100" value="${p.warn}"></label>
      <label>备用模型最低评级<input type="number" name="minQuality" min="0" max="100" required value="${p.minQuality}"></label></div>
      <p>启用时须填写单次、每日和每月预算。填 0 仅放行零上界请求。保护依赖部署者核实的上界。</p>
      ${tick('auto','自动分配 · 优先选择评级合格且预计更便宜的备用模型',p.auto)}
      ${tick('failover','故障切换 · 限流、忙碌或不可用时允许改用已确认的备用模型',p.failover)}
      <small>两项策略仅用于已配置备用模型的批阅阶段，须先开启预算保护。超时不会重发。</small>${submit('保存策略')}</form>`);
    form('#budget-form',b=>save('costs',{...b,op:'policy',revision:p.revision,enabled:!!b.enabled,auto:!!b.auto,failover:!!b.failover,minQuality:+b.minQuality,warn:+b.warn}));
  });
  bind('[data-price]',el=>{
    const version=+el.dataset.price,a=r.prices.find(x=>x.version===version).price??{};
    modal(`<form class="model-dialog" id="price-form"><h2>设置计价 · ${esc(names.get(version))}</h2>
      <div class="u-pair"><label>币种代码<input name="currency" required pattern="[A-Z]{3}" value="${a.currency??'CNY'}"></label>
      ${field('fx','每单位折合人民币（元）',a.fx??1e6)}
      ${field('input','输入 / 百万 Token',a.input)}${field('output','输出 / 百万 Token',a.output)}
      ${field('cached','缓存命中 / 百万 Token',a.cached)}
      <label>图片计费方式<select name="images">${select({tokens:'按百万图片 Token',page:'按张'},a.images)}</select></label>
      ${field('image','图片单价',a.image)}
      <label>估计每张图片 Token<input required name="imageTokens" type="number" min="1" max="1000000" value="${a.imageTokens??1024}"></label>
      <label>人工质量评级（0–100）<input required name="quality" min="0" max="100" type="number" value="${a.quality??0}"></label>
      ${field('cap','单次人民币上界（可留空）',a.cap,true)}</div>
      <small>无缓存优惠时填输入单价。上界请覆盖最长输入、输出、图片及所有附加费。价格只影响新调用。</small>
      ${tick('assume','接口未注明费用单位时，按本币种核账',a.assume)}
      ${tick('verified','已核实服务商单次费用上界（填写上界时必选）') }${submit('保存单价')}</form>`);
    form('#price-form',b=>save('costs',{...b,op:'price',version,quality:+b.quality,imageTokens:+b.imageTokens,assume:!!b.assume,verified:!!b.verified}));
  });
  bind('#price-history',()=>modal(`<section class="model-dialog"><h2>最近 100 次改价</h2>${table(['编号 / 时间','模型','币种 / 汇率','输入 / 输出 / 缓存','图片','上界'],r.history.map(({id,version,ts,config:a})=>
    tr(['#'+id+' · '+date(ts),names.get(version),a.currency+' / '+value(a.fx),[a.input,a.output,a.cached].map(value).join(' / '),value(a.image)+(a.images==='page'?'/张':'/百万'),money(a.cap)])))}</section>`));
  bind('[data-receipt]',el=>{
    const x=list.find(x=>x.request_id===el.dataset.receipt),pending=x.actual===null&&x.closed;
    modal(`<form class="model-dialog" id="receipt-form"><h2>${pending?'补录账单':'费用明细'} · ${money(x.actual)}</h2>
      <p>请求 ${esc(x.request_id)}<br>任务 ${esc(x.rid)}<br>${esc(names.get(x.version))} · 计价记录 ${x.price?'#'+x.price:'未配置'}</p>
      <p>输入 / 输出（含预估） ${x.prompt??'—'} / ${x.output??'—'} Token<br>缓存命中 ${x.cached??'—'} · 图片 ${x.image_tokens??'—'} Token</p>
      ${pending?field('amount','服务商最终费用（人民币元）')+'<label>对账依据<input name="note" required maxlength="100" placeholder="账单编号等，请勿填写密钥"></label>'+submit('确认核账'):''}</form>`);
    if(pending)form('#receipt-form',b=>save('costs',{op:'settle',requestId:x.request_id,...b}));
  });
}
