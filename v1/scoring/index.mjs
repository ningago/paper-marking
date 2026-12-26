import {check, freeze, list, object, ScoringError, text, validMax} from './common.mjs';
import {compileRule} from './rubric.mjs';
import {judgeUnit} from './judge.mjs';

export {compileRule};
export const format = 'math-scoring/1.1-A';

function flatten(sheet) {
  check(object(sheet) && sheet.schema === 1 && list(sheet.units), 'SCHEMA', '需要版本 1 的非空计分清单');
  const selections = sheet.selections ?? {};
  check(object(selections), 'SELECTION', '选做题选择格式错误');
  const groups = new Map(), ids = new Set(), labels = new Set(), rows = [];
  function identity(q) {
    check(object(q) && text(q.id) && q.id === q.id.trim() && !ids.has(q.id) && text(q.label),
      'IDENTITY', '题目标识重复或无效');
    const label = q.label.normalize('NFKC').replace(/\s+/g, '');
    check(!labels.has(label), 'IDENTITY', '题号重复');
    ids.add(q.id);
    labels.add(label);
  }
  for (const unit of sheet.units) {
    const q = unit?.question;
    identity(q);
    check(q.parentId === undefined, 'PARENT', '小问必须归属于父题');
    if (q.group !== undefined) {
      check(text(q.group), 'SELECTION', '选做组标识无效');
      if (!groups.has(q.group)) groups.set(q.group, new Set());
      groups.get(q.group).add(q.id);
    }
    if (unit.parts === undefined) {
      rows.push({unit, root: q});
      continue;
    }
    check(list(unit.parts) && !unit.rule && !unit.answer && !unit.judgment && q.kind === 'group',
      'PARENT', '父题只汇总，不能与小问同时计分');
    const validTotal = validMax(q.max) && unit.parts.every(p => validMax(p?.question?.max)) &&
      unit.parts.reduce((sum, p) => sum + p.question.max * 2, 0) === q.max * 2;
    for (const part of unit.parts) {
      const sub = part?.question;
      identity(sub);
      check(part.parts === undefined && sub.parentId === q.id && sub.group === undefined,
        'PARENT', '小问归属错误或重复分组');
      rows.push({unit: part, root: q, invalidTotal: !validTotal});
    }
  }
  for (const [group, id] of Object.entries(selections)) {
    check(groups.get(group)?.has(id), 'SELECTION', '选做题与题组不匹配');
  }
  return rows;
}

const reviewReasons = new Map(Object.entries({
  TECHNICAL:'技术中断，本题未完成评分。',
  CONFLICT:'卷别、题号、答案或评分材料存在冲突，请核对原题。',
  USER_HOLD:'用户保留待核，本题暂不计分。',
  MIXED:'题干和作答无法可靠分离，请分开上传。',
  SELECTION:'尚未确定选做题，请核对本批范围。',
  QUESTION:'题干、图表或题型不完整，请补充题目。',
  MAX:'缺少明确满分或分值无法按半分表示。',
  BLANK:'疑似空白，未经确认不能记零。',
  LOCATION:'转写行缺失或答卷页码不匹配，请核对原页。',
  INCOMPLETE:'缺少完整作答、页面不全或字迹不清。',
  UNCONFIRMED:'客观题转写未经确认，请核对原页。全国卷选择题可直接录入核分。',
  SOURCE:'细则出处无法核对，请检查上传的参考页。',
  MISSING_RULE:'本题未返回评分规则。',
  MISSING_JUDGMENT:'本题未返回评分点判定。',
  UNCERTAIN:'作答证据不足或解法无法可靠对应评分点。'
}));

function grade({unit, root, invalidTotal}, selections) {
  const {question: q, rule, answer, judgment} = unit;
  const meta = {unitId: q.id, id: q.label, parentId: q.parentId ?? null, max: validMax(q.max) ? q.max : null,
    versions: {question: q.version ?? null, rule: rule?.version ?? null, answer: answer?.version ?? null}};
  if (text(judgment?.version)) meta.versions.judgment = judgment.version;
  if (root.group !== undefined) {
    if (!Object.hasOwn(selections, root.group)) {
      return {...meta, score: null, code: 'SELECTION', reason: '尚未确定选做题', basis: '待核'};
    }
    if (selections[root.group] !== root.id) return {...meta, excluded: true, reason: '未选入本次计分'};
  }
  try {
    check(!invalidTotal, 'PARENT_TOTAL', '小问满分缺失或合计与父题不符');
    if (unit.review !== undefined) {
      check(reviewReasons.has(unit.review), 'REVIEW', '存在未解决的复核项');
      throw new ScoringError(unit.review, reviewReasons.get(unit.review));
    }
    const compiled = compileRule(q, rule);
    return {...meta, basis: compiled.basis, source: rule.ref, ...judgeUnit(compiled, answer, judgment)};
  } catch (e) {
    if (!(e instanceof ScoringError)) throw e;
    return {...meta, basis: '待核', score: null, code: e.code, reason: e.message};
  }
}

