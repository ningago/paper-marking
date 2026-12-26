import {existsSync,readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fromData} from './knowledge.mjs';
import {digest,requireThat as check} from './store.mjs';
import {compileRule} from './scoring/index.mjs';
import {validMax,object} from './scoring/common.mjs';

const bounded=(s,n)=>typeof s==='string'&&s.trim()&&s.length<=n;
const unique=(set,key,message)=>{check(!set.has(key),message);set.add(key);};
function parseCSV(text){
  const lines=[],papers=new Map();
  let field='',row=[],quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"'){
      if(quoted&&text[i+1]==='"'){field+='"';i++;}
      else{check(quoted||!field,'CSV 引号位置错误');quoted=!quoted;}
    }else if(!quoted&&(c===','||c==='\n')){
      row.push(field.trim());field='';
      if(c==='\n'){if(row.some(Boolean))lines.push(row);row=[];}
    }else field+=c;
  }
  check(!quoted,'CSV 引号未闭合');
  if(field||row.length){row.push(field.trim());lines.push(row);}
  check(lines.shift()?.join(',')==='卷号,卷名,题号,答案,满分,漏选分,考点,题干','请下载并使用 CSV 模板，编码为 UTF-8');
  for(const cols of lines){
    const [id,title,n,answer,max,partial,topic,stem]=cols;
    if(!papers.has(id))papers.set(id,{id,title,questions:[]});
    const paper=papers.get(id);
    check(cols.length===8&&paper.title===title,'CSV 列数或卷号与卷名不一致');
    paper.questions.push({n:+n,answer:answer.toUpperCase(),multi:answer.length>1,max:max?+max:null,
      partial:partial?+partial:null,topic,stem});
  }
  return {scope:'national-math',schema:1,papers:[...papers.values()]};
}
function steps(q,where){
  const r=q.rubric;
  check(!q.answer&&bounded(q.stem,8000)&&object(r)&&bounded(r.ref,150)&&['A','S','B','C'].includes(r.grade)
    &&['draft','reviewed','disabled'].includes(r.status)&&Array.isArray(r.points)&&r.points.length<=40&&Array.isArray(r.paths)&&r.paths.length<=8,
    where+' 主观规则须提供题干、来源、等级、状态和评分路径');
  check(r.status!=='reviewed'||['S','A'].includes(r.grade),where+' 只有人工核实的 S/A 规则可用于评分');
  check(JSON.stringify(r).length<=30000,where+' 规则过长');
  // Only the scoring fields may enter the model context. Drop annotations and sample answers.
  const pick=(o,keys)=>Object.fromEntries(keys.filter(k=>o?.[k]!==undefined).map(k=>[k,o[k]]));
  const rule={grade:r.grade,ref:r.ref,status:r.status};
  try{
    rule.points=r.points.map(p=>({...pick(p,['id','target','max','exclusive','followThrough','requires']),
      levels:p.levels.map(l=>pick(l,['id','score','condition']))}));
    rule.paths=r.paths.map(p=>({...pick(p,['id','points']),
      ...(p.caps===undefined?{}:{caps:p.caps.map(c=>pick(c,['whenBelowFull','limit','reason']))})}));
  }catch{check(false,where+' 评分点或路径格式错误');}
  try{
    compileRule({id:'q',label:String(q.n),version:'1',source:'全国卷',stem:q.stem,max:q.max,kind:'written'},
      {...rule,max:q.max,source:'national',version:'1',questionId:'q',questionVersion:'1'});
  }catch(e){check(false,where+' '+(e.code?e.message:'评分规则无效'));}
  return rule;
}
export function validateLibrary(raw){
  check(raw?.schema===1&&raw.scope==='national-math'&&Array.isArray(raw.papers)&&raw.papers.length>0&&raw.papers.length<=500,'仅支持 schema 1 全国卷数学库（1～500 套）');
  const ids=new Set(),titles=new Set(),warnings=[];
  const summary={papers:raw.papers.length,questions:0,keys:0,rules:0,missing:0};
  const papers=raw.papers.map(p=>{
    check(bounded(p?.id,64)&&/^[\w-]+$/.test(p.id)&&bounded(p.title,70)&&Array.isArray(p.questions)&&p.questions.length>0&&p.questions.length<=99,'卷号、卷名或题目数量无效');
    unique(ids,p.id,'重复卷号 '+p.id);unique(titles,p.title.trim(),'重复卷名 '+p.title);
    const questions=p.questions.map((q,i)=>{
      const where=p.title+' 第 '+(i+1)+' 题';
      check(q?.n===i+1,where+' 题号重复、缺失或未按 1 起连续排列');
      const {answer='',max=null,partial=null,multi=false,topic=null,methods=[],stem=''}=q;
      check(typeof answer==='string'&&typeof multi==='boolean'&&(topic===null||topic===''||bounded(topic,80))&&Array.isArray(methods)&&methods.length<=20&&methods.every(s=>bounded(s,80))&&typeof stem==='string'&&stem.length<=8000,where+' 题目资料无效');
      check(max===null||validMax(max),where+' 满分无效');
      if(answer){
        check(/^[A-D]{1,4}$/.test(answer)&&new Set(answer).size===answer.length&&multi===(answer.length>1)&&validMax(max),where+' 答案、题型或满分无效');
        summary.keys++;
        if(multi&&partial===null)warnings.push(where+' 未指定漏选分，漏选将待核');
      }else check(!multi,where+' 多选缺少答案');
      check(partial===null||multi&&Number.isInteger(partial*2)&&typeof partial==='number'&&partial>=0&&partial<max,where+' 漏选分无效');
      const item={n:q.n,answer:[...answer].sort().join(''),max,partial,multi,topic,methods,stem,predicted:!!q.predicted};
      if(q.rubric){item.rubric=steps(q,where);if(item.rubric.status==='reviewed')summary.rules++;}
      if(!answer&&!topic&&!methods.length&&!item.rubric)summary.missing++;
      summary.questions++;
      return item;
    });
    return {id:p.id,title:p.title.trim(),questions,...(Number.isInteger(p.year)?{year:p.year}:{})};
  });
  const model=raw.model;
  if(model){
    const vec=x=>object(x)&&Object.values(x).every(Number.isFinite);
    check(vec(model.idf)&&object(model.centers)&&Object.keys(model.centers).length>=2&&Object.values(model.centers).every(vec),'考点分类器数据不完整');
  }
  const data={schema:1,scope:'national-math',papers,...(model?{model:{idf:model.idf,centers:model.centers}}:{})};
  if(summary.missing)warnings.push(summary.missing+' 道题暂无答案、规则或考点提示');
  const content=JSON.stringify(data);
  check(Buffer.byteLength(content)<=16*1024**2,'知识库超过 16 MiB');
  return {content,data,summary,checksum:digest(content),warnings:warnings.slice(0,50)};
}
function parse(b){
  if(b.data)return validateLibrary(b.data);
  check(typeof b.text==='string','请先选择文件');
  const input=b.text.replace(/^\uFEFF/,'').trim();
  let raw;
  if(b.csv)raw=parseCSV(input);
  else try{raw=JSON.parse(input);}catch{check(false,'JSON 格式错误，请检查编码与文件内容');}
  return validateLibrary(raw);
}
export function libraryAdmin(db,path,provided){
  const {all,get,run,atomic}=db.storage;
  const state=()=>get('SELECT active_library active,library_revision revision FROM deployment');
  const load=id=>{
    if(id===-1)return null;
    if(id===0){
      if(path===':memory:'||provided)return null;
      const file=join(dirname(path),'national.json');
      if(!existsSync(file))return null;
      return validateLibrary(JSON.parse(readFileSync(file,'utf8')));
    }
    const row=get('SELECT content,checksum FROM knowledge_versions WHERE id=?',id);
    check(row&&digest(row.content)===row.checksum,'版本不存在或完整性检查失败',409);
    return validateLibrary(JSON.parse(row.content));
  };
  let current,issue='',loaded;
  function refresh(){
    const {active}=state();
    issue='';loaded=null;
    try{loaded=load(active);}
    catch{issue='知识库读取失败，已隔离。请重新导入或回滚。';}
    current=active===0&&provided?provided:fromData(loaded?.data);
  }
  refresh();
  const revision=()=>state().revision+'-'+(loaded?.checksum.slice(0,12)??'none');
  function view(detail){
    const {active,revision}=state();
    const versions=all('SELECT id,name,ts,summary FROM knowledge_versions ORDER BY id DESC').map(v=>({...v,...JSON.parse(v.summary)}));
    return {active,revision,versions,issue,summary:loaded?.summary,warnings:loaded?.warnings,
      ...(detail?{data:loaded?.data}:{})};
  }
  function change(actor,b){
    if(['preview','publish'].includes(b.op)){
      const {content,summary,checksum,warnings,data}=parse(b);
      const duplicate=get('SELECT id FROM knowledge_versions WHERE checksum=?',checksum)?.id;
      const old=new Map(loaded?.data.papers.map(p=>[p.id,p]));
      const removed=[...old.keys()].filter(id=>!data.papers.some(p=>p.id===id)).length;
      const changed=data.papers.filter(p=>old.has(p.id)&&JSON.stringify(old.get(p.id))!==JSON.stringify(p)).length;
      if(b.op==='preview')return {summary,checksum,warnings,duplicate,removed,changed};
      check(b.checksum===checksum&&bounded(b.name,60),'请预览后确认发布',409);
      check(!duplicate,'相同内容已保存，请在版本历史中直接启用',409);
      return activate(actor,b,()=>run('INSERT INTO knowledge_versions(ts,actor,name,checksum,summary,content) VALUES(?,?,?,?,?,?)',
        Date.now(),actor,b.name.trim(),checksum,JSON.stringify(summary),content).lastInsertRowid);
    }
    check(b.op==='activate'&&Number.isSafeInteger(b.id)&&b.id>=-1,'无效版本');
    if(b.id!==-1)check(load(b.id),'该版本无法使用');
    return activate(actor,b,()=>b.id);
  }
  function activate(actor,b,create){
    const id=atomic(()=>{
      check(b.revision===state().revision,'知识库已更新，请刷新后操作',409);
      const id=create();
      run('UPDATE deployment SET active_library=?,library_revision=library_revision+1',id);
      db.audit(actor,'切换知识库',null,id===-1?'停用':'版本 '+id);
      return id;
    });
    refresh();return {id};
  }
  return {view,change,revision,get catalog(){return current.catalog;},select(b){
    if(b.paperId||b.hint)check(!state().revision&&b.libraryRevision===undefined||b.libraryRevision===revision(),'知识库已变更，请刷新后重新选择',409);
    const ref=current.select(b);
    if(!ref||!loaded)return ref;
    const tag=' · 库 '+(state().active||'本地')+' / '+loaded.checksum.slice(0,8);
    return {...ref,source:ref.source+tag,...(ref.paper?{paper:{...ref.paper,title:ref.paper.title+tag}}:{})};
  }};
}
