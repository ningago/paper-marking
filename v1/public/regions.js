// Page IDs survive reordering. Boxes are [left, top, width, height] on the
// unrotated page, as fractions of its width and height.
export const roles={question:'题干',answer:'作答',shared:'共享材料',rubric:'细则'};
const allowed={question:['question','shared'],mixed:['question','shared','answer'],answer:['answer'],rubric:['rubric']};
export const pageTypes={question:'试题',mixed:'题答同页',answer:'答卷',rubric:'细则'};
export const accepts=(type,role)=>allowed[type]?.includes(role)===true;
export function labelsOf(input){
  const labels=input.normalize('NFKC').replace(/\s/g,'').split(/[,、]/);
  if(!labels.length || new Set(labels).size!==labels.length || labels.some(x=>!/^([1-9]\d?)(\([1-9]\d?\))?$/.test(x)))throw Error('题号请用 9 或 9(1)，共享题号用逗号分开，不可重复');
  return labels;
}
export function rotateBox([x,y,w,h],angle){
  if(angle===0)return [x,y,w,h];
  if(angle===90)return [1-y-h,x,h,w];
  if(angle===180)return [1-x-w,1-y-h,w,h];
  if(angle===270)return [y,1-x-w,h,w];
  throw Error('旋转角度无效');
}
export function boxStyle(box){
  return ['left','top','width','height'].map((k,i)=>`${k}:${100*box[i]}%`).join(';');
}
const idOK=id=>typeof id==='string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
export function associate(pages,expected=[],selected={}){
  const pageIds=new Set(),ids=new Set(),rows=new Map();
  const add=label=>{
    if(!rows.has(label))rows.set(label,{label,question:[],answer:[],shared:[],rubric:[],issues:[],alternatives:[]});
    return rows.get(label);
  };
  for(const label of expected){
    if(labelsOf(label)[0]!==label || rows.has(label))throw Error('应批题号重复或无效');
    add(label);
  }
  for(const [i,p] of pages.entries()){
    if(!idOK(p.id)||pageIds.has(p.id)||!Object.hasOwn(allowed,p.type)||![0,90,180,270].includes(p.rotation))throw Error('页码标识、材料类型或旋转角度无效');
    pageIds.add(p.id);
    for(const region of p.regions){
      const {id,role,labels,box,part=1,total=1}=region;
      if(!idOK(id)||ids.has(id)||!accepts(p.type,role))throw Error('区域重复或与材料类型不符');
      ids.add(id);
      if(!Array.isArray(box)||box.length!==4||!box.every(n=>Number.isFinite(n)&&n>=0)||!box[2]||!box[3]||box[0]+box[2]>1.000001||box[1]+box[3]>1.000001)throw Error('标注框超出原页范围');
      if(!Array.isArray(labels)||labelsOf(labels.join(',')).join(',')!==labels.join(',')||labels.some(x=>typeof x!=='string'||x.includes(','))||role!=='shared'&&labels.length!==1)throw Error('仅共享材料可关联多个题号');
      if(!Number.isInteger(part)||!Number.isInteger(total)||part<1||part>total||total>32)throw Error('请核对片段序号与总段数');
      const ref={...region,pageId:p.id,page:i+1,part,total};
      for(const label of labels)add(label)[role].push(ref);
    }
  }
  for(const row of rows.values()){
    if(!row.question.length)row.issues.push('缺少题干');
    if(!row.answer.length)row.issues.push('未找到作答');
    if(row.label.includes('(')&&rows.has(row.label.split('(')[0]))row.issues.push('父题与小问混列');
    if(!row.label.includes('(')&&[...rows.keys()].some(k=>k.startsWith(row.label+'(')))row.issues.push('父题与小问混列');
    for(const role of Object.keys(roles)){
      const refs=row[role].sort((a,b)=>a.part-b.part||a.page-b.page||a.box[1]-b.box[1]);
      if(!refs.length||role==='shared'&&refs.every(r=>r.total===1))continue;
      const total=refs[0].total;
      if(refs.some(r=>r.total!==total))row.issues.push(`${roles[role]}片段总数冲突`);
      if(role==='answer' && total===1 && refs.length>1 && refs.every(r=>r.total===1)){
        row.alternatives=refs;
        const chosen=selected[row.label]??refs.find(r=>r.chosen)?.id;
        row.answer=refs.filter(r=>r.id===chosen);
        if(refs.filter(r=>r.chosen).length>1)row.answer=[];
        if(!row.answer.length)row.issues.push('同题多份作答，请选择一份');
        continue;
      }
      for(let n=1;n<=total;n++){
        const count=refs.filter(r=>r.part===n).length;
        if(count!==1)row.issues.push(`${roles[role]}第 ${n} 段${count?'重复':'缺失'}`);
      }
    }
    if([...row.question,...row.answer,...row.shared].some(x=>x.obscured))row.issues.push('关键区域被遮挡或裁切');
    if([...row.question,...row.answer,...row.shared].some(x=>x.upright!==undefined&&pages[x.page-1].rotation!==x.upright))row.issues.push('请旋转至正向');
  }
  return [...rows.values()];
}
