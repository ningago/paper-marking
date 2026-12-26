import assert from 'node:assert/strict';
import {digest} from '../store.mjs';
import {scoreSheet, replay, format} from '../scoring/index.mjs';
import {buildBatch, inputs, version} from './batch.mjs';
import {directResults, history, mockRun} from './legacy.mjs';

// A hold from the legacy contract has no structured reason code and no step scores.
export function compare(expected, actual, checkPoints = true) {
  if (!actual || actual.error) return [actual?.error ?? 'MISSING'];
  const errors = [];
  if (expected.score === null) {
    if (actual.score !== null) errors.push('UNSAFE_SCORE');
    else if (checkPoints && actual.code !== expected.code) errors.push('HOLD_REASON');
  } else if (actual.score === null) errors.push('UNEXPECTED_HOLD');
  else if (actual.score !== expected.score) errors.push('SCORE');
  if (checkPoints) {
    if ((actual.firstError ?? null) !== (expected.firstError ?? null)) errors.push('FIRST_ERROR');
    const points = new Map(actual.points.map(p => [p.id,p.score]));
    for (const key of new Set([...Object.keys(expected.points ?? {}), ...points.keys()])) {
      if (points.get(key) !== expected.points?.[key]) errors.push(`POINT/${key}`);
    }
  }
  return errors;
}

export function stats(rows, field) {
  const eligible = rows.filter(r => r.expected.score !== null);
  const paired = eligible.filter(r => !r[field]?.error && Number.isFinite(r[field]?.score));
  const deltas = paired.map(r => r[field].score - r.expected.score);
  const sum = xs => xs.reduce((n,x) => n+x,0);
  return {samples: rows.length, questions: new Set(rows.map(r => r.group)).size,
    expectedScores: eligible.length, scored: paired.length, expectedHolds: rows.length - eligible.length,
    unsafe: rows.filter(r => r.expected.score === null && Number.isFinite(r[field]?.score)).length,
    failures: rows.filter(r => r[field].errors.length).length,
    missingOrInvalid: rows.filter(r => r[field].error).length,
    severe: paired.filter((r,i) => Math.abs(deltas[i]) >= 0.3*r.max).length,
    meanAbsoluteError: paired.length ? sum(deltas.map(Math.abs))/paired.length : null,
    meanRelativeError: paired.length ? sum(paired.map((r,i) => Math.abs(deltas[i])/r.max))/paired.length : null,
    stricter: deltas.filter(x => x < 0).length, looser: deltas.filter(x => x > 0).length};
}

function summarize(rows, field) {
  const kinds = [...new Set(rows.map(r => r.kind))];
  return {all: stats(rows, field), byKind: Object.fromEntries(kinds.map(k => [k,stats(rows.filter(r => r.kind === k),field)]))};
}

function assess(sample, item, structured) {
  const errors = compare(sample.expected, item, structured);
  if (!item || item.error) return {error: item?.error ?? 'MISSING', errors};
  return {...item, errors};
}

export function evaluate({samples = buildBatch(), run, capture} = {}) {
  const batch = inputs(samples);
  const direct = run ?? mockRun(batch, samples);
  const baseline = directResults(batch, direct);
  const old = capture && history(batch, capture);
  const records = {};
  const rows = samples.map(sample => {
    const {unit, ...metadata} = sample;
    const {question, answer} = unit;
    const record = scoreSheet({schema: 1, units: [unit]});
    const frozen = JSON.parse(JSON.stringify(record));
    assert.deepEqual(replay(frozen), frozen, `${sample.id} 复算不一致`);
    records[sample.id] = frozen;
    const item = frozen.report.items[0];
    const row = {...metadata, kind: question.kind, max: item.max, structured: assess(sample, item, true)};
    if (sample.split === 'dev') {
      const material = batch.items.find(x => x.question.id === question.id && x.answer.version === answer.version);
      row.key = material.key;
      row.direct = assess(sample, baseline.get(row.key), false);
      if (old?.items[sample.id]) row.history = assess(sample, old.items[sample.id], false);
    }
    return row;
  });
  const dev = rows.filter(r => r.split === 'dev');
  const exceptions = rows.filter(r => r.split === 'exceptions');
  const historical = rows.filter(r => r.history);
  const {mode, model, prompt, usage} = direct;
  const report = {version, engine: format, batch: batch.batch, annotation: '临时回归标注，未经教师裁定',
    annotationId: digest(JSON.stringify(samples)), newRequests: 0, newCostYuan: 0,
    structured: summarize(dev,'structured'), exceptions: stats(exceptions,'structured'),
    direct: {source: run ? '外部导入' : '离线模拟整题响应', mode, model, prompt, usage: usage ?? null,
      ...summarize(dev,'direct')},
    history: old ? {model: old.model, mode: old.mode, prompt: old.prompt, utc: old.utc, usage: old.usage,
      ...summarize(historical,'history')} : null,
    rows};
  return {report, batch, records};
}

