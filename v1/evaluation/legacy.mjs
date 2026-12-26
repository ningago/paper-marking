import assert from 'node:assert/strict';
import {validate} from '../model.mjs';
import {digest} from '../store.mjs';

// Fixed quick-mode test doubles, authored as whole-question responses. No engine marks or targets as input.
// This snapshot only exercises the old report contract. It measures no model capability.
const pinnedBatch = '71a4f0597e5d7c006a3d5882d33f84b8aa4b2117521c735b01eff15fd68f07e3';
const empty = [0,'已确认空白'];
const quick = {
  Q01: [[4,'因式与根正确'],[4,'公式解正确'],[2,'仅报根'],[0,'符号错误，两根均错'],empty],
  Q02: [[6,'最值与位置齐全'],[6,'界与取等点齐全'],[3,'未查左端点，最大值错误'],[3,'左端算错，最大值错误'],empty],
  Q03: [[6,'公差与求和正确'],[6,'配对正确'],[4,'缺求和推导'],[2,'公差错误，列式方法正确'],empty],
  Q04: [[6,'组合数正确'],[6,'两种次序齐全'],[4,'漏写有利情况数'],[2,'误作放回，两种次序计数正确'],empty],
  Q05: [[6,'数量积法正确'],[6,'几何法正确'],[4,'缺夹角计算关系'],[2,'模长错误，余弦列式方法正确'],empty],
  Q06: [[6,'中位线及线面判定正确'],[6,'向量证明成立'],[2,'缺位置条件，不能推出结论'],[2,'仅位置条件正确'],empty],
  Q07: [[5,'集合正确'],[5,'化简后相同'],[0,'含负值'],[0,'缺一个横坐标'],empty],
  Q08: [[5,'特殊角值正确'],[0,'误用余弦值'],[0,'取值错误'],[0,'单选多涂'],empty],
  Q09: [[5,'三个选项均正确'],[2,'漏选 D'],[0,'错选 B'],[0,'只选了 B'],empty],
  Q10: [[5,'平均数及中位数正确'],[null,'漏选未给出具体分值'],[0,'错选 D'],[0,'两项均错'],empty]
};

export function mockRun(batch, samples) {
  assert.equal(batch.batch, pinnedBatch, '题目、作答或规则变更，需复核并更新整题基线');
  const rows = samples.filter(s => s.split === 'dev').map(({id, unit: {question, answer}}) => {
    const input = batch.items.find(x => x.question.id === question.id && x.answer.version === answer.version);
    const [score, reason] = quick[question.id][Number(id.split('-')[1])-1];
    const item = {id: question.label, page: 1, max: question.max, score, reason,
      evidence: answer.lines.map(l => l.text).join('\n') || '已确认空白'};
    return {key: input.key, raw: {basis: '模拟评分', items: [item], tips: []}};
  });
  return {batch: batch.batch, model: 'offline-fixture', prompt: 'quick-fixture-v1', mode: 'quick', rows};
}

// Reuse the production validator. A rejected or absent response must never count as a correct hold.
export function directResults(batch, run) {
  assert.equal(run.batch, batch.batch, '整题结果与输入批次不符');
  assert(['quick','detail'].includes(run.mode) && [run.model,run.prompt].every(x => typeof x === 'string' && x.trim()),
    '需要批阅模式、模型和提示版本');
  const results = new Map();
  for (const {key, raw} of run.rows) {
    const material = batch.items.find(x => x.key === key);
    assert(material && !results.has(key), '未知或重复的整题结果');
    let report;
    try { report = validate(raw, 1, true, run.mode); }
    catch { results.set(key, {error: 'INVALID'}); continue; }
    const [item] = report.items;
    const valid = report.items.length === 1 && item.id === material.question.label && item.max === material.question.max;
    results.set(key, valid ? item : {error: 'MISMATCH'});
  }
  return results;
}

// Verified against the original two-question image and its rubric. Only this exact private capture is eligible.
export function history(batch, capture) {
  assert.equal(batch.batch, pinnedBatch);
  assert.equal(digest(JSON.stringify(capture.result)), 'adbd731262a31a03a688e4277cb8147ed6b8beee4105297eaea339ced53a4b40',
    '历史详批与已核对的两题不符');
  const report = validate(capture.result, 1, true, 'detail');
  return {model: capture.model, mode: 'detail', prompt: '历史图像详批，提示版本未记录', utc: capture.utc,
    usage: {input: capture.usd.input, output: capture.usd.output, ms: capture.ms, usd: capture.usd.actual_cost},
    items: {'Q01-1': report.items[0], 'Q02-3': report.items[1]}};
}
