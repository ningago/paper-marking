const reasons={manual:'人工暂停',paper:'错卷或版本不匹配',billing:'重复扣点或账目异常',missing:'清单漏题或重复计分',checked:'已复查并恢复'};
const duration=x=>x.n?`${(x.mean/1000).toFixed(1)} 秒 · ${x.n} 批`:'—';
const fee=x=>[...x.amounts.map(a=>`${a.amount} ${a.unit}`),...(x.missing?[`${x.missing} 次未知`]:[])].join(' / ')||'—';
const fraction=(a,b)=>b?`${a} / ${b}`:'—';
export async function pilotPage({view,heading,table,api,esc,date,bind,current,go,toast}){
  const {accounts,state,metrics,log}=await api('pilot');if(!current())return;
  const enabled=state.action==='enable',pair=metrics.paired,d=pair.diff;
  const rows=[['整题 · 主动对照',metrics.classic],['逐题 · 全部',metrics.batch],['已配对 · 整题',pair.classic],['已配对 · 逐题',pair.batch]];
  const cells=(label,values)=>`<tr><td>${label}</td>${values.map(v=>`<td>${esc(v)}</td>`).join('')}</tr>`;
  view.innerHTML=heading('逐题试用','数学 · v1.2-D　仅显示汇总结果，试用权限与站内点数分别管理。','<button id="pilot-refresh">更新统计</button>')+`
  <div class="pilot-grid"><section class="card"><h2 class="${enabled?'gain':'warn'}">${enabled?'开放给试用账号':'已暂停新任务'}</h2>
    <p>${enabled?'管理员和已开通的普通账号可以新建逐题批阅。':reasons[state.reason]+'。复查异常及退款后方可恢复。'}已提交的任务可继续或结束，历史仍可查看和导出。</p>
    <div class="pilot-actions">${enabled?`<select id="stop-reason" aria-label="暂停原因">${['manual','billing','paper','missing'].map(k=>`<option value="${k}">${reasons[k]}</option>`).join('')}</select>`:''}
    <button id="pilot-toggle" class="${enabled?'loss':'primary'}">${enabled?'暂停新任务':'恢复试用'}</button></div></section>
    <section class="card"><h2>试用账号 · ${accounts.length}</h2><form id="pilot-grant" class="pilot-actions"><input required maxlength="32" aria-label="普通账号" placeholder="已注册的普通账号" pattern="[a-z0-9_]{3,32}"><button class="primary">开通试用</button></form>
    <div class="pilot-users">${accounts.map(name=>`<button data-revoke-pilot="${esc(name)}" title="取消试用">${esc(name)}　×</button>`).join('')||'<small>尚未开通普通账号</small>'}</div></section></div>
  <section class="card"><h2>同页对照</h2>
    <p>已配对 ${pair.batch.jobs} 批，其中 ${pair.complete} 批可比较。仅按相同题号和满分比较已判项。两份结果都可能有误。</p>
    ${table(['同分 / 均已判','平均绝对分差','仅整题列出','仅逐题列出','满分不同','含未判项','选项差异 / 可比'],[cells(fraction(d.same,d.both),[d.both?(d.delta/d.both).toFixed(2)+' 分':'—',d.oldOnly??'—',d.newOnly??'—',d.fullMismatch??'—',d.unscored??'—',fraction(d.choiceDiff,d.choices)])])}
    <small>选项差异只比较整题作答摘录和核对后文字均为明确选项的题。不同题号范围须人工复查。此处无法测定真实识别准确率。</small></section>
  <section class="card"><h2>处理时间与人工核对</h2>
    ${table(['流程','完成 / 总批次','失败','取消或过期','平均首分','平均用时','平均核对','改动片段'],rows.map(([k,x])=>cells(k,[fraction(x.complete,x.jobs),x.failed,x.cancelled,duration(x.first),duration(x.elapsed),duration(x.manual),x.edits.n?x.edits.total+' / '+x.edits.n+' 批':'—'])))}
    <small>首分与结束时间从提交起算，含中断等待。人工时间由浏览器记录，改动片段按进入核对页后的文字变化计数。已配对行是上方两组的子集。</small></section>
  <section class="card"><h2>调用与费用</h2>${table(['流程','站内结算','模型请求','已知 tokens','用量覆盖','已知费用与缺失'],rows.map(([k,x])=>cells(k,[x.points+' 点',x.calls,x.tokenCalls?x.tokens:'—',fraction(x.tokenCalls,x.calls),fee(x)])))}
    <small>包含未完成、失败与取消的调用。平台未注明单位的费用仅列原值。请以供应商账单为准。</small></section>
  <section class="card"><h2>最近开关记录</h2>${table(['时间','操作','原因'],log.map(x=>cells(date(x.ts),[x.action==='enable'?'恢复':'暂停',reasons[x.reason]])))}</section>`;
  async function submit(body){await api('pilot',body);if(current())await go('pilot');}
  bind('#pilot-refresh',()=>go('pilot'));
  bind('#pilot-toggle',()=>{
    if(confirm(enabled?'暂停所有账号的新逐题任务和报告修订？原整题批阅仍可用。':'已复查异常、核对账目并确认恢复试用？'))return submit({op:enabled?'pause':'enable',reason:view.querySelector('#stop-reason')?.value,checked:!enabled,revision:state.id});
  });
  bind('[data-revoke-pilot]',el=>{if(confirm('取消该账号的逐题试用权限？'))return submit({op:'revoke',name:el.dataset.revokePilot});});
  view.querySelector('#pilot-grant').onsubmit=e=>{e.preventDefault();submit({op:'grant',name:e.target.querySelector('input').value}).catch(err=>toast(err.message));};
}
