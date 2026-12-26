import assert from 'node:assert/strict';
import {digest} from '../store.mjs';
import {compileRule} from '../scoring/index.mjs';
import {problems} from './problems.mjs';
import {expected, observations} from './annotations.mjs';

export const version = 'math-dev/1.1-B.1';
const tags = {
  written: ['标准解','等价解','缺少关键步骤','首错后继续推导','明确空白'],
  fill: ['标准集合','等价集合','符号错误','漏填元素','明确空白'],
  single: ['正确','干扰项一','干扰项二','明确多涂','明确空白'],
  multi: ['全对','漏选','混入错项','仅选错项','明确空白']
};

function judgment(rule, answer, observation, id) {
  const {marks, firstError} = observation;
  assert.deepEqual(Object.keys(marks).sort(), rule.points.map(p => p.id).sort(), `${id} 观察项不完整`);
  return {questionId: rule.questionId, questionVersion: rule.questionVersion,
    ruleVersion: rule.version, answerVersion: answer.version,
    paths: [{id: rule.paths[0].id, firstError, marks: Object.entries(marks).map(([key, mark]) => ({
      id: key, level: mark.level, reason: mark.reason, evidence: mark.lines.map(n => {
        const line = answer.lines[n - 1];
        assert(line, `${id} ${key} 引用不存在的第 ${n} 行`);
        return {line: line.id, quote: line.text};
      })
    }))}]};
}

function checkTarget(id, rule, target, needsPoints) {
  assert(target && (target.score === null ? Boolean(target.code) : Number.isFinite(target.score) &&
    !target.code && Number.isInteger(target.score * 2) && target.score >= 0 && target.score <= rule.max), `${id} 预期分无效`);
  if (!needsPoints) return;
  assert.deepEqual(Object.keys(target.points).sort(), rule.points.map(p => p.id).sort(), `${id} 预期分项不完整`);
  for (const p of rule.points) {
    assert(p.levels.some(l => l.score === target.points[p.id]), `${id} ${p.id} 预期分与档位不符`);
  }
  assert.equal(Object.values(target.points).reduce((a,b) => a+b, 0), target.score, `${id} 预期分合计错误`);
}

export function buildBatch(source = problems) {
  const samples = [], groups = new Set(), ids = new Set(), stems = new Set();
  for (const p of source) {
    const {question, rule, responses, group, split, topic, rights, reference, methods} = p;
    const {id, kind} = question;
    assert(!ids.has(id) && !groups.has(group) && !stems.has(question.stem), `${id} 母题或题组重复`);
    ids.add(id); groups.add(group); stems.add(question.stem);
    assert(split === 'dev' && rights && group && topic && reference && methods.length, `${id} 缺少来源或分组`);
    compileRule(question, rule);
    assert(responses.length === 5 && expected[id]?.length === 5 && !responses[4].length &&
      new Set(responses.map(r => r.join('\n'))).size === 5, `${id} 作答重复或不足五种`);
    responses.forEach((texts, i) => {
      const sampleId = `${id}-${i+1}`;
      const lines = texts.map((text, index) => ({id: `L${index+1}`, type: 'answer', text}));
      const answer = {questionId: id, questionVersion: question.version, version: `a-${digest(JSON.stringify(lines)).slice(0,16)}`,
        status: lines.length ? 'complete' : 'blank', confirmed: true, lines};
      const unit = {question, rule, answer};
      const needsPoints = kind === 'written' && lines.length > 0;
      checkTarget(sampleId, rule, expected[id][i], needsPoints);
      if (needsPoints) unit.judgment = judgment(rule, answer, observations[id][i], sampleId);
      samples.push({id: sampleId, split, group, topic, rights, reference, methods, tag: tags[kind][i],
        expected: expected[id][i], unit});
    });
  }
  assert.equal(groups.size, 10, '首批必须有十道母题');
  // These changes affect the input, never just the expected reason. Keep out of the main denominator.
  for (const [id, base, tag, code, change] of [
    ['E01','Q02-3','缺页','INCOMPLETE',u => { u.answer.status = 'missing'; u.answer.lines = []; delete u.judgment; }],
    ['E02','Q08-1','错卷','RULE_VERSION',u => { u.rule.questionId = 'other-paper'; }],
    ['E03','Q09-1','答案冲突','CONFLICT',u => { u.rule.conflict = true; }],
    ['E04','Q07-1','缺满分','MAX',u => { delete u.question.max; delete u.rule.max; }]
  ]) {
    const sample = structuredClone(samples.find(s => s.id === base));
    change(sample.unit);
    samples.push({...sample, id, tag, split: 'exceptions', expected: {score: null, code}});
  }
  return structuredClone(samples);
}

// Allow-list the only material the direct scorer may see. Do not expose the variant via row order or ID.
export function inputs(samples) {
  const dev = samples.filter(s => s.split === 'dev');
  assert.equal(new Set(dev.map(s => s.id)).size, dev.length, '样本编号重复');
  const items = dev.map(({unit: {question, rule, answer}, reference}) => {
    const material = {question, rule, answer, reference};
    return {key: digest(JSON.stringify(material)), ...material};
  });
  assert.equal(new Set(items.map(x => x.key)).size, items.length, '输入重复');
  // Bind each private sample ID to its material before shuffling the exported rows.
  const mapping = dev.map((s,i) => [s.id, items[i].key]).sort();
  const batch = digest(JSON.stringify([version, mapping]));
  items.sort((a,b) => a.key < b.key ? -1 : 1);
  return structuredClone({version, batch, items});
}
