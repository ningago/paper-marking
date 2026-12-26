export async function reviewInbox(ctx,state={}){
  const {api,view,esc,date,heading,bind,go,math,modeName,me,modal,form,current,toast,reviseBatch}=ctx;
  const {rid,title,q='',page=1,done=false}=state;
  const params=new URLSearchParams({q,page,done:done?'1':'0'});
  if(rid)params.set('rid',rid);
  const data=await api('review-items?'+params);
  if(!current())return;
  const {items,pending,reviewed,pages}=data;
  const navigate=patch=>go('review',{...state,page:1,...patch});
  const excerpt=x=>`<div class="compare"><div><small>作答摘录</small><p>${math(x.evidence||'未找到作答')}</p></div>
    <div><small>待核原因</small><p>${math(x.reason||'需要人工核对')}</p>${x.check?`<small>${esc(x.check)}</small>`:''}</div></div>`;
  function card(x,i){
    const info=[x.batch?'逐题批阅':x.points?'按评分点批阅':modeName(x.mode),date(x.ts)];
    if(x.pages.length)info.push('第 '+x.pages.join('、')+' 页');
    return `<article class="card review-item">
      <div class="between"><div><h2>第 ${esc(x.label)} 题</h2><b>${esc(x.title)}</b></div>
      <div class="actions"><button data-report="${i}">原报告定位</button>
      ${x.batch&&me.pilot?`<button data-revise="${i}">修订或补页</button>`:''}
      <button class="primary" data-check="${i}">${done?'查看核对记录':'核对作答'}</button></div></div>
      <small>${esc(info.join('　·　'))}</small>${excerpt(x)}
      ${x.note||done?`<div class="source">${done?'已核对 · '+date(x.checked):'核对备注'}${x.note?`<p>${esc(x.note)}</p>`:''}</div>`:''}
      </article>`;
  }
  const empty=q?'没有匹配的题目':done?'还没有已核对的题目':reviewed?'已完成全部核对':'暂无待核题目';
  view.innerHTML=heading('识别核对','对照原卷核查作答和待核原因。记录仅自己可见，不改分、不扣点。',
    '<button class="link" id="practice">样例练习 ↗</button>')+`<section class="inbox">
    ${rid?`<div class="between source"><b>仅看本次批阅　${esc(title)}</b><button id="all-reports" class="link">查看全部批阅</button></div>`:''}
    <div class="between inbox-tools">
      <div class="switcher"><button data-done="0" aria-pressed="${!done}">待核　${pending}</button>
      <button data-done="1" aria-pressed="${done}">已核对　${reviewed}</button></div>
      <form id="filter-reviews"><input type="search" aria-label="按批阅名称或题号搜索" maxlength="100" placeholder="批阅名称或题号" value="${esc(q)}">
      <button>搜索</button>${q?'<button type="button" id="clear-search" class="link">清除</button>':''}</form>
    </div>
    ${items.length?items.map(card).join(''):`<div class="card inbox-empty"><h2>${empty}</h2>
      <p>${q?'试试其他批阅名称或题号。':done?'核对后的题目和备注会保留在这里。':'批阅完成后，标为「待核」的题目会自动出现在这里。'}</p>
      <div><button id="inbox-history">批阅记录</button><button class="primary" id="inbox-home">新建批阅</button></div></div>`}
    ${pages>1?`<div class="between inbox-tools"><button id="prev" ${data.page===1?'disabled':''}>上一页</button>
      <small>第 ${data.page} / ${pages} 页</small><button id="next" ${data.page===pages?'disabled':''}>下一页</button></div>`:''}
    </section>`;
  bind('#practice',()=>go('review','choices'));
  bind('#inbox-home',()=>go('home'));bind('#inbox-history',()=>go('history'));
  bind('#all-reports',()=>go('review',{done}));
  bind('#clear-search',()=>navigate({q:''}));
  bind('[data-done]',b=>navigate({done:b.dataset.done==='1'}));
  bind('#prev',()=>navigate({page:data.page-1}));bind('#next',()=>navigate({page:data.page+1}));
  view.querySelector('#filter-reviews').onsubmit=e=>{
    e.preventDefault();navigate({q:e.target.querySelector('input').value.trim()}).catch(e=>toast(e.message));
  };
  bind('[data-report]',b=>{
    const x=items[b.dataset.report];
    return go('report',x.rid,{pos:x.pos,state});
  });
  bind('[data-revise]',b=>reviseBatch(items[b.dataset.revise].rid));
  bind('[data-check]',b=>{
    const x=items[b.dataset.check];
    const originals=x.pages.filter(n=>ctx.original(x.rid,n));
    const preview=originals.map(n=>`<details class="review-preview"><summary>查看第 ${n} 页原图</summary>
      <img src="${ctx.original(x.rid,n)}" alt="第 ${n} 页原图"></details>`).join('');
    modal(`<form id="check-answer"><h2>核对第 ${esc(x.label)} 题</h2><small>${esc(x.title)}</small>
      ${excerpt(x)}${preview||(x.mode==='local'?'':'<small>原图未保存在服务器，请对照手边的原卷。</small>')}<label>修正内容或备注（选填）<textarea name="note" rows="4" maxlength="1000" placeholder="对照原卷，记录实际作答、缺页或判分疑问">${esc(x.note)}</textarea></label>
      <p>仅更新个人核对记录，原报告与分数保持不变。${x.batch&&me.pilot?'如需重新评分，请使用「修订或补页」。':''}</p>
      <p class="error" role="alert"></p><div class="actions">
      <button type="submit" class="primary">${done?'保存备注':'标为已核对'}</button>
      ${done?'<button type="button" id="reopen">恢复待核</button>':''}</div></form>`);
    const f=document.querySelector('#check-answer');
    let reopen=false;
    bind('#reopen',()=>{reopen=true;f.requestSubmit();});
    form('#check-answer',async({note})=>{
      const checked=!reopen;reopen=false;
      const restore=f.querySelector('#reopen');
      if(restore)restore.disabled=true;
      try{await api('review-items',{rid:x.rid,pos:x.pos,revision:x.revision,done:checked,note});}
      finally{if(restore)restore.disabled=false;}
      if(!current()||!f.isConnected)return;
      f.closest('dialog').close();
      await navigate({page:data.page});
      toast(checked?'已保存至「已核对」':'已恢复待核');
    });
  });
}
