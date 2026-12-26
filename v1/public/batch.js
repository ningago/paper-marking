import {costText} from './costs.js';
import {associate,roles} from './regions.js';
const $=s=>document.querySelector(s);
const opts=(map,value)=>Object.entries(map).map(([k,v])=>`<option value="${k}" ${k===value?'selected':''}>${v}</option>`).join('');
const states={queued:'排队',running:'处理中',graded:'已判',pending:'待核',failed:'技术失败'};
const stages={rules:'制定规则',judge:'核对证据',explain:'生成解法','check-rules':'复核规则','check-judge':'复核证据'};
const kinds={written:'解答',multi:'多选',single:'单选',fill:'填空'};
const modes={detail:'详细批改',quick:'快速批改'};
const decisions={'':'请选择',confirm:'已核对',blank:'确认未答',hold:'保留待核'};
export async function fingerprint(data){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}
function showCrop(canvas,src,ref,rotation){
  const img=new Image();
  img.onload=()=>{
    const [x,y,w,h]=ref.box.map((n,i)=>n*(i%2?img.height:img.width));
    canvas.width=rotation%180?h:w;canvas.height=rotation%180?w:h;
    const ctx=canvas.getContext('2d');
    ctx.translate(canvas.width/2,canvas.height/2);ctx.rotate(rotation*Math.PI/180);
    ctx.drawImage(img,x,y,w,h,-w/2,-h/2,w,h);
  };
  img.src=src;
}
export function batchForm({modal,esc,math,api,images,open,back,started},draft){
  const rows=associate(draft.pages).sort((a,b)=>a.label.localeCompare(b.label,'en',{numeric:true}));
  const seen=new Set();
  const fields=r=>[...r.shared,...r.question,...r.answer,...r.rubric].map(ref=>{
    const repeated=seen.has(ref.id);seen.add(ref.id);
    const header=`${roles[ref.role]} · P${ref.page}${ref.total>1?' · '+ref.part+'/'+ref.total:''}`;
    if(repeated)return `<small>${header} · 与第 ${esc(ref.labels.join('、'))} 题共用上方转写</small>`;
    const crop=images.get(ref.pageId)?`<details data-crop="${ref.id}"><summary>对照原图 · ${header}</summary><canvas></canvas></details>`:'';
    return `${crop}<label>${header}<textarea data-region-text="${ref.id}" rows="2" maxlength="2000">${esc(ref.source)}</textarea></label><div class="formula">${math(ref.source)}</div>`;
  }).join('');
  const cards=rows.map(({label,issues,...r},i)=>{
    const prev=draft.options?.find(o=>o.label===label);
    const siblings=rows.slice(0,i).filter(x=>x.label.split('(')[0]===label.split('(')[0]);
    return `<section class="batch-row" data-key="${label}"><div class="batch-grid"><h3>第 ${label} 题</h3>
      <label>题型<select name="kind">${opts(kinds,prev?.kind)}</select></label>
      <label>满分<input name="max" type="number" min="0.5" max="300" step="0.5" placeholder="待核" value="${prev?.max??''}"></label>
      <label>逐项确认<select required name="state">${opts(decisions,'')}</select></label></div>
      ${issues.length?`<p class="warn">${esc(issues.join('、'))}。缺失材料将保留待核。</p>`:''}
      ${siblings.length?`<div class="depends">作答依赖 ${siblings.map(x=>`<label><input type="checkbox" value="${x.label}" ${prev?.depends.includes(x.label)?'checked':''}>第 ${x.label} 问</label>`).join('')}</div>`:''}
      ${fields(r)}</section>`;
  }).join('');
  modal(`<div class="batch-form"><h2>逐题核对 · 数学试用</h2><p>仅处理已标注的题目。请补全转写，包括必要图表信息。多选用连续字母，如 ACD。无法完整转写时请保留待核。</p>
    <form id="batch-form"><div class="between"><label>批阅名称<input name="title" required maxlength="70" value="${esc(draft.title)}"></label><label>方式<select name="mode" ${draft.parent||draft.compareRid?'disabled':''}>${opts(modes,draft.mode)}</select></label></div>
    ${draft.compareRid?'<p class="warn">同页对照 · 请覆盖与整题基线相同的题目范围。本站汇总两次结果的差异及用量。</p>':''}
    ${draft.parent?'<label>修订原因<input required maxlength="200" name="reason" placeholder="例如补充第 17 题续页"></label>':''}
    ${cards}<div class="batch-footer"><p>核对清单会将标注和转写发送至本站，供试用统计的核对时长、改动片段数和模型用量仅汇总展示。确认点数后才向云端发送所需文字，原图留在浏览器。请先移除个人信息。</p><p class="error"></p><div class="between"><button type="button" id="back-layout">${draft.parent?'返回报告':'返回标注'}</button><button class="primary" type="submit">核对范围与点数</button></div></div></form></div>`);
  const form=$('#batch-form'),button=form.querySelector('[type=submit]'),error=form.querySelector('.error');
  $('#back-layout').onclick=back;
  const regions=draft.pages.flatMap(p=>p.regions);
  const initial=regions.map(r=>r.source.trim());
  for(const el of form.querySelectorAll('[data-crop]'))el.ontoggle=()=>{
    const canvas=el.querySelector('canvas');
    if(!el.open){canvas.width=0;return;}
    const page=draft.pages.find(p=>p.regions.some(r=>r.id===el.dataset.crop));
    showCrop(canvas,images.get(page.id),page.regions.find(r=>r.id===el.dataset.crop),page.rotation);
  };
  form.oninput=e=>{
    const el=e.target;
    if(el.name==='state')return;
    const region=regions.find(r=>r.id===el.dataset.regionText);
    if(region){region.source=el.value;el.parentElement.nextElementSibling.innerHTML=math(el.value);}
    const labels=region?[...region.labels]:[el.closest('section')?.dataset.key];
    for(const row of form.querySelectorAll('section')){
      if([...row.querySelectorAll('input:checked')].some(x=>labels.includes(x.value)))labels.push(row.dataset.key);
      if(labels.includes(row.dataset.key))row.querySelector('[name=state]').value='';
    }
  };
  const rid=crypto.randomUUID();
  form.onsubmit=async e=>{
    e.preventDefault();error.textContent='';button.disabled=true;
    const options=[...form.querySelectorAll('section')].map(s=>({label:s.dataset.key,kind:s.querySelector('[name=kind]').value,
      max:Number(s.querySelector('[name=max]').value)||null,state:s.querySelector('[name=state]').value,
      depends:[...s.querySelectorAll('input:checked')].map(el=>el.value)}));
    const edits=regions.filter((r,i)=>r.source.trim()!==initial[i]).length;
    const data={subject:'math',rid,compareRid:draft.compareRid,manual:Math.round(performance.now()-started),edits,pages:draft.pages,options,parent:draft.parent,reason:form.elements.reason?.value,
      title:form.elements.title.value,mode:form.elements.mode.value};
    let sent=false;
    try{
      form.inert=true;
      for(const page of draft.pages){
        if(!page.fingerprint&&images.get(page.id))page.fingerprint=await fingerprint(images.get(page.id));
      }
      const p=await api('batch',{...data,action:'preview'});
      if(!form.isConnected||!$('#modal').open)return;
      if(!p.status){
        const info=[`本批 ${options.length} 项 · ${modes[data.mode]} · 预留 ${p.cost} 点`,
          p.destinations?.length?'接收方 · '+p.destinations.join('、'):'',
          costText(p.estimate),
          p.send.length?'发送云端的题号（含必要前问上下文） '+p.send.join('、'):'本地重算，无云端请求',
          p.reuse.length?'复用原结果 '+p.reuse.join('、'):'',...p.hold.map(x=>`第 ${x.label} 题待核 · ${x.reason}`),
          '云端可能按题分多次调用。无有效新评分、取消、超期或恢复仍失败时释放预留。已发送的材料无法撤回。请确认有权使用这些材料。'].filter(Boolean).join('\n');
        if(!confirm(info))return;
        sent=true;await api('batch',{...data,action:'start',cost:p.cost,consent:p.consent});
      }
      $('#modal').close();await open(rid,draft.pages);
    }catch(e){error.textContent=e.message+(sent?'。若网络中断，请先检查批阅记录。':'');}
    finally{button.disabled=false;form.inert=false;}
  };
}

