import {accepts,associate,boxStyle,labelsOf,roles,rotateBox} from './regions.js';

// The ordinary upload path ignores annotations. Only the separate batch
// confirmation form can send a manifest to the server.
export function manualLayout(pages,{modal,esc,check}){
  let index=0,box=null,editing=null;
  const $=s=>document.querySelector('#modal '+s);
  for(const p of pages)p.annotations??={id:crypto.randomUUID(),type:p.type==='answer'?'mixed':p.type,rotation:0,regions:[]};
  const manifest=()=>pages.map(p=>p.annotations);
  const selected=()=>manifest()[index];
  const reset=()=>{box=null;editing=null;};
  function render(){
    const pg=selected(),angle=pg.rotation;
    const rows=associate(manifest());
    const active=pg.regions.find(r=>r.id===editing);
    const options=Object.keys(roles).filter(k=>accepts(pg.type,k));
    const item=(r,i)=>`<button data-region="${i}" style="${boxStyle(rotateBox(r.box,angle))}" aria-label="编辑 ${esc(r.labels.join('、'))} ${roles[r.role]}"><span>${esc(r.labels.join('、'))} · ${roles[r.role]} ${r.part}/${r.total}</span></button>`;
    const link=(row,ref)=>{
      const alternate=row.alternatives.includes(ref);
      const chosen=alternate&&row.answer.includes(ref);
      return `<button data-ref="${ref.id}" class="${chosen?'selected':''}">${roles[ref.role]}${ref.part} · P${ref.page}${chosen?' ✓':''}</button>${alternate&&!chosen?`<button data-use="${ref.id}">选用此份</button>`:''}`;
    };
    modal(`<div class="manual"><h2>手动标注版面</h2><p>在原页上拖出矩形。相同题号会自动关联，续页请填写段序。标注可导出。${check?'补全转写后可逐题批阅。':'逐题批阅仅向已开通且未暂停的试用账号开放。'}</p>
      ${check?`<button id="check-batch" class="primary" ${rows.length?'':'disabled'}>核对并逐题批阅 · 试用</button>`:''}
      <div class="manual-grid"><section><div class="between"><select id="mpage" aria-label="选择原页">${pages.map((p,i)=>`<option value="${i}" ${i===index?'selected':''}>第 ${i+1} 页 · ${esc(p.name)}</option>`).join('')}</select><button id="mrotate">旋转 90°</button></div>
      <div class="manual-scroll"><div id="mcanvas"><img draggable="false" alt="待标注材料" src="${pages[index].data}">${pg.regions.map(item).join('')}<i id="mrect" ${box?`style="${boxStyle(rotateBox(box,angle))}"`:'hidden'}></i></div></div></section>
      <section><form id="mform"><label>题号<input required maxlength="100" id="mlabel" placeholder="如 9、17(1)" value="${esc(active?.labels.join(',')??'')}"></label><label>用途<select id="mrole">${options.map(k=>`<option value="${k}" ${k===(active?.role??(pg.type==='mixed'?'answer':options[0]))?'selected':''}>${roles[k]}</option>`).join('')}</select></label>
      <small>共享材料可用逗号分隔多个题号。答卷入口支持题答同页。</small>
      <div class="between"><label>第几段<input id="mpart" type="number" min="1" max="32" required value="${active?.part??1}"></label><label>共几段<input id="mtotal" type="number" min="1" max="32" required value="${active?.total??1}"></label></div>
      <label>片段转写（选填）<textarea id="mtext" maxlength="2000" rows="2">${esc(active?.source??'')}</textarea></label>
      <p class="error"></p><button class="primary" id="madd">${active?'更新区域':'添加区域'}</button>${active?'<button type="button" id="mdelete">解除关联</button><button type="button" id="mcancel">取消</button>':''}</form>
      <div class="between"><h3>题答关联</h3><button id="mexport" ${rows.length?'':'disabled'}>导出 JSON</button></div>
      ${rows.map(r=>`<div class="mapping"><b>第 ${esc(r.label)} 题</b><div>${[...r.question,...r.answer,...r.alternatives.filter(a=>!r.answer.includes(a)),...r.shared,...r.rubric].map(ref=>link(r,ref)).join('')}</div><small class="warn">${esc(r.issues.join(' · '))}</small></div>`).join('')||'<p>尚未标注区域</p>'}</section></div></div>`);
    const surface=$('#mcanvas'),img=$('#mcanvas img'),rect=$('#mrect'),error=$('#mform .error');
    const fit=()=>{
      const aspect=img.naturalWidth/img.naturalHeight;
      if(!aspect)return;
      surface.style.aspectRatio=angle%180?1/aspect:aspect;
      img.style.width=(angle%180?aspect:1)*100+'%';
      img.style.transform=`translate(-50%,-50%) rotate(${angle}deg)`;
    };
    img.onload=()=>{
      fit();
      const area=$('.manual-scroll');
      if(active&&area&&rect.isConnected)area.scrollTop=rect.offsetTop-area.clientHeight/3;
    };fit();
    const point=e=>{
      const r=surface.getBoundingClientRect(),clamp=x=>Math.min(1,Math.max(0,x));
      return [clamp((e.clientX-r.left)/r.width),clamp((e.clientY-r.top)/r.height)];
    };
    let start;
    surface.onpointerdown=e=>{
      if(e.button!==0||e.target.closest('button'))return;
      surface.setPointerCapture(e.pointerId);start=point(e);rect.hidden=true;
    };
    surface.onpointermove=e=>{
      if(!start)return;
      const [x,y]=point(e),[a,b]=start;
      const drawn=[Math.min(a,x),Math.min(b,y),Math.abs(a-x),Math.abs(b-y)];
      rect.hidden=false;rect.style.cssText=boxStyle(drawn);
      box=drawn[2]<.01||drawn[3]<.01?null:rotateBox(drawn,(360-angle)%360);
    };
    surface.onpointerup=e=>{surface.onpointermove(e);start=null;};
    surface.onpointercancel=()=>{start=null;box=null;rect.hidden=true;};
    function edit(id){index=manifest().findIndex(p=>p.regions.some(r=>r.id===id));editing=id;box=selected().regions.find(r=>r.id===id).box;render();}
    for(const el of surface.querySelectorAll('button'))el.onclick=()=>edit(pg.regions[Number(el.dataset.region)].id);
    for(const el of document.querySelectorAll('#modal [data-ref]'))el.onclick=()=>edit(el.dataset.ref);
    for(const el of document.querySelectorAll('#modal [data-use]'))el.onclick=()=>{
      const row=rows.find(r=>r.alternatives.some(a=>a.id===el.dataset.use));
      for(const page of manifest())for(const region of page.regions){
        if(row.alternatives.some(a=>a.id===region.id))region.chosen=region.id===el.dataset.use;
      }
      reset();render();
    };
    $('#mpage').onchange=e=>{index=Number(e.target.value);reset();render();};
    $('#mrotate').onclick=()=>{pg.rotation=(pg.rotation+90)%360;reset();render();};
    if(active){
      $('#mdelete').onclick=()=>{pg.regions=pg.regions.filter(x=>x.id!==editing);reset();render();};
      $('#mcancel').onclick=()=>{reset();render();};
    }
    $('#mform').onsubmit=e=>{
      e.preventDefault();
      try{
        if(!box)throw Error('请在原页上拖出标注框');
        const region={id:editing??crypto.randomUUID(),labels:labelsOf($('#mlabel').value),role:$('#mrole').value,box,
          part:Number($('#mpart').value),total:Number($('#mtotal').value),source:$('#mtext').value.trim()};
        const regions=active?pg.regions.map(x=>x.id===editing?region:x):[...pg.regions,region];
        associate(manifest().map(p=>p===pg?{...p,regions}:p));
        pg.regions=regions;reset();render();
      }catch(e){error.textContent=e.message;}
    };
    if(check)$('#check-batch').onclick=()=>check(manifest());
    $('#mexport').onclick=()=>{
      const payload={schema:'manual-layout/1.2-B',pages:manifest(),rows};
      const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
      const a=document.createElement('a');a.href=url;a.download='math-layout.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
    };
  }
  render();
}
