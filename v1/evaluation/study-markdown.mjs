import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {hash} from './study-data.mjs';

const names={dev:'开发',calibration:'校准',blind:'冻结',original:'自拟',national:'全国卷',written:'解答与证明',
  fill:'填空',single:'单选',multi:'多选',points:'按点模型请求',automated:'按点',direct:'整题',keyOnly:'仅答案',hint:'答案及提示',key:'仅答案',
  fixed:'固定判定',control:'简化规则',repeatPoints:'按点重复实验',points2:'按点重复二',points3:'按点重复三',repeat:'整题重复实验',repeat2:'重复二',repeat3:'重复三'};
const show=x=>x?.error??x?.score??'待核';
const ratio=(a,b)=>b?`${a}/${b}`:'—';
const percent=n=>n==null?'—':(100*n).toFixed(2)+'%';
const escape=x=>String(x).replaceAll('|','\\|').replace(/[\n\r]/g,' ').replaceAll('<','&lt;');
function metrics(out,label,stat) {
  out.push(`|${label}|${stat.questions}|${stat.samples}|${ratio(stat.scored,stat.expectedScores)}|${ratio(stat.unsafe,stat.expectedHolds)}|${stat.missingOrInvalid}|${stat.meanAbsoluteError?.toFixed(3)??'—'}|${percent(stat.meanRelativeError)}|${ratio(stat.severe,stat.scored)}|${stat.stricter}/${stat.looser}|${stat.failures}|`);
}
const startTable=out=>out.push('','|范围与流程|母题|作答|已判/应判|危险给分/应待核|缺失或无效|平均绝对分差|相对误差|严重/已判|偏严/偏松|不符|',
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
function comparison(out,label,p) {
  metrics(out,`${label} · ${names[p.left]}`,p.leftStats);
  metrics(out,`${label} · ${names[p.right]}`,p.rightStats);
}
function delta(out,label,p) {
  const list=ids=>ids.join('、')||'—';
  out.push(`|${label}|${p.common}|${list(p.leftOnly)}|${list(p.rightOnly)}|${p.neither.length}|${p.meanDelta?.toFixed(3)??'—'}|${percent(p.meanErrorDelta)}|`);
}
function costs(out,label,usage) {
  out.push(`|${label}|${usage.requests}|${usage.input}|${usage.output}|${(usage.sumMs/1000).toFixed(1)}|${usage.charged.toFixed(8)}|${usage.pending}|`);
}
export function render(r) {
  const {summary,id}=r.lock,m=r.model;
  const out=['# 数学评分实验报告 · v1.1-C','',
    `冻结批次 \`${id}\`。${summary.national} 道全国卷题或独立小问，${summary.original} 道自拟题，合计 ${summary.samples} 份作答，另有 ${summary.exceptions} 份独立异常。`, '',
    `临时标注 ${summary.annotated}/${summary.samples}，非空解答逐点判定 ${summary.observed}/120，教师裁定 ${summary.teacherAdjudicated}/${summary.samples}。全国卷解答小问使用模拟步骤分，材料均为文字。`, '',
    '期望为数字的作答计入覆盖分母，缺失也保留。相对误差是逐题绝对分差除以该题满分的均值。严重偏差为绝对分差达到满分的 30%。不符包括总分、待核、首错或分项偏差。', '',
    '同一母题的五份作答相关。数据由受控模板构造，模型可能见过公开真题，结果仅供回归和内部试用，不能推断正式考试评分精度。'];
  if(m) {
    const g=m.grading, u=m.usage;
    const frozen=g.bySplit.blind.all;
    out.push('','## 冻结集结论','',
      `冻结集按点流程对 ${frozen.rightStats.scored}/${frozen.rightStats.expectedScores} 份应判作答出分，严重偏差 ${ratio(frozen.rightStats.severe,frozen.rightStats.scored)}，整题流程为 ${ratio(frozen.leftStats.severe,frozen.leftStats.scored)}。两种流程分别有 ${frozen.rightStats.unsafe} 和 ${frozen.leftStats.unsafe} 份应待核作答被给出数字。`,
      '', '以下列出冻结集中与临时标注不一致的作答。请优先复核评分条件是否足够明确，不能直接把所有分歧认定为模型错误。', '',
      '|样本|作答原文|预期|整题|按点|建议复核的问题|','|---|---|---:|---:|---:|---|');
    for(const x of m.review)out.push(`|${x.id}|${escape(x.answer)}|${show({score:x.expected})}|${show({score:x.direct})}|${show({score:x.automated})}|${x.concern}|`);
    out.push('','## 真实模型配对','',`模型 ${m.campaign.model}，提示版本 ${m.campaign.promptVersion??'未记录'}。已登记 ${u.requests}/${m.planned} 次请求。整题由模型直接给分，按点流程由模型判定非空解答题的档位，服务端验证引用并结算，空白及客观题本地核分。`,
      '', '两组使用同一批已校对文字。每次最多合并五道不同母题。整题实验采用原版分数校验，未测图像转写。');
    startTable(out);comparison(out,'全部',g.all);
    for(const [k,p] of Object.entries(g.bySplit))comparison(out,names[k],p.all);
    for(const [k,p] of Object.entries(g.byOrigin))comparison(out,names[k],p);
    for(const [k,p] of Object.entries(g.byKind))comparison(out,names[k],p);
    comparison(out,'非空解答',m.nonblankWritten.all);
    out.push('','### 冻结集按题型分层');startTable(out);
    for(const [k,p] of Object.entries(g.bySplit.blind.byKind))comparison(out,names[k],p);
    comparison(out,'非空解答',m.nonblankWritten.bySplit.blind.all);
    for(const [k,p] of Object.entries(g.bySplit.blind.byOrigin))comparison(out,names[k],p);
    out.push('','### 配对差值','','差值为右组减左组。仅计算临时标准与两组都出分的作答，误差变化为归一化误差之差。', '',
      '|左组 → 右组|两组均判|仅左组出分|仅右组出分|均未判|平均分变化|误差变化|','|---|---:|---|---|---:|---:|---:|');
    delta(out,'全部整题 → 按点',g.all);
    for(const [k,p] of Object.entries(g.bySplit))delta(out,`${names[k]}整题 → 按点`,p.all);
    delta(out,'开发集仅答案 → 附细则',m.materials);delta(out,'开发集仅答案 → 加方法提示',m.retrieval);
    out.push('','### 开发集补充实验');startTable(out);
    comparison(out,'材料',m.materials);comparison(out,'方法检索',m.retrieval);
    const t=m.repeat,pt=m.pointRepeat;
    out.push('', `从其他开发母题检索方法，命中 ${m.retrievalHits}/10 份。固定 10 份开发作答，各做 3 次整题评分，分数与状态一致 ${t.consistent}/${t.count} 组，全部待核 ${t.allHeld} 组，理由文字变化 ${t.reasonDrift} 组。文字变化未判定语义差异。`,
      '',`按点流程另选开发集最先两个满五题的批次，复用原消息各补跑两次。分数与状态一致 ${pt.consistent}/${pt.count} 组，全部待核 ${pt.allHeld} 组，理由文字变化 ${pt.reasonDrift} 组。分项分数或首错位置变化 ${pt.markDrift.length} 组，引用行变化 ${pt.evidenceDrift.length} 组。`,
      '', '## 费用与时长','',m.campaign.basis, '',
      '|范围|请求|输入 token|输出 token|请求耗时之和（秒）|实扣（元）|待核账批次|','|---|---:|---:|---:|---:|---:|---:|');
    costs(out,'总计',u);
    for(const [k,v] of Object.entries(u.bySplit))costs(out,names[k],v);
    for(const [k,v] of Object.entries(u.byArm))costs(out,names[k],v);
    out.push('',`两种分组统计同一批调用，不重复加总。首次评分与重复实验分别列账。账本按每批向上取整至分并保留未核销预占，合计 ${u.ledgerFen} 分。本轮限额 ${m.campaign.limitFen} 分。`,
      '', '## 题型使用建议','');
    for(const [k,g] of Object.entries(m.decisions))out.push(`- ${names[k]}建议${g.decision}。${g.reasons.join('、')}。`);
    out.push('','这里只给出新版路径建议，现有网页继续使用原流程。', '', '## 差异样本','',
      '|样本|流程|作答类型|预期|实际|差异|判定摘要|','|---|---|---|---:|---:|---|---|');
    for(const row of r.rows) for(const field of ['direct','automated','keyOnly','hint','repeat2','repeat3','points2','points3']) {
      const x=row[field];if(!x?.errors.length)continue;
      const issues=x.errors.filter(e=>e.startsWith('POINT/')).map(e=>{
        const key=e.split('/')[1],point=x.points?.find(p=>p.id===key);
        return key+' 预期 '+row.expected.points?.[key]+' 分，实际 '+(point?.score??'待核')+' 分。'+(point?.reason??'');
      });
      const detail=issues.length?issues.join('。'):x.reason??x.error??'';
      out.push(`|${row.id}|${names[field]}|${row.tag}|${show(row.expected)}|${show(x)}|${x.errors.join('、')}|${escape(detail)}|`);
    }
  } else out.push('','仅运行离线规则对照，新增 API 费用为 0 元。未载入模型记录，所有题型默认待核。');
  out.push('','## 离线规则对照','',
    '简化组关闭首错后的跟随给分，填空只匹配原字符串。实验组使用固定证据和正常规则。两组均不调用模型。');
  startTable(out);comparison(out,'全部',r.local.all);
  for(const [k,p] of Object.entries(r.local.byKind))comparison(out,names[k],p);
  for(const [k,p] of Object.entries(r.local.bySplit))comparison(out,names[k],p.all);
  metrics(out,'独立异常',r.exceptionStats);
  out.push('',`固定判定复算三次，一致 ${r.offlineRepeat.consistent}/${r.offlineRepeat.count} 组。异常集只验证程序防线，未提交云端。`,
    '', '完整分组、逐份分数、评分点、证据和失败记录见 [report.json](report.json)。');
  return out.join('\n')+'\n';
}
export function saveReport(root,report) {
  const dir=join(root,hash(report).slice(0,16));
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'report.json'),JSON.stringify(report,null,2)+'\n');
  const path=join(dir,'report.md');writeFileSync(path,render(report));return path;
}