export async function batchProgress({api,view,current,go,esc,table,date,heading},rid){
  let p,stopping=false;
  const command=(action,consent)=>api('batch',{action,rid,step:p.step,consent});
  const refresh=()=>api('batch?rid='+encodeURIComponent(rid));
  const label=r=>r.score===null?'—':`${r.score} / ${r.max}`;
  function render(){
    const count=p.rows.filter(x=>['pending','graded'].includes(x.state)).length;
    const partial=p.status==='partial';
    view.innerHTML=heading(p.title,`${modes[p.mode]} · 已处理 ${count} / ${p.rows.length} 项 · 已预留 ${p.cost} 点`)+`<section class="card">
      <div class="between"><h2>${partial?'部分题目需要恢复':'正在逐题批阅'}</h2><button id="end-batch">结束并释放预留</button></div>
      <p>进度已保存。可从批阅记录继续，恢复期限至 ${date(p.expires)}。</p>
      ${table(['题号','进度','已判分数','请求次数','说明'],p.rows.map(r=>`<tr><td>${esc(r.label)}</td><td>${states[r.state]}</td><td>${label(r)}</td><td>${r.attempts}</td><td>${esc([stages[r.stage],r.reason].filter(Boolean).join(' · '))}</td></tr>`))}
      ${p.legacy?'<div class="source">升级前的批次需确认后续接收方。'+(p.legacy.ready?esc(p.legacy.destinations.join('、'))+' <button id="bind-model">确认并继续</button>':'当前模型不可用，可稍后再试或结束批次。')+'</div>':''}
      ${partial&&!p.legacy?'<p>仅补失败阶段，可恢复一次，不另扣点。上次请求可能已由供应商处理。</p><button class="primary" id="resume-batch">仅恢复失败项</button>':''}
      ${p.backup?'<button id="resume-alt">改用备用模型恢复</button>':''}
      <p class="error" id="batch-error"></p><button id="batch-refresh" hidden>重新读取进度</button></section>`;
    $('#batch-refresh').onclick=()=>go('batch',rid);
    $('#end-batch').onclick=async()=>{
      if(!confirm('保留已完成结果，释放本次预留。已发出的请求无法撤回，确定结束？'))return;
      stopping=true;
      try{await command('cancel');if(current())await go('report',rid);}catch(e){failed(e);}
    };
    if(p.backup)$('#resume-alt').onclick=async()=>{
      if(!confirm('将失败阶段的必要转写发送给 '+p.backup.destinations.join('、')+'。使用本批唯一恢复机会，仍可能产生 API 费用。继续？'))return;
      try{p=await command('resume',p.backup.consent);await pump();}catch(e){failed(e);}
    };
    if(p.legacy?.ready)$('#bind-model').onclick=async()=>{
      try{p=await command('bind',p.legacy.consent);await pump();}catch(e){failed(e);}
    };
    if(partial&&!p.legacy)$('#resume-batch').onclick=async e=>{
      e.target.disabled=true;
      try{p=await command('resume');await pump();}catch(e){failed(e);}
    };
  }
  function failed(e){
    if(!current())return;
    if(!$('#batch-error'))view.innerHTML='<section class="card"><p class="error" id="batch-error"></p><button id="batch-refresh">重新读取进度</button></section>';
    $('#batch-error').textContent=e.message+'。请重新读取进度，系统不会自动补发未知请求。';
    $('#batch-refresh').hidden=false;$('#batch-refresh').onclick=()=>go('batch',rid);
  }
  async function pump(){
    while(current()&&!stopping){
      if(p.status==='done')return go('report',rid);
      if(!p.legacy&&!p.busy&&p.status==='grading'){
        const first=p.rows.find(r=>r.state==='queued');
        if(first)for(const r of p.rows){
          if(r.state==='queued'&&r.stage===first.stage&&r.label.split('(')[0]===first.label.split('(')[0])r.state='running';
        }
      }
      render();if(p.legacy||p.status==='partial')return;
      if(p.busy){await new Promise(r=>setTimeout(r,1200));if(!current()||stopping)return;p=await refresh();}
      else p=await command('step');
    }
  }
  try{p=await refresh();await pump();}catch(e){if(!stopping)failed(e);}
}
