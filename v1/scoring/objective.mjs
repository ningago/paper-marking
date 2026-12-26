import {check, text, validScore} from './common.mjs';

// Shared with the existing national paper checker. null means no supported score.
export function optionScore(row, choice) {
  if (!/^[A-D]{1,4}$/.test(choice) || new Set(choice).size !== choice.length) return null;
  if (!row.multi) return choice.length === 1 ? (choice === row.answer ? row.max : 0) : null;
  if ([...choice].some(c => !row.answer.includes(c))) return 0;
  return choice.length === row.answer.length ? row.max : row.partial ?? null;
}

// Parse a small, closed set of exact numeric answers. No formula evaluation.
function rational(s) {
  if (!text(s) || s.length > 128) return null;
  const value = s.trim().replaceAll('−', '-');
  const fraction = /^([+-]?\d+)\/([+-]?\d+)$/.exec(value);
  if (fraction) {
    const n = BigInt(fraction[1]), d = BigInt(fraction[2]);
    if (!d) return null;
    return d < 0n ? [-n, -d] : [n, d];
  }
  const decimal = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!decimal) return null;
  const digits = decimal[3] || '';
  return [BigInt(decimal[1] + decimal[2] + digits), 10n ** BigInt(digits.length)];
}
function equal([a, b], [c, d], [tol, scale] = [0n, 1n]) {
  const delta = (a * d - c * b) * scale;
  return (delta < 0n ? -delta : delta) <= tol * b * d;
}
function numericSet(s) {
  if (!text(s) || !/^\{[^{}]*\}$/.test(s.trim())) return null;
  const body = s.trim().slice(1, -1).trim();
  if (!body) return [];
  const values = body.split(/[,，]/).map(rational);
  return values.every(Boolean) ? values : null;
}
const options = s => text(s) && /^[A-D]{1,4}$/.test(s) && new Set(s).size === s.length;

export function validateObjective(q, rule) {
  const valid = condition => check(condition, 'BAD_KEY', '参考答案或给分规则不完整');
  if (q.kind === 'single' || q.kind === 'multi') {
    valid(options(rule.key) && (q.kind === 'single' ? rule.key.length === 1 : rule.key.length > 1));
    valid(rule.partial == null || (q.kind === 'multi' && validScore(rule.partial) && rule.partial < q.max));
    return;
  }
  valid(q.kind === 'fill' && ['number', 'set', 'literal'].includes(rule.compare));
  valid(text(rule.key));
  if (rule.compare === 'number') valid(rational(rule.key));
  if (rule.compare === 'set') valid(numericSet(rule.key));
  if (rule.tolerance !== undefined) {
    const tolerance = rational(rule.tolerance);
    valid(rule.compare === 'number' && tolerance && tolerance[0] >= 0n);
  }
  if (rule.approximate) valid(rule.tolerance !== undefined);
}

export function objectiveScore(q, rule, answer) {
  check(answer.lines.length === 1 && answer.confirmed, 'UNCONFIRMED', '请核对该空或选择题的唯一作答');
  const line = answer.lines[0];
  const value = (line.corrected ?? line.text).trim();
  if (q.kind !== 'fill') {
    const choice = value.toUpperCase();
    check(options(choice), 'AMBIGUOUS', '选项转写不明确');
    if (q.kind === 'single' && choice.length > 1) {
      check(rule.multipleIsWrong === true, 'AMBIGUOUS', '单选出现多项且无多涂规则');
      return 0;
    }
    const score = optionScore({multi: q.kind === 'multi', answer: rule.key, partial: rule.partial, max: q.max}, choice);
    check(score !== null, 'NO_PARTIAL', '漏选，解析未给出漏选的具体分值，请人工核对。');
    return score;
  }
  if (rule.compare === 'literal') {
    check(value === rule.key.trim(), 'EQUIVALENCE', '请人工核对表达式、单位和定义域是否等价');
    return q.max;
  }
  if (rule.compare === 'set') {
    const actual = numericSet(value), key = numericSet(rule.key);
    check(actual, 'EQUIVALENCE', '无法核对集合元素');
    const subset = (a, b) => a.every(x => b.some(y => equal(x, y)));
    return subset(actual, key) && subset(key, actual) ? q.max : 0;
  }
  const actual = rational(value);
  check(actual, 'EQUIVALENCE', '无法确认数值或单位');
  return equal(actual, rational(rule.key), rational(rule.tolerance) ?? undefined) ? q.max : 0;
}