const names = {all:'全部', written:'解答与证明', single:'单选', multi:'多选', fill:'填空'};
const show = x => x ? x.error ?? x.score ?? `待核 ${x.code ?? ''}` : '—';
const points = scores => Object.entries(scores ?? {}).map(([id,n]) => `${id}=${n ?? '?'}`).join(' ') || '—';
const cell = value => String(value).replaceAll('|','\\|').replace(/[\r\n]+/g, ' ');

export function markdown(report) {
  const {structured, direct, history, exceptions, rows} = report;
  const lines = ['# 数学开发集回归报告', '',
    `批次 \`${report.batch}\` · ${report.version} · ${report.engine} · ${report.annotation}。`, '',
    '按点评分使用固定证据判定。整题结果只比较分数及是否待核。新 API 请求 0 次，新增费用 0 元。',
    `整题来源为${direct.source}（${cell(direct.model)} / ${direct.mode} / ${cell(direct.prompt)}）。`,
    '本报告不衡量教师一致率、手写识别或盲测精度。严重偏差指分差达到满分的 30%。', '',
    '|流程|题型|母题|作答|已判/应判|危险给分/应待核|缺失或无效|严重偏差/已判|不符|',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|'];
  const fraction = (n, total) => total ? n+'/'+total : '—';
  function summary(title, kind, s) {
    lines.push(`|${title}|${kind}|${s.questions}|${s.samples}|${fraction(s.scored,s.expectedScores)}|${fraction(s.unsafe,s.expectedHolds)}|${s.missingOrInvalid}|${fraction(s.severe,s.scored)}|${s.failures}|`);
  }
  for (const [title, data] of [['按点', structured],['整题', direct],['历史详批',history]]) {
    if (!data) continue;
    summary(title, '全部', data.all);
    for (const [k,v] of Object.entries(data.byKind)) summary(title, names[k], v);
  }
  summary('按点', '独立异常', exceptions);
  if (history) lines.push('', `历史回放仅覆盖原图对应的两份作答，模型 ${cell(history.model)}，耗时 ${history.usage.ms} ms，原请求实扣 ${history.usage.usd} 美元。`);
  lines.push('', '## 逐份核对', '', '点击编号打开该份复算记录。每行分项均来自按点结算，整题流程没有逐点输出。', '',
    '|作答|类型|期望|按点|整题|历史|预期分项|实际分项|首错|差异|', '|---|---|---:|---:|---:|---:|---|---|---|---|');
  for (const r of rows) {
    const actual = Object.fromEntries(r.structured.points.map(p => [p.id,p.score]));
    const differences = ['structured','direct','history'].flatMap(k => (r[k]?.errors ?? []).map(e => `${k} ${e}`));
    lines.push(`|[${r.id}](records/${r.id}.json)|${r.tag}|${show(r.expected)}|${show(r.structured)}|${show(r.direct)}|${show(r.history)}|${points(r.expected.points)}|${points(actual)}|${r.structured.firstError ?? '—'}|${differences.join('、') || '—'}|`);
  }
  return lines.join('\n')+'\n';
}
