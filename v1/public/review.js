import {pageView,layoutEditor} from './layout-view.js';
import {counts,changed,conflict,eligible,fields,risk,states} from './review-state.js';

const letters=[...'ABCD'];
const names={choices:'多选题核对',gaps:'填空题与缺页'};
const filters={all:'全部题目',open:'待确认',risk:'需单独核对',missing:'缺页',conflict:'题目冲突',hold:'待核',excluded:'已排除'};
const matches=(r,f)=>f==='all'||(f==='risk'?!!risk(r)&&r.state==='open':f==='missing'?r.missing:f==='conflict'?(conflict(r)||!!r.blocked||r.materialConflict):r.state===f);

// The only material displayed here is the fixed mock sheet served with the
// draft. The user can revisit an original row without changing an edit.
export async function reviewScreen({view,api,esc,math,toast,go,lock,current},name='choices') {
  let draft=await api('review',{action:'open',name});
  if(!current())return;
  let pageId=null;
  const examples={...names,...draft.layoutNames};
  let chosen=draft.rows.find(x=>x.state==='open')?.id??draft.rows[0].id;
  let filter='all',paper='answer',zoom=1,dirty=false,waiting=false,showStem=false;
  const find=sel=>view.querySelector(sel);
  const row=()=>draft.rows.find(x=>x.id===chosen);
  const editList=()=>draft.rows.map(({id,stem,max,answer})=>({id,stem,max,answer}));
  const filtered=()=>draft.rows.filter(r=>matches(r,filter));
  const materialDirty=()=>[...view.querySelectorAll('[data-shared]')].some(x=>x.value!==draft.layout.materials[x.dataset.shared]);
  function choose(id,stay=false){
    chosen=id;if(!stay)pageId=null;
    if(!matches(row(),filter))filter='all';
    showStem=false;render();
  }
  function change(field,value){
    const r=row();
    if(r[field]===value)return;
    r[field]=value;r.state='open';r.confirmedAt=null;dirty=true;
    if(!matches(r,filter))filter='all';
    refresh();
  }
  async function perform(action,extra={}){
    if(waiting)return;
    if(action==='reset'&&!confirm('清空当前样例的核对稿并恢复初始转写？已生成的报告会保留。'))return;
    waiting=true;lock(true);find('.review').inert=true;
    let report;
    try{
      const request=operation=>api('review',{action:operation,name,rid:draft.rid,revision:draft.revision,id:chosen,...extra,
        ...(['submit','reset'].includes(operation)?{}:{edits:editList()})});
      if(action==='submit'){
        if(dirty){draft=await request('save');dirty=false;}
        report=await request(action);
      }else{
        draft=await request(action);dirty=false;
        if(action==='reset')pageId=null;
        if(action==='supplement')pageId=draft.layout.pages.at(-1).id;
        if(action==='chooseAnswer')pageId=row().refs.find(x=>x.id===extra.region).pageId;
        if(action==='reset'){filter='all';chosen=draft.rows[0].id;paper='answer';zoom=1;}
        if(action==='save')toast('核对结果已保存，24 小时内可继续。');
        if(['confirm','blank','hold','exclude','bulk'].includes(action)){
          const i=draft.rows.findIndex(r=>r.id===chosen);
          const order=draft.rows.slice(i+1).concat(draft.rows.slice(0,i+1));
          const next=order.find(r=>r.state==='open'&&matches(r,filter));
          if(next){chosen=next.id;pageId=null;}
        }
        if(!matches(row(),filter))filter='all';
        showStem=false;render();
      }
    }catch(e){toast(e.message);}
    finally{waiting=false;lock(false);find('.review').inert=false;}
    if(report)await go('report',report.rid);
  }
  function refresh(){
    const stats=counts(draft.rows),r=row();
    find('#review-stats').innerHTML=`<span>应批 <b>${stats.total}</b></span><span>已匹配 <b>${stats.matched}</b></span><span>待确认 <b>${stats.open}</b></span><span>待核 <b>${stats.hold}</b></span><span>排除 <b>${stats.excluded}</b></span>`;
    find('#review-filter').value=filter;
    for(const option of find('#review-filter').options)option.disabled=!draft.rows.some(x=>matches(x,option.value));
    find('#question-nav').innerHTML=filtered().map(x=>`<button data-pick="${x.id}" aria-current="${chosen===x.id}"><span>第 ${x.label} 题${changed(x)?'<small>已修订</small>':''}</span><span class="state ${x.state}">${states[x.state]}</span></button>`).join('')||'<p>没有符合条件的题目</p>';
    find('#save-status').textContent=dirty?'修改尚未保存':draft.revision?'已保存 · 24 小时有效':'固定转写 · 本地核分';
    find('[data-act=bulk]').disabled=!draft.rows.some(eligible);
    const pendingGroup=draft.rows.some(r=>r.unselected&&r.state!=='excluded');
    find('[data-act=submit]').disabled=!!stats.open||!stats.ready||pendingGroup;
    find('#ready-status').textContent=pendingGroup?'请指定选做题或排除整组':stats.open?`还需处理 ${stats.open} 题`:stats.ready?`已确认 ${stats.ready} 题，待核 ${stats.hold} 题`:'请至少确认一道题';
    find('#current-state').textContent=states[r.state];
    find('#issue').textContent=risk(r)||'请核对题干、分值和作答。';
    find('#transcript').innerHTML=math(r.answer||'—');
    find('#stem-preview').innerHTML=math(r.stem);
    find('#max-label').textContent=r.max||'—';
    if(find('[data-act=blank]'))find('[data-act=blank]').disabled=conflict(r)||!!r.answer||r.state==='blank';
    find('[data-act=confirm]').disabled=!!r.blocked||r.missing||conflict(r)||!r.answer.trim()||r.state==='confirmed';
    find('[data-act=restore]').disabled=!changed(r);
  }
  function source(){
    if(draft.layout)return pageView(draft,row(),pageId,zoom,esc,math);
    const answer=paper==='answer';
    const example=x=>{
      if(!answer)return `<div class="question-print">${math(x.original.stem)} <small>（${esc(x.original.max)} 分）</small>${x.options.map((v,i)=>`<div>${letters[i]}．${math(v)}</div>`).join('')}</div>`;
      if(x.missing)return '<span class="missing">未上传对应答卷页</span>';
      if(x.kind==='fill')return `<span class="written">${esc(x.source)}</span>`;
      return `<span class="bubbles">${letters.map(c=>`<span class="${x.source.includes(c)?'filled':''}">${c}</span>`).join('')}</span>`;
    };
    return `<div class="source-tools"><div>${['answer','question'].map(t=>`<button data-sheet="${t}" aria-pressed="${paper===t}">${t==='answer'?'答卷':'题目'}</button>`).join('')}</div><div><button data-zoom="-1" aria-label="缩小" ${zoom===1?'disabled':''}>−</button><small>${Math.round(zoom*100)}%</small><button data-zoom="1" aria-label="放大" ${zoom===2?'disabled':''}>＋</button></div></div>
      <div class="page-scroll"><div class="mock-page" style="width:${zoom*100}%;font-size:${zoom}em">
        <div class="sheet-title">数学练习${answer?'答题卡':'试题'}<small>自拟样例　/　第 1 页</small></div>
        <div class="sheet-section">${name==='choices'?'多项选择题':'填空题'}</div>
        ${draft.rows.map(x=>`<button class="paper-line" data-pick="${x.id}" aria-current="${x.id===chosen}"><b>${x.label}.</b>${example(x)}</button>`).join('')}
        <div class="sheet-end">—　1　—</div>
      </div></div><small class="page-tip">点击原页题号可切换核对项</small>`;
  }
  function editor(){
    const r=row();
    const inactive=r.unselected&&draft.layout.groups[r.group];
    const answer=r.kind==='multi'?`<div class="ticks">${letters.map(c=>`<label><input type="checkbox" data-letter="${c}" ${r.answer.includes(c)?'checked':''}>${c}</label>`).join('')}</div>`:
      r.kind==='written'?`<textarea id="edit-answer" aria-label="跨页作答" maxlength="80" rows="3" ${r.missing?'disabled':''}>${esc(r.answer)}</textarea>`:
      `<input aria-label="修订作答" id="edit-answer" maxlength="80" placeholder="填写整数、小数或分数" ${r.blocked||r.missing?'disabled':''} value="${esc(r.answer)}">`;
    return `<div class="between"><h2>第 ${r.label} 题 · ${r.kind==='multi'?'多选':r.kind==='written'?'证明':'填空'}</h2><small id="current-state"></small></div>
      <p id="issue" class="risk-text"></p>${draft.layout?layoutEditor(draft,r,esc):''}
      <div class="between original-read"><small>原始转写</small><b>${math(r.original.answer||'—')}</b></div>
      <div class="between"><h3>核对作答</h3><b class="gain" id="transcript"></b></div>${answer}
      <details id="edit-stem" ${showStem?'open':''}><summary>核对题干与满分 · <span id="max-label"></span> 分</summary>
        <label>题干源码<textarea id="edit-question" maxlength="300" rows="2">${esc(r.stem)}</textarea></label>
        <p id="stem-preview"></p><label>满分<input id="edit-max" maxlength="6" value="${esc(r.max)}"></label>
      </details>
      <div class="row-actions"><button class="primary wide" data-act="confirm">确认本题</button>
        ${r.source===''?'<button class="wide" data-act="blank">确认未答</button>':''}
        <div><button data-act="hold" ${r.unselected?'disabled':''}>保留待核</button><button data-act="exclude">排除本题</button></div>
        <div><button class="link" data-act="restore">还原转写</button><button class="link" data-act="reopen" ${r.state==='open'||inactive?'disabled':''}>重新核对</button></div>
      </div>`;
  }
  function render(){
    view.innerHTML=`<div class="review"><div class="between review-title"><div><h1>样例练习</h1><p>固定转写练习 · 对照样例原页修正错读，核对时不显示参考答案。</p></div>
      <button data-back="inbox" class="link">返回我的核对列表</button><select aria-label="切换核对样例" id="review-example">${Object.entries(examples).map(([k,v])=>`<option value="${k}" ${name===k?'selected':''}>${v}</option>`).join('')}</select></div>
      <div class="between review-summary"><strong>范围　${draft.rows[0].label}–${draft.rows.at(-1).label} 题</strong><div id="review-stats"></div></div>
      <div class="review-grid"><section class="check-nav"><h2>题目清单</h2>
        <select aria-label="筛选题目" id="review-filter">${Object.entries(filters).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select>
        <div id="question-nav"></div><button data-act="bulk">确认普通项</button><small>多选、异常与已修订项需逐题确认。</small></section>
        <section class="review-paper">${source()}</section><section class="check-edit">${editor()}</section></div>
      <div class="review-foot"><div><b id="ready-status"></b><small id="save-status"></small></div><div><button class="link" data-act="reset">重置样例</button><button data-act="save">保存核对结果</button><button data-act="submit" class="primary">开始批阅 · 0 点</button></div></div></div>`;
    refresh();
    const panel=find('.review');
    panel.onclick=async e=>{
      const b=e.target.closest('button');if(!b||waiting)return;
      if(b.dataset.back)return go('review').catch(e=>toast(e.message));
      const {pick,sheet,zoom:step,act}=b.dataset;
      if(materialDirty()&&b.dataset.layout!=='material')return toast('请先更新共享材料。');
      if(b.dataset.jump){pageId=b.dataset.jump;render();return;}
      if(b.dataset.layout){
        const key=b.dataset.value;
        const extra=b.dataset.layout==='rotate'?{pageId:key}:b.dataset.layout==='material'?{region:key,value:find(`[data-shared="${key}"]`).value}:{region:key};
        return perform(b.dataset.layout,extra);
      }
      if(pick)return choose(pick,b.classList.contains('region-box'));
      if(sheet||step){if(sheet)paper=sheet;else zoom+=Number(step)*.25;render();return;}
      if(act==='restore'){for(const key of fields)change(key,row().original[key]);render();return;}
      if(act && e.detail>1)return;
      if(act)try{await perform(act);}catch(err){toast(err.message);}
    };
    if(draft.layout){
      const picker=find('#layout-page');pageId=picker.value;
      picker.onchange=()=>{pageId=picker.value;render();};
      for(const input of view.querySelectorAll('[data-shared]'))input.oninput=()=>{
        picker.disabled=find('#review-filter').disabled=materialDirty();
        find('#save-status').textContent=materialDirty()?'共享转写待更新':dirty?'修改尚未保存':'固定转写 · 本地核分';
      };
    }
    find('#review-filter').onchange=e=>{filter=e.target.value;const first=filtered()[0];if(first)choose(first.id);else refresh();};
    find('#review-example').onchange=async e=>{
      const next=e.target.value;
      e.target.value=name;
      try{await go('review',next);}catch(err){toast(err.message);}
    };
    find('#edit-stem').ontoggle=e=>{if(e.target.isConnected)showStem=e.target.open;};
    for(const [selector,key] of [['#edit-question','stem'],['#edit-max','max'],['#edit-answer','answer']]){
      const el=find(selector);if(el)el.oninput=()=>change(key,el.value);
    }
    for(const el of view.querySelectorAll('[data-letter]'))el.onchange=()=>change('answer',letters.filter(c=>find(`[data-letter=${c}]`).checked).join(''));
    const active=find('.paper-line[aria-current=true],.region-box[aria-current=true]'),scroll=find('.page-scroll');
    if(active)scroll.scrollTop=active.getBoundingClientRect().top-scroll.getBoundingClientRect().top-(scroll.clientHeight-active.offsetHeight)/2;
  }
  render();
  return ()=>dirty||materialDirty();
}