// Only the server retains the full inputs. A client report never includes the
// original rubric keys, discarded branches or assessment prompts.
function project(finding, unit) {
  const {alternatives, ...item} = finding;
  const lines = Array.isArray(unit.answer?.lines) ? unit.answer.lines.filter(line => line?.type === 'answer' && text(line.text)) : [];
  const corrected = lines.some(line => text(line.corrected)) && unit.answer.confirmed === true;
  const evidence = lines.map(line => corrected && text(line.corrected) ? line.corrected : line.text).join('\n');
  const chosen = alternatives?.find(path => path.id === finding.path) ?? (alternatives?.length === 1 ? alternatives[0] : null);
  const points = (chosen?.steps ?? []).map(p => ({...p, source: p.source ?? unit.rule.source}));
  const steps = points.map(p => `${p.target}（${p.score ?? '待核'}/${p.max}）${p.reason}${p.adjustment ? '。' + p.adjustment : ''}`);
  for (const cap of chosen?.caps ?? []) steps.push(`封顶 ${cap.limit} 分，${cap.reason}`);
  const page = lines.find(line => Number.isSafeInteger(line.page) && line.page > 0)?.page ?? null;
  const notes = finding.score !== null ? unit.notes : null;
  return {...item, page, evidence: evidence || item.reason, points, caps: chosen?.caps ?? [], steps,
    solution: text(notes?.solution) ? notes.solution : '',
    ...(text(notes?.advice) ? {advice:notes.advice} : {}),
    ...(text(notes?.equivalent) ? {equivalent:notes.equivalent} : {}),
    transcription: corrected ? '按用户修订内容评分' : unit.answer?.confirmed === true ? '已确认' : '未经用户核对的转写'};
}

function summarize(items) {
  const done = items.filter(x => x.score !== null);
  const sum = field => done.reduce((n, x) => n + x[field] * 2, 0) / 2;
  return {graded: done.length, pending: items.length - done.length,
    score: done.length ? sum('score') : null, max: done.length ? sum('max') : null};
}

function projectBatch(report, batch) {
  const {items,summary}=report, calls=new Map();
  const failed=[],pending=[];
  for(const [i,r] of batch.rows.entries()){
    const x=items[i];
    x.refs=r.refs;
    x.blank=r.state==='blank'&&!r.issues.length;
    if(!x.page&&x.score===null)x.evidence='未定位到有效作答';
    x.attempts=r.attempts.length;
    x.transcription=r.state==='hold'||r.issues.length?'保留待核':r.changed?'按用户修订内容评分':r.state==='blank'?'已确认未答':'用户已核对';
    if(r.reused)x.reused=true;
    else for(const a of r.attempts)calls.set(a.id,a);
    if(r.check)x.check='定向复核 · 初判 '+r.check.initial+' → '+(r.check.outcome||'未完成');
    if(r.failure){
      failed.push(x.id);x.failure=r.failure;
      x.reason=(x.score===null?'':x.reason+'。已保留评分，参考解法未完成。')+r.failure;
    }else if(x.score===null){
      pending.push(x.id);
      if(r.issues.length)x.reason=r.issues.join('、');
    }
  }
  summary.pending=pending.length;
  summary.failed=failed.length;
  if(!pending.length)report.tips.length=0;
  const requests=[...calls.values()];
  report.batch={pages:batch.pages.map(({id,fingerprint})=>({id,fingerprint})),end:batch.end,parent:batch.parent,reason:batch.reason,held:batch.cost,charged:batch.charged,
    pending,failed,requests:requests.length,retried:batch.retried,finished:batch.finished,
    tokens:requests.length&&requests.every(a=>Number.isSafeInteger(a.usage?.total_tokens))?requests.reduce((n,a)=>n+a.usage.total_tokens,0):null};
  report.source='手工标注 · 按选定题号汇总';
}

// This entry point is for trusted backend inputs and offline evaluation only.
export function scoreSheet(input) {
  const sheet = structuredClone(input);
  const rows = flatten(sheet);
  const findings = [], items = [], excluded = [];
  for (const row of rows) {
    const finding = grade(row, sheet.selections ?? {});
    if (finding.excluded) excluded.push(finding);
    else {
      findings.push(finding);
      items.push(project(finding, row.unit));
    }
  }
  const bases = new Set(items.map(x => x.basis));
  const basis = bases.size === 1 ? items[0].basis : '分题列示评分依据';
  const summary = summarize(items);
  const tips = summary.pending ? ['待核题未计入已判得分和满分，请逐题核对。'] : [];
  const report = {basis, summary, items, excluded, tips};
  if (sheet.batch) projectBatch(report, sheet.batch);
  if (sheet.checklist) {
    report.audit = sheet.checklist.audit;
    if(sheet.checklist.layout)report.layoutChanges=sheet.checklist.layout.history;
    excluded.push(...sheet.checklist.excluded);
    report.source = '自拟样例 · 固定转写核对 · 本地核分';
  }
  if (sheet.pipeline) {
    report.pipeline = sheet.pipeline;
    if (sheet.paper) report.source = '用户指定原卷 · ' + sheet.paper;
    for (const x of items) if (x.score !== null && x.score < x.max && x.advice) tips.push('第 ' + x.id + ' 题 · ' + x.advice);
  }
  if (sheet.mode === 'local') {
    const source = rows[0].unit.question.source;
    check(rows.every(({unit}) => unit.rule?.source === 'national' && unit.question.source === source &&
      ['single', 'multi'].includes(unit.question.kind)), 'SOURCE', '本地核分须使用同卷选择题');
    report.basis = '本地选项核分';
    report.source = source;
    report.tips.push('仅统计已输入的题目。请核对卷别、题号与选项顺序。');
  }
  return freeze({format, input: sheet, findings, report});
}

// One independently gradable root (or a parent with all of its parts).
export function scoreUnit(unit) {
  return scoreSheet({schema:1, units:[unit]});
}

export function replay(record) {
  check(record?.format === format, 'FORMAT', '该记录不支持此版本复算');
  return scoreSheet(record.input);
}

export function reportView(record) {
  // Legacy jobs stored the report itself, with no scoring envelope.
  if (record?.format === undefined) return record;
  check(record.format === format && Array.isArray(record.report?.items), 'FORMAT', '未知评分记录版本');
  return record.report;
}
