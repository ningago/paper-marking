import {optionScore} from './scoring/objective.mjs';
import {scoreSheet} from './scoring/index.mjs';
import {readFileSync,existsSync} from 'node:fs';
import {digest,requireThat} from './store.mjs';

export {optionScore};

const guidance={
  '集合与逻辑':'核对全集、端点及充分必要方向。',
  '复数':'核对实虚部、共轭关系和模的非负性。',
  '向量':'核对向量方向、数量积及零向量限制。',
  '概率统计':'核对样本空间、事件条件、分布列归一性与统计结论的适用范围。',
  '数列':'核对首项、递推适用范围、特殊公比及求和边界。',
  '立体几何':'核对定理前提、线面关系、法向量方向及角的范围。',
  '解析几何':'核对直线斜率不存在的情形、交点条件、取值范围及增根。',
  '三角函数与解三角形':'核对角的范围、周期及多解取舍。',
  '函数与导数':'核对定义域、导数符号、分段区间及极值与端点值的比较。',
  '不等式与规划':'核对不等号方向、等号条件和可行域边界。',
  '算法':'核对初值、循环终止条件与输出。'
};
const aliases=new Map([
  ['导数','函数与导数'],['三角函数','三角函数与解三角形'],['解三角形','三角函数与解三角形'],
  ['圆锥曲线','解析几何'],['中位数','概率统计'],['随机变量','概率统计'],['不等式','不等式与规划']
]);
export function classify(text,{idf,centers}){
  const key=text.trim();
  if(Object.hasOwn(centers,key))return key;
  if(aliases.has(key)&&Object.hasOwn(centers,aliases.get(key)))return aliases.get(key);
  const counts=new Map();
  for(const w of text.match(/[一-鿿]+/g)||[]){
    for(const n of [2,3])for(let i=0;i<=w.length-n;i++){
      const t=w.slice(i,i+n);if(idf[t])counts.set(t,(counts.get(t)||0)+1);
    }
  }
  const v=Array.from(counts,([t,c])=>[t,(1+Math.log(c))*idf[t]]);
  const length=Math.hypot(...v.map(([,w])=>w))||1;
  const scores=Object.entries(centers).map(([label,c])=>[label,v.reduce((s,[t,w])=>s+w*(c[t]||0),0)/length]).sort((a,b)=>b[1]-a[1]);
  const [[topic,top],[,next]]=scores;
  return top>=.12&&top-next>=.035?topic:null;
}
// The client can choose a paper, never supply reference material as knowledge-base data.
export function library(file=new URL('./data/national.json',import.meta.url)){
  const kb=file&&existsSync(file)?JSON.parse(readFileSync(file,'utf8')):null;
  return fromData(kb);
}
export function fromData(kb){
  if(kb&&(kb.schema!==1||kb.scope!=='national-math'||!Array.isArray(kb.papers)))throw Error('请重新构建全国卷数学库');
  const papers=kb?.papers||[];
  const catalog=papers.map(({id,title,questions})=>({id,title,size:questions.length,keys:questions.filter(q=>q.answer).length,slots:questions.filter(q=>q.answer).map(q=>({n:q.n,multi:!!q.multi}))}));
  function select({paperId='',hint=''}){
    requireThat(typeof paperId==='string'&&typeof hint==='string'&&hint.length<=120,'卷别或考点信息无效');
    if(!paperId){
      if(!kb||!hint.trim())return null;
      const topic=kb.model?classify(hint,kb.model):papers.flatMap(p=>p.questions).find(q=>q.topic===hint.trim())?.topic;
      if(!topic)return {source:'考点匹配不足，按上传材料批阅'};
      const examples=[];
      for(const p of papers){
        const row=p.questions.filter(q=>q.topic===topic&&!q.predicted&&q.methods.length).sort((a,b)=>b.methods.filter(t=>hint.includes(t)).length-a.methods.filter(t=>hint.includes(t)).length)[0];
        if(row)examples.push({ref:`${p.title} 第${row.n}题`,methods:row.methods});
        if(examples.length===2)break;
      }
      return {source:`考点参考 · ${topic}（${examples.map(e=>e.ref).join('、')}）`,
        prompt:`本地分类器建议考点为${topic}。仅对相关问题参考下列检查项和方法，不能据此认定题目、答案或给分。${Object.hasOwn(guidance,topic)?guidance[topic]:''} ${examples.map(e=>e.methods.join('、')).join('；')}`};
    }
    const p=papers.find(x=>x.id===paperId);
    requireThat(p&&!hint,'请重新选择全国卷，陌生题请使用通用批阅');
    const cues=p.questions.filter(q=>q.answer||q.topic||q.methods.length).map(q=>[q.n,q.topic,q.methods.join('、'),q.answer?q.max:null,...(q.multi?['多选',q.partial]:[])]);
    return {paper:p,source:`全国卷解析参考 · ${p.title}`,prompt:`用户选择${p.title}。请核对上传的卷名、题号与题干，任何冲突均待核。以下是[原题号,可能考点,可能方法,已知选择题满分,可选的多选标记,可选的漏选分]，仅作提示，不能认定为给分细则。只批阅有对应答卷的题，保持原题号。每道有选择题满分的题必须独立求解，id 用纯数字，evidence 仅写学生所选大写字母，另加 correctOption 写独立解出的正确字母。单选一个字母，多选按 ABCD 顺序连续写字母。先从学生答卷逐字抄录，逐项复读确认，不能把自己解出的选项写成学生作答。多选题额外返回字段 ticks，按 A、B、C、D 顺序用四位 0 或 1 的字符串标明学生逐项选中情况。多选全对得满分，有错得零分，漏选按该题漏选分，未注明漏选分且无所附细则时漏选必须待核。任何无法确定的 score 为 null。其他题号用数字或 题号(小问号)。${JSON.stringify(cues)}`};
  }
  return {catalog,select};
}

