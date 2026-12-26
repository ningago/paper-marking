import {pageTypes,roles,boxStyle} from './regions.js';

export function pageView(draft,row,pageId,zoom,esc,math){
  const {pages}=draft.layout;
  const page=pages.find(p=>p.id===pageId)??pages.find(p=>p.regions.some(r=>r.role==='shared'&&r.labels.includes(row.label)))??pages.find(p=>p.regions.some(r=>r.labels.includes(row.label)&&r.role==='answer'))??pages[0];
  const options=pages.map((p,i)=>`<option value="${p.id}" ${p===page?'selected':''}>${i+1} · ${pageTypes[p.type]}</option>`).join('');
  const tilt=page.regions.find(x=>x.upright!==undefined)?.upright;
  const angle=(page.rotation-(tilt??0)+360)%360;
  const draw=r=>{
    const active=r.labels.includes(row.label);
    const target=active?row:draft.rows.find(x=>r.labels.includes(x.label));
    const fig=r.figure==='triangle'?`<svg viewBox="0 0 170 106" aria-label="直角三角形 ABC"><path d="M35 12V90H139Z M35 78H47V90" fill="none" stroke="currentColor" stroke-width="2"/><text x="20" y="14">A</text><text x="143" y="96">B</text><text x="20" y="99">C</text><text x="17" y="55">3</text><text x="84" y="105">4</text></svg>`:'';
    const choices=r.options?.map((v,i)=>`${'ABCD'[i]}. ${esc(v)}`).join('　')??'';
    return `<button class="region-box ${r.small?'tiny':''} ${r.low?'faint':''}" data-pick="${target.id}" aria-current="${active}" style="${boxStyle(r.box)}">
      <span>${esc(r.labels.join('、'))}　${roles[r.role]}${r.total?` ${r.part}/${r.total}`:''}</span>
      ${fig||math(r.source||'________')}${choices?`<div>${choices}</div>`:''}</button>`;
  };
  return `<div class="source-tools"><select id="layout-page" aria-label="查看第几页">${options}</select>
    ${tilt!==undefined?`<button data-layout="rotate" data-value="${page.id}">旋转 90°</button>`:''}
    <div><button data-zoom="-1" aria-label="缩小" ${zoom===1?'disabled':''}>−</button><small>${zoom*100}%</small><button data-zoom="1" aria-label="放大" ${zoom===2?'disabled':''}>＋</button></div></div>
    <div class="page-scroll"><div class="layout-frame" style="width:${zoom*100}%;aspect-ratio:${angle%180?'4/3':'3/4'}">
    <div class="layout-sheet" style="transform:translate(-50%,-50%) rotate(${angle}deg);width:${angle%180?75:100}%;font-size:${zoom}em">
    <small>数学练习　·　${pageTypes[page.type]}</small>${page.regions.map(draw).join('')}</div></div></div>
    <div class="ref-jumps">${row.refs.map(ref=>`<button data-jump="${ref.pageId}" aria-pressed="${page.id===ref.pageId}">${roles[ref.role]}${ref.total>1?ref.part:''} · P${ref.page}</button>`).join('')}</div>`;
}
export function layoutEditor(draft,row,esc){
  const {layout}=draft;
  const controls=[];
  if(row.missing&&layout.supplement)controls.push('<button data-layout="supplement">补入样例续页</button>');
  if(row.group)controls.push(`<button data-layout="chooseOptional" ${row.unselected?'':'disabled'}>${row.unselected?'选做本题，排除同组其余题':'已选入 · '+esc(row.group)}</button>`);
  if(row.alternatives.length)controls.push(`<div class="alternatives">${row.alternatives.map(a=>`<button data-layout="chooseAnswer" data-value="${a.id}" aria-pressed="${a.id===row.region}">第 ${a.page} 页 · ${esc(a.source)}</button>`).join('')}</div>`);
  for(const m of row.materials){
    const region=layout.pages.flatMap(p=>p.regions).find(x=>x.id===m.id);
    controls.push(`<label>共享转写 · 关联 ${region.labels.length} 题<input maxlength="160" data-shared="${m.id}" value="${esc(m.text)}"></label><button data-layout="material" data-value="${m.id}">更新并重新核对关联题</button>`);
  }
  return controls.length?`<div class="layout-controls">${controls.join('')}</div>`:'';
}
