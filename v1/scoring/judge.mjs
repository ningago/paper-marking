import {byId, check, list, object, ScoringError, text} from './common.mjs';
import {objectiveScore} from './objective.mjs';

const lineText = line => line.corrected ?? line.text;

function answerLines(q, answer) {
  check(object(answer) && text(answer.version) && answer.questionId === q.id && answer.questionVersion === q.version,
    'ANSWER_VERSION', '缺少本题对应版本的作答');
  check(typeof answer.confirmed === 'boolean', 'ANSWER', '作答确认状态缺失');
  if (answer.status === 'blank') {
    check(answer.confirmed && Array.isArray(answer.lines) && !answer.lines.length,
      'BLANK', '空白作答未确认或与转写冲突');
    return new Map();
  }
  check(answer.status === 'complete', 'INCOMPLETE', '缺少作答、页面不完整或转写不清');
  const lines = byId(answer.lines, '作答行');
  for (const line of lines.values()) {
    check(line.type === 'answer' && text(line.text) && (line.page === undefined ||
      (Number.isSafeInteger(line.page) && line.page >= 1)), 'LOCATION', '证据必须来自有效的答卷位置');
    check(line.region === undefined || text(line.region), 'LOCATION', '答卷区域标识无效');
    check(line.corrected === undefined || (answer.confirmed && text(line.corrected)), 'CORRECTION', '请确认作答修订内容');
  }
  return lines;
}

function evidenceFor(mark, lines, positive) {
  check((mark.evidence === undefined || Array.isArray(mark.evidence)) && (!positive || list(mark.evidence)),
    'EVIDENCE', '给分项缺少作答证据');
  return (mark.evidence ?? []).map(ref => {
    const line = lines.get(ref?.line);
    check(line && (ref.page === undefined || ref.page === line.page) &&
      (ref.region === undefined || ref.region === line.region) && (ref.type === undefined || ref.type === 'answer') && text(ref.quote) && lineText(line).includes(ref.quote), 'EVIDENCE', '引用与对应答卷行不符');
    return {line: line.id, page: line.page ?? null, region: line.region ?? null, quote: ref.quote};
  });
}

function evaluatePath(path, candidate, points, lines) {
  const marks = byId(candidate.marks, '判定项');
  check(marks.size === path.points.length && path.points.every(id => marks.has(id)),
    'MARKS', '判定项不完整或混用了其他解法的评分点');
  const findings = new Map();
  for (const id of path.points) {
    const p = points.get(id), mark = marks.get(id);
    check(text(mark.reason), 'REASON', '缺少评分点判定理由');
    check(mark.uncertain !== true || mark.level === null, 'UNCERTAIN', '有疑问的评分点不能直接给分');
    const level = p.levels.find(l => l.id === mark.level);
    check(mark.level === null || level, 'UNKNOWN_LEVEL', '判定引用了规则外的档位');
    const evidence = evidenceFor(mark, lines, level?.score > 0);
    const prerequisites = (p.requires ?? []).map(key => findings.get(key));
    const unmet = prerequisites.filter(x => x.score !== x.max).map(x => x.id);
    let score = level?.score ?? null;
    let adjustment = '';
    if (unmet.length && score !== null) {
      if (prerequisites.some(x => x.score === null)) {
        score = null;
        adjustment = '先决步骤待核';
      } else if (p.followThrough === true) {
        adjustment = '规则允许首错后独立给分';
      } else {
        score = 0;
        adjustment = '先决步骤未达满分，该项不计分';
      }
    }
    findings.set(id, {id, target: p.target, max: p.max, level: mark.level, score,
      condition: level?.condition ?? null, source: p.source ?? null,
      reason: mark.reason, evidence, unmet, adjustment});
  }
  const steps = [...findings.values()];
  const firstError = candidate.firstError ?? null;
  if (firstError !== null) {
    const point = findings.get(firstError);
    check(point && point.score !== null && point.score < point.max, 'FIRST_ERROR', '首错位置与评分点判定不符');
  }
  if (steps.some(x => x.score === null)) return {id: path.id, firstError, score: null, steps, caps: []};
  const subtotal = steps.reduce((sum, step) => sum + step.score * 2, 0);
  const caps = (path.caps ?? []).filter(cap => {
    const step = findings.get(cap.whenBelowFull);
    return step.score < step.max && cap.limit * 2 < subtotal;
  });
  const score = caps.reduce((n, cap) => Math.min(n, cap.limit * 2), subtotal) / 2;
  return {id: path.id, firstError, score, steps, caps};
}

function written(q, rule, answer, judgment, lines) {
  check(object(judgment) && judgment.questionId === q.id && judgment.questionVersion === q.version &&
    judgment.ruleVersion === rule.version && judgment.answerVersion === answer.version,
    'STALE', '判定与题目、规则或作答版本不匹配');
  const paths = byId(rule.paths, '解法路径'), points = byId(rule.points, '评分点');
  const candidates = byId(judgment.paths, '候选解法');
  const alternatives = [];
  for (const [id, candidate] of candidates) {
    check(paths.has(id), 'UNKNOWN_PATH', '本解法尚无对应的评分路径');
    alternatives.push(evaluatePath(paths.get(id), candidate, points, lines));
  }
  if (alternatives.some(x => x.score === null)) {
    return {score: null, code: 'UNCERTAIN', reason: '存在待核的评分点', alternatives};
  }
  const best = alternatives.reduce((a, b) => b.score > a.score ? b : a);
  if (rule.pathPolicy !== 'highest' && alternatives.some(x => x.score !== best.score)) {
    return {score: null, code: 'PATH_CONFLICT', reason: '多条解法得分不同，细则未指定取舍方式', alternatives};
  }
  const reasons = best.steps.filter(s => s.score < s.max).map(s => s.adjustment || s.reason);
  reasons.push(...best.caps.map(c => c.reason));
  return {score: best.score, path: best.id, firstError: best.firstError, reason: reasons.map(s => s.replace(/[。]+$/, '')).join('。') || '各评分点均已满足', alternatives};
}

export function judgeUnit(compiled, answer, judgment) {
  const {question: q, rule} = compiled;
  try {
    const lines = answerLines(q, answer);
    if (answer.status === 'blank') {
      check(rule.blankIsZero === true, 'BLANK', '未明确空白题计分规则');
      return {score: 0, reason: '已确认空白，按规则记零'};
    }
    if (q.kind === 'written') return written(q, rule, answer, judgment, lines);
    const score = objectiveScore(q, rule, answer);
    if (rule.source === 'national' && ['single', 'multi'].includes(q.kind)) {
      const reason = score === q.max ? '与解析答案一致。' : score === 0 ? `存在错选，参考答案为 ${rule.key}。` :
        `漏选，按本卷说明得 ${score} 分，参考答案为 ${rule.key}。`;
      return {score, reason};
    }
    return {score, reason: score === q.max ? '与参考答案一致' : score > 0 ? '按本题漏选规则给分' : '与参考答案不符'};
  } catch (e) {
    if (!(e instanceof ScoringError)) throw e;
    return {score: null, code: e.code, reason: e.message};
  }
}