export function reconcile(result,raw,reference){
  if(!reference)return result;
  result.source=reference.source;
  if(!reference.paper)return result;
  const rows=reference.paper.questions;
  let checked=0, conflicts=0;
  const types=new Map();
  for(const [index,item] of result.items.entries()){
    const match=/^([1-9]\d?)(?:\(([1-9]\d?)\))?$/.exec(item.id.normalize('NFKC'));
    const row=match&&rows[Number(match[1])-1];
    requireThat(row&&row.n===Number(match[1]),'题号与所选试卷不一致，已退回额度',422);
    const group=types.get(row.n)||new Set();
    requireThat(!group.has(match[2])&&(!group.size||match[2]&&!group.has(undefined)),'题号重复或混用小问，已退回额度',422);
    group.add(match[2]);types.set(row.n,group);
    if(!row.answer)continue;
    const choice=item.evidence.trim();
    const expected=optionScore(row,choice);
    const kind=row.multi?'多选':'单选';
    const consistent=!row.multi||raw.items[index].ticks===[...'ABCD'].map(c=>choice.includes(c)?'1':'0').join('');
    if(consistent&&item.score!==null&&!match[2]&&raw.items[index].correctOption===row.answer&&item.max===row.max&&item.score===expected){
      item.check=`已与本地${kind}答案及分值核对`;checked++;
    }else{
      if(item.score!==null){
        item.reason='作答、独立解答或分值与本地解析未能一致核对，请复核卷别及原图。';
        item.solution='';item.steps=[];conflicts++;
      }
      if(!consistent)item.reason='多选逐项转写无法确认，请对照原页，或直接录入选项核分。';
      else if(row.multi&&expected===null&&/^[A-D]+$/.test(choice)&&[...choice].every(c=>row.answer.includes(c))&&choice.length<row.answer.length){
        item.reason='本卷解析未列出漏选的具体分值，请人工核对给分细则。';
      }
      item.max=row.max;item.score=null;item.check=kind+'待核';
    }
  }
  result.source+=` · 选择题核对通过 ${checked} 题`;
  if(conflicts)result.tips=['有选择题核对未通过，请先检查卷别和答卷。'];
  return result;
}

export function localRecord(reference,choices){
  requireThat(reference?.paper&&choices&&typeof choices==='object'&&!Array.isArray(choices),'请先选择全国卷并填写选项');
  const entries=Object.entries(choices);
  requireThat(entries.length>0&&entries.length<=12,'请录入 1 至 12 道选择题');
  const version=reference.paper.id || reference.source;
  const units=entries.map(([id,value])=>{
    const q=reference.paper.questions[Number(id)-1];
    requireThat(q?.answer&&String(q.n)===id&&typeof value==='string'&&/^[a-dA-D]{1,4}$/.test(value),'选项格式错误或该题缺少核对依据');
    const selected=value.toUpperCase().split('').sort().join('');
    requireThat((q.multi||selected.length===1)&&new Set(selected).size===selected.length,'单选限填一个字母，多选字母不能重复');
    // The selected paper and every rule come exclusively from the server library.
    const questionId=`${version}/${id}`;
    const ref=`${reference.source} 第${id}题`;
    const ruleVersion=digest(JSON.stringify([questionId,!!q.multi,q.answer,q.max,q.partial??null]));
    return {
      question:{id:questionId,label:id,kind:q.multi?'multi':'single',version,max:q.max,source:reference.source,reference:ref},
      rule:{questionId,questionVersion:version,version:ruleVersion,max:q.max,source:'national',ref,key:q.answer,partial:q.partial??null},
      answer:{questionId,questionVersion:version,version:'manual-1',confirmed:true,status:'complete',
        lines:[{id:'choice',type:'answer',text:selected}]}
    };
  });
  return scoreSheet({schema:1,mode:'local',units});
}

export function localReport(reference,choices){
  return localRecord(reference,choices).report;
}
