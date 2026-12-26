import {byId, check, freeze, list, object, text, validMax, validScore} from './common.mjs';
import {validateObjective} from './objective.mjs';

const names = new Map([
  ['attached', '按所附细则'], ['national', '全国卷解析核对'],
  ['key', '答案核对'], ['simulated', '模拟评分']
]);

function validatePath(path, points, max) {
  check(list(path.points) && new Set(path.points).size === path.points.length,
    'BAD_PATH', '解法路径缺少评分点或重复计分');
  const members = new Set(path.points), groups = new Set();
  let total = 0;
  for (const id of members) {
    const point = points.get(id);
    check(point, 'BAD_PATH', '解法路径包含未知评分点');
    if (point.exclusive !== undefined) {
      check(text(point.exclusive) && !groups.has(point.exclusive), 'EXCLUSIVE', '同一解法不得叠加互斥评分点');
      groups.add(point.exclusive);
    }
    total += point.max * 2;
  }
  check(total === max * 2, 'TOTAL', '该解法各评分点满分之和与题目满分不符');

  // Evaluate prerequisites first, regardless of their order in the source rubric.
  const ordered = [], visiting = new Set(), done = new Set();
  function visit(id) {
    if (done.has(id)) return;
    check(members.has(id), 'DEPENDENCY', '先决评分点不在同一解法中');
    check(!visiting.has(id), 'CYCLE', '评分点存在循环依赖');
    visiting.add(id);
    for (const dependency of points.get(id).requires ?? []) visit(dependency);
    visiting.delete(id);
    done.add(id);
    ordered.push(id);
  }
  for (const id of members) visit(id);
  path.points = ordered;
  check(path.caps === undefined || Array.isArray(path.caps), 'CAP', '封顶规则格式错误');
  for (const cap of path.caps ?? []) {
    check(object(cap) && members.has(cap.whenBelowFull) && validScore(cap.limit) && cap.limit < max && text(cap.reason),
      'CAP', '封顶依据或上限无效');
  }
}

function validateSteps(rule, max) {
  const points = byId(rule.points, '评分点');
  const paths = byId(rule.paths, '解法路径');
  check(['review', 'highest'].includes(rule.pathPolicy ?? 'review'), 'BAD_PATH', '多解法取舍规则无效');
  for (const point of points.values()) {
    check(text(point.target) && validMax(point.max), 'POINT', '评分点目标或满分无效');
    check(point.requires === undefined || (Array.isArray(point.requires) && new Set(point.requires).size === point.requires.length),
      'DEPENDENCY', '先决条件无效或重复');
    check(point.followThrough === undefined || typeof point.followThrough === 'boolean', 'DEPENDENCY', '跟随给分规则无效');
    check(point.source === undefined || names.has(point.source), 'SOURCE', '评分点来源无效');
    const levels = byId(point.levels, '得分档');
    const scores = new Set();
    for (const level of levels.values()) {
      check(text(level.condition) && validScore(level.score) && level.score <= point.max, 'LEVEL', '档位条件或分值无效');
      scores.add(level.score);
    }
    check(scores.has(0) && scores.has(point.max), 'LEVEL', '每个评分点必须含零分档与满分档');
  }
  for (const path of paths.values()) validatePath(path, points, max);
  const used = new Set(rule.paths.flatMap(path => path.points));
  check(used.size === points.size, 'BAD_PATH', '存在未纳入任何解法的评分点');
}

// Compile before collecting judgments. Never attach the answer or infer a maximum
// from a model-proposed score. Both inputs are copied before normalization.
export function compileRule(question, rubric) {
  check(object(question) && text(question.id) && text(question.version) && text(question.label) &&
    text(question.source), 'QUESTION', '缺少题干、题目版本或来源');
  const referencedChoice = rubric?.source === 'national' && ['single', 'multi'].includes(question.kind) && text(question.reference);
  check(text(question.stem) || referencedChoice, 'QUESTION', '缺少题干或已确认的原卷题号引用');
  check(validMax(question.max), 'MAX', '题目满分缺失或无法按半分表示');
  check(object(rubric) && text(rubric.version) && rubric.questionId === question.id &&
    rubric.questionVersion === question.version, 'RULE_VERSION', '缺少对应题目版本的评分规则');
  check(names.has(rubric.source) && text(rubric.ref), 'SOURCE', '评分依据来源不明确');
  check(rubric.blankIsZero === undefined || typeof rubric.blankIsZero === 'boolean', 'BLANK', '空白计分规则无效');
  check(!rubric.conflict, 'CONFLICT', '题目与参考材料存在冲突');
  const q = structuredClone(question), rule = structuredClone(rubric);
  check(rule.max === q.max, 'TOTAL', '规则满分与题目满分不一致');
  let basis = names.get(rule.source);
  if (q.kind === 'written') {
    validateSteps(rule, q.max);
    if(rule.source==='national')basis='知识库审核规则';
    else if (rule.source !== 'attached' || rule.points.some(p => p.source && p.source !== 'attached')) basis = '模拟评分';
  } else {
    validateObjective(q, rule);
  }
  return freeze({question: q, rule, basis});
}
