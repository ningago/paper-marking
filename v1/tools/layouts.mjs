import {mkdirSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {evaluateLayouts} from '../evaluation/layouts.mjs';
const results=evaluateLayouts();
const output=new URL('../../output/layout-B/',import.meta.url);
mkdirSync(output,{recursive:true});
const score=({summary:s})=>`${s.graded?`${s.score}/${s.max}`:'无得分'}${s.pending?'，待核 '+s.pending:''}`;
const report=['# v1.2-B 版面回归','',
  '自拟标注与固定转写，未调用模型。原始列模拟直接采用未修订文字，仅供离线观察。对照列采用原页文字。修订列采用预设人工操作。结果不能推断 OCR 或真实试卷定位精度。','',
  '| 编号 | 版面 | 对照 | 原始 | 修订 | 逐题结果 | 校验 |','|---|---|---|---|---|---|---|'];
for(const r of results){
  const cells=[r.name,r.title,score(r.reference),score(r.raw),score(r.corrected),r.corrected.rows.map(x=>x.label+' 题 '+(x.result==='-'?'排除':x.result??'待核')).join('、'),r.ok?'通过':'失败'];
  report.push('| '+cells.join(' | ')+' |');console.log(cells.join('  '));
}
writeFileSync(new URL('report.json',output),JSON.stringify(results,null,2)+'\n');
writeFileSync(new URL('report.md',output),report.join('\n')+'\n');
console.log(fileURLToPath(output));
if(results.some(r=>!r.ok))process.exitCode=1;
