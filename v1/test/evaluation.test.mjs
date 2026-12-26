import test from 'node:test';
import assert from 'node:assert/strict';
import {replay} from '../scoring/index.mjs';
import {problems} from '../evaluation/problems.mjs';
import {buildBatch, inputs} from '../evaluation/batch.mjs';
import {mockRun, history} from '../evaluation/legacy.mjs';
import {evaluate, markdown} from '../evaluation/evaluate.mjs';

test('1.1-B 开发集按母题分组、五种作答齐全，异常独立计数', () => {
  const samples = buildBatch();
  const dev = samples.filter(s => s.split === 'dev');
  assert.equal(dev.length, 50);
  assert.equal(samples.length, 54);
  assert.equal(new Set(samples.map(s => s.id)).size, 54);
  assert.equal(new Set(dev.map(s => s.group)).size, 10);
  for (const group of Object.values(Object.groupBy(dev, s => s.group))) {
    assert.equal(new Set(group.map(s => s.tag)).size, 5);
    assert.equal(group.filter(s => s.unit.answer.status === 'blank').length, 1);
  }
  const bad = structuredClone(problems);
  bad[1].group = bad[0].group;
  assert.throws(() => buildBatch(bad), /重复/);
  bad[1].group = 'Q02';
  bad[0].responses[2] = bad[0].responses[0];
  assert.throws(() => buildBatch(bad), /作答重复/);
});

test('1.1-B 只导出题目、答卷及允许的参考材料，整题快照绑定输入', () => {
  const samples = buildBatch(), batch = inputs(samples);
  assert.equal(batch.items.length, 50);
  assert.equal(new Set(batch.items.map(x => x.key)).size, 50);
  assert.doesNotMatch(JSON.stringify(batch), /"(expected|tag|judgment|firstError|evidence|reason|split|group|methods)":/);
  assert(!batch.items.some(x => x.answer.status === 'missing'));
  samples[0].expected.score = 0;
  samples[0].tag = '隐藏标注';
  assert.deepEqual(inputs(samples), batch);
  samples[0].unit.answer.lines[0].text = '已修改';
  assert.notEqual(inputs(samples).batch, batch.batch);
  assert.throws(() => evaluate({samples}), /复核并更新/);
  assert.throws(() => history(batch, {result:{}}), /历史详批/);
});

test('1.1-B 每份记录可独立复算，同批输出一致，临时标注与程序结果匹配', () => {
  const {report, records} = evaluate();
  assert.deepEqual(report, evaluate().report);
  assert.equal(report.newRequests, 0);
  assert.equal(report.history, null);
  assert.equal(report.direct.all.failures, 0);
  assert.equal(report.structured.all.failures, 0);
  assert.equal(report.structured.all.expectedScores, 49);
  assert.equal(report.structured.all.scored, 49);
  assert.equal(report.structured.byKind.written.samples, 30);
  assert.equal(report.structured.byKind.multi.expectedHolds, 1);
  assert.equal(report.exceptions.failures, 0);
  assert.deepEqual(report.rows.slice(-4).map(x => x.structured.code), ['INCOMPLETE','RULE_VERSION','CONFLICT','MAX']);
  assert.equal(records['Q10-2'].report.items[0].code, 'NO_PARTIAL');
  assert.equal(records['Q09-2'].report.items[0].score, 2);
  assert.equal(records['Q02-3'].report.items[0].score, 3);
  for (const id of ['Q03-4','Q04-4','Q05-4']) {
    const item = records[id].report.items[0];
    assert.equal(item.firstError, 'A');
    assert.match(item.points[1].adjustment, /首错/);
    assert.equal(item.points[1].score, 2);
  }
  assert.equal(Object.keys(records).length, 54);
  for (const record of Object.values(records)) assert.deepEqual(replay(record), record);
  assert.match(markdown(report), /records\/Q02-3.json/);
});

test('1.1-B 总分相同也报告评分点错位，证据不存在时明确待核', () => {
  const samples = buildBatch();
  const marks = samples.find(x => x.id === 'Q02-3').unit.judgment.paths[0];
  marks.firstError = 'C';
  marks.marks[1].level = 'full';
  marks.marks[1].evidence = marks.marks[2].evidence;
  marks.marks[2].level = 'none';
  samples[0].unit.judgment.paths[0].marks[0].evidence[0].quote = '不存在的摘录';
  const {report} = evaluate({samples});
  const item = report.rows.find(x => x.id === 'Q02-3').structured;
  assert.equal(item.score, 3);
  assert.deepEqual(item.errors, ['FIRST_ERROR','POINT/B','POINT/C']);
  assert.equal(report.rows[0].structured.code, 'EVIDENCE');
  assert(report.rows[0].structured.errors.includes('UNEXPECTED_HOLD'));
  assert.equal(report.structured.all.failures, 2);
  assert.equal(report.direct.all.failures, 0);
  assert.match(markdown(report), /POINT\/B/);
});

test('1.1-B 整题比较对漏题、错题、越界、待核、严重偏差及危险给分分别计数', () => {
  const samples = buildBatch(), run = mockRun(inputs(samples), samples);
  const item = i => run.rows[i].raw.items[0];
  item(0).score = 0;
  item(1).score = null;
  item(2).id = '其他题';
  item(3).score = 9;
  item(46).score = 2;
  run.rows.pop();
  const {report} = evaluate({run});
  assert.deepEqual(report.rows.slice(0,4).map(r => r.direct.errors[0]), ['SCORE','UNEXPECTED_HOLD','MISMATCH','INVALID']);
  assert.equal(report.rows[46].direct.errors[0], 'UNSAFE_SCORE');
  assert.equal(report.rows[49].direct.errors[0], 'MISSING');
  const {all} = report.direct;
  assert.equal(all.expectedScores,49);
  assert.equal(all.scored,45);
  assert.equal(all.missingOrInvalid,3);
  assert.equal(all.severe,1);
  assert.equal(all.unsafe,1);
  assert.equal(all.failures,6);
  assert.equal(all.meanAbsoluteError,4/45);
  assert.equal(report.structured.all.failures,0);
  run.rows.push(run.rows[0]);
  assert.throws(() => evaluate({run}),/重复/);
  run.batch = 'other';
  assert.throws(() => evaluate({run}),/批次不符/);
});
