import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {parseArgs} from 'node:util';
import {digest} from '../store.mjs';
import {evaluate, markdown} from '../evaluation/evaluate.mjs';

const read = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
const write = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2)+'\n');
try {
  const {values} = parseArgs({options: {history: {type:'boolean'}, import: {type:'string'}}});
  const capture = values.history ? read(new URL('../../output/national/detail.json',import.meta.url)) : undefined;
  const run = values.import !== undefined ? read(values.import) : undefined;
  if (values.import !== undefined && !run) throw Error('整题结果文件为空');
  const {report, batch, records} = evaluate({run, capture});
  const directory = fileURLToPath(new URL(`../../output/evaluation/${digest(JSON.stringify(report)).slice(0,16)}/`,import.meta.url));
  mkdirSync(join(directory, 'records'), {recursive:true});
  write(join(directory, 'inputs.json'), batch);
  write(join(directory, 'report.json'), report);
  for (const [id, record] of Object.entries(records)) write(join(directory, 'records', `${id}.json`),record);
  const path = join(directory,'report.md');
  writeFileSync(path, markdown(report));
  const {structured: {all}, exceptions, direct, history} = report;
  console.log(`${all.questions} 道母题，${all.samples} 份作答，按点出分 ${all.scored}/${all.expectedScores}，应待核 ${all.expectedHolds}，差异 ${all.failures}。`);
  console.log(`独立异常 ${exceptions.samples} 份，差异 ${exceptions.failures}，危险给分 ${exceptions.unsafe}。`);
  console.log(`${direct.source} ${direct.all.samples} 份，差异 ${direct.all.failures}。`);
  if (history) console.log(`历史详批 ${history.all.samples} 份，差异 ${history.all.failures}。`);
  console.log(`仅用于离线回归，未经教师裁定。新增 API 费用 0 元。\n${path}`);
  if (all.failures || exceptions.failures || direct.all.failures || history?.all.failures) process.exitCode = 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
