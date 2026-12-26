const $=s=>document.querySelector(s);
const template='卷号,卷名,题号,答案,满分,漏选分,考点,题干\r\ndemo,自拟数学示例卷,1,A,5,,数列,\r\ndemo,自拟数学示例卷,2,ACD,6,2,集合与逻辑,\r\ndemo,自拟数学示例卷,3,,6,,函数与导数,求函数的最小值。';
const sampleRule={grade:'A',status:'draft',ref:'请填写可核实的来源',points:[{id:'A',target:'写出正确结论',max:2,
  levels:[{id:'none',score:0,condition:'未得到正确结论'},{id:'full',score:2,condition:'结论正确'}]}],paths:[{id:'main',points:['A']}]};
const summary=s=>s.papers+' 套试卷 · '+s.questions+' 道题 · '+s.keys+' 道选项答案 · '+s.rules+' 条已审核规则';
export function libraries({content,api,data:r,esc,modal,form,bind,table,date,refresh,download,submit,toast}){
  const path='v1/admin/library';
  const send=async b=>{await api(path,{...b,revision:r.revision});await refresh();toast('知识库版本已更新');};
  const warnings=items=>items?.length?`<details><summary>质量提示（${items.length}）</summary>${items.map(x=>'<p>'+esc(x)+'</p>').join('')}</details>`:'';
  const active=r.versions.find(x=>x.id===r.active);
  const papers=r.data?.papers??[];
  content.innerHTML=`<section class="card"><div class="between"><h2>全国卷数学库</h2><div>
    <button id="new-paper" class="primary">录入试卷</button> <button id="csv-template">下载 CSV 模板</button> ${r.data?'<button id="export-lib">导出私有库</button>':''}</div></div>
    <p>${r.issue?esc(r.issue):r.data?esc(active?'v'+active.id+' · '+active.name:'本地 national.json')+'　'+summary(r.summary):'当前未启用。通用批阅可独立使用。'}</p>
    ${warnings(r.warnings)}
    <form id="import-lib" class="u-bar"><label>本地文件 · UTF-8<input type="file" name="file" required accept=".json,.csv"></label>${submit('预览导入')}</form>
    <small>仅导入有权使用的全国卷数学资料。支持 national.json 或模板 CSV。文件在本站校验，不发送给模型。每次发布替换整库，保留网页发布的历史版本。</small>
    </section>
    ${papers.length?`<section class="card"><div class="between"><h2>试卷与规则</h2><button id="disable-lib">停用知识库</button></div>
      <label>选择试卷<select id="lib-paper">${papers.map((p,i)=>`<option value="${i}">${esc(p.title)}</option>`).join('')}</select></label>
      <div id="question-list"></div></section>`:''}
    <section class="card"><h2>版本历史</h2>${table(['版本','发布时间','内容','操作'],r.versions.map(v=>`<tr>
      <td>v${v.id} · ${esc(v.name)}</td><td>${date(v.ts)}</td><td>${summary(v)}</td><td>${v.id===r.active&&!r.issue?'当前版本':`<button data-activate="${v.id}">启用</button>`}</td></tr>`),'没有网页发布记录')}
      ${r.active!==0?'<button data-activate="0">重新读取本机 national.json</button>':''}</section>`;
  bind('#csv-template',()=>download('全国卷导入模板.csv','\ufeff'+template,'text/csv;charset=utf-8'));
  bind('#export-lib',()=>download('national.json',JSON.stringify(r.data)));
  const preview=async(input,name)=>{
    const v=await api(path,{...input,op:'preview'});
    modal(`<form id="publish-lib" class="model-dialog"><h2>确认发布新版本</h2><p>${summary(v.summary)}</p>
      <p>相对当前库，有 ${v.changed} 套内容改变，${v.removed} 套不再收录。原报告保持不变。</p>
      ${warnings(v.warnings)}
      ${v.duplicate?'相同内容已存在，请在版本历史中启用 v'+v.duplicate:`<label>版本说明<input name="name" maxlength="60" required value="${esc(name.slice(0,60))}"></label>
      <label class="tick"><input type="checkbox" required>已核对资料来源、答案、适用范围和审核标记</label>${submit('发布并启用')}`}</form>`);
    if(!v.duplicate)form('#publish-lib',b=>send({...input,op:'publish',name:b.name,checksum:v.checksum}));
  };
  bind('#new-paper',()=>{
    modal(`<form id="add-paper" class="model-dialog"><h2>录入试卷</h2><p>按原卷题号创建清单，留空的题目可以稍后修订。请仅录入有权使用的全国卷数学资料。</p>
      <label>试卷名称<input required name="title" maxlength="70" placeholder="年份、卷别与科类"></label>
      <div class="u-pair"><label>总题数<input required type="number" name="count" value="19" min="1" max="99"></label>
      <label>选择题每题满分<input required type="number" name="max" step="0.5" value="5" min="0.5" max="300"></label></div>
      <label>从第 1 题起的选择题答案 · 可选<input name="answers" placeholder="A B C D AC BCD（空格分隔，缺项用 -）"></label>
      <small>漏选分默认待核。若分值不同，请逐题修订后再使用。</small>${submit('预览并添加到当前库')}</form>`);
    form('#add-paper',b=>{
      const data=structuredClone(r.data??{schema:1,scope:'national-math',papers:[]});
      const answers=b.answers.toUpperCase().trim().split(/[\s,，]+/);
      if(answers.length>+b.count)throw Error('答案多于试卷题数');
      const questions=Array.from({length:+b.count},(_,i)=>{
        const answer=answers[i]==='-'?'':answers[i]||'';
        return {n:i+1,answer,multi:answer.length>1,max:answer?+b.max:null};
      });
      data.papers.push({title:b.title.trim(),id:crypto.randomUUID(),questions});
      return preview({data},'新增 '+b.title);
    });
  });
  form('#import-lib',async b=>{
    if(b.file.size>16*1024**2)throw Error('文件应在 16 MiB 以内');
    return preview({text:await b.file.text(),csv:/\.csv$/i.test(b.file.name)},b.file.name);
  });
  bind('[data-activate]',el=>{if(confirm('切换后新批阅使用所选版本，确认继续？'))return send({op:'activate',id:+el.dataset.activate});});
  bind('#disable-lib',()=>{if(confirm('停用后仍可通过版本历史恢复，确认继续？'))return send({op:'activate',id:-1});});
  function show(){
    const index=+$('#lib-paper').value,paper=papers[index];
    $('#question-list').innerHTML=table(['题号','考点 / 题干','答案','满分','规则','操作'],paper.questions.map((q,i)=>`<tr>
      <td>${q.n}</td><td>${esc(q.topic||'—')}<small>${esc(q.stem.slice(0,80))}</small></td><td>${q.answer||'—'}</td><td>${q.max??'—'}</td>
      <td>${q.rubric?esc(q.rubric.grade+' · '+({draft:'草稿',reviewed:'已审核',disabled:'停用'})[q.rubric.status]):q.multi?'漏选 '+(q.partial??'待核'):q.answer?'单选':'—'}</td>
      <td><button data-q="${i}">修订</button></td></tr>`));
    bind('[data-q]',el=>{
      const i=+el.dataset.q,q=paper.questions[i];
      modal(`<form id="edit-question" class="model-dialog"><h2>${esc(paper.title)} · 第 ${q.n} 题</h2>
        <div class="u-pair"><label>考点<input name="topic" maxlength="80" value="${esc(q.topic)}"></label>
        <label>满分<input name="max" type="number" step="0.5" min="0.5" max="300" value="${q.max??''}"></label>
        <label>选择题答案<input name="answer" pattern="[a-dA-D]{1,4}" value="${q.answer}"></label>
        <label>漏选分 · 留空待核<input type="number" name="partial" min="0" step="0.5" value="${q.partial??''}"></label></div>
        <label>题干<textarea name="stem" maxlength="8000">${esc(q.stem)}</textarea></label>
        <details ${q.rubric?'open':''}><summary>主观题评分规则 · 高级</summary>
          <p>仅经核实的 S 级正式细则、A 级人工审核规则可设为 reviewed。参考资料 B、模型生成 C 限草稿或停用。</p>
          <label>评分点与路径 JSON<textarea name="rule" rows="8">${q.rubric?esc(JSON.stringify(q.rubric,null,2)):''}</textarea></label>
          <button type="button" id="example-rule">填入 2 分规则示例</button></details>
        ${submit('校验并预览变更')}</form>`);
      bind('#example-rule',()=>{const f=$('#edit-question').elements.rule;if(!f.value||confirm('覆盖当前编辑框中的规则？'))f.value=JSON.stringify(sampleRule,null,2);});
      form('#edit-question',async b=>{
        const data=structuredClone(r.data),item=data.papers[index].questions[i];
        Object.assign(item,{stem:b.stem,topic:b.topic.trim(),answer:b.answer.toUpperCase(),multi:b.answer.length>1,
          max:b.max===''?null:+b.max,partial:b.partial===''?null:+b.partial});
        if(b.rule.trim()){
          try{item.rubric=JSON.parse(b.rule);}catch{throw Error('规则 JSON 格式有误');}
        }else delete item.rubric;
        return preview({data},paper.title+' 第 '+q.n+' 题修订');
      });
    });
  }
  if(papers.length){$('#lib-paper').onchange=show;show();}
}
