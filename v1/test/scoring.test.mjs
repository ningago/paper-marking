import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, mkdtempSync, readdirSync, unlinkSync, rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {compileRule, replay, reportView, scoreSheet} from '../scoring/index.mjs';
import {application} from '../server.mjs';
import {store} from '../store.mjs';
import {example} from '../public/example.js';

const sample = JSON.parse(readFileSync(new URL('./fixtures/extrema.json', import.meta.url), 'utf8').replace(/^\uFEFF/, ''));
const written = () => structuredClone(sample.units[0]);
const run = (...units) => scoreSheet({schema: 1, units});
const item = unit => run(unit).report.items[0];
const change = edit => {
  const u = written();
  edit(u, u.judgment.paths[0].marks);
  return item(u);
};
function objective(kind, key, value, options = {}) {
  return {
    question: {id:'obj', version:'q1', label:'1', kind, max:4, stem:'测试题', source:'自拟'},
    rule: {questionId:'obj', questionVersion:'q1', version:'r1', max:4, source:'key', ref:'测试答案', key, ...options},
    answer: {questionId:'obj', questionVersion:'q1', version:'a1', confirmed:true, status:'complete',
      lines:[{id:'first', type:'answer', text:value}]}
  };
}
const single = () => objective('single','B','B');

test('6-point fixture scores 3, ignores proposed numbers, freezes inputs and replays after JSON persistence', () => {
  const u = written();
  const frozen = compileRule(u.question, u.rule);
  assert.throws(() => { frozen.rule.points[0].levels[2].score = 6; }, TypeError);
  u.judgment.score = 6;
  u.judgment.paths[0].marks[1].score = 1;
  const record = run(u);
  assert.deepEqual(record.report.summary, {graded:1, pending:0, score:3, max:6});
  assert.equal(record.report.basis, '模拟评分');
  assert.deepEqual(record.report.items[0].points.map(x => x.score), [2,0,1,0]);
  u.answer.lines[0].text = 'changed';
  assert.notEqual(record.input.units[0].answer.lines[0].text, 'changed');
  const stored = JSON.parse(JSON.stringify(record));
  stored.report.summary.score = 6;
  assert.deepEqual(replay(stored), record);
  assert.throws(() => replay(example.result));
  assert.deepEqual(reportView(example.result), example.result);
});

test('equivalent proof can reuse evidence on distinct points and receive 6/6', () => {
  const result = change((u, marks) => {
    const quote = '0≤(x−2)²≤4，x=2时取下界，x=0时取上界，故最小值1，最大值5。';
    u.answer.lines = [{id:'range', type:'answer', text:quote, region:'R2', page:2}];
    for (const m of marks) Object.assign(m, {level:'full', reason:'由上下界及等号成立条件可得', evidence:[{line:'range',quote}]});
  });
  assert.equal(result.score, 6);
  assert.equal(result.points[0].evidence[0].region, 'R2');
});

test('pending questions retain local findings but never contribute points or maximum', () => {
  const u = written();
  u.judgment.paths[0].marks[1].level = null;
  assert.deepEqual(run(single(), u).report.summary, {graded:1, pending:1, score:4, max:4});
  assert.equal(item(u).points[0].score, 2);
  assert.equal(item(u).score, null);
  assert.deepEqual(run(u).report.summary, {graded:0, pending:1, score:null, max:null});
  u.answer.status = 'cropped';
  assert.equal(item(u).code, 'INCOMPLETE');
  u.answer.status = 'blank';
  assert.equal(item(u).score, null);
  u.answer.lines = [];
  u.answer.confirmed = false;
  assert.equal(item(u).score, null);
  u.answer.confirmed = true;
  assert.equal(item(u).score, 0);
  delete u.rule.blankIsZero;
  assert.equal(item(u).score, null);
});

test('invalid rules and stale judgments fail closed for their own unit', () => {
  const cases = [
    [u => delete u.rule, 'RULE_VERSION'], [u => u.question.max = null, 'MAX'],
    [u => u.rule.max = 5, 'TOTAL'], [u => u.rule.questionVersion = 'old', 'RULE_VERSION'],
    [u => u.judgment.answerVersion = 'old', 'STALE'], [u => u.judgment.ruleVersion = 'old', 'STALE'],
    [u => u.rule.conflict = true, 'CONFLICT'], [u => u.answer.questionId = 'obj', 'ANSWER_VERSION'],
    [u => u.rule.points[0].levels[1].score = 0.25, 'LEVEL'], [u => u.rule.points[0].levels[1].score = -1, 'LEVEL'],
    [u => u.rule.points[0].levels[1].score = 2.5, 'LEVEL'], [u => u.rule.points[0].levels.pop(), 'LEVEL'],
    [u => u.rule.points[1].id = 'A', 'DUPLICATE_ID'], [u => u.rule.paths[0].points.push('D'), 'BAD_PATH'],
    [u => u.rule.paths[0].points.pop(), 'TOTAL'], [u => u.rule.points[0].requires = ['unknown'], 'DEPENDENCY'],
    [u => {u.rule.points[0].requires = ['C'];u.rule.points[2].requires = ['A'];}, 'CYCLE'],
    [u => u.rule.paths[0].caps = [{whenBelowFull:'A',limit:6,reason:'invalid'}], 'CAP'],
    [u => u.judgment.paths[0].id = 'other', 'UNKNOWN_PATH'], [(_,m) => m[0].level = 'fake', 'UNKNOWN_LEVEL'],
    [(_,m) => m.pop(), 'MARKS'], [(_,m) => m[1].id = 'A', 'DUPLICATE_ID'],
    [u => u.answer.lines[0].type = 'rubric', 'LOCATION'], [u => u.answer.lines[0].page = 0, 'LOCATION'],
    [(_,m) => delete m[0].evidence, 'EVIDENCE'], [(_,m) => m[0].evidence[0].line = 'L2', 'EVIDENCE'],
    [(_,m) => m[0].evidence[0].page = 2, 'EVIDENCE'], [(_,m) => m[0].uncertain = true, 'UNCERTAIN'],
    [u => u.judgment.paths[0].firstError = 'A', 'FIRST_ERROR'],
    [(_,m) => m[0].evidence[0].quote = '臆造的公式', 'EVIDENCE'],
    [u => u.answer.lines[0].corrected = '修订后不含原证据', 'EVIDENCE']
  ];
  for (const [edit,code] of cases) {
    const result = change(edit);
    assert.equal(result.score, null, String(edit));
    assert.equal(result.code, code, String(edit));
  }
});

test('half-point bands, prerequisites in arbitrary order, follow-through and most restrictive cap', () => {
  const u = written();
  u.rule.source = 'attached';
  u.rule.points[0].levels[1].score = 1.5;
  u.judgment.paths[0].marks[0].level = 'one';
  assert.equal(item(u).score, 2.5);
  assert.equal(item(u).basis, '按所附细则');
  u.rule.points[0].source = 'simulated';
  assert.equal(item(u).basis, '模拟评分');
  u.rule.points[0].requires = ['B'];
  assert.equal(item(u).score, 1);
  assert.deepEqual(item(u).points.find(x => x.id === 'A').unmet, ['B']);
  u.judgment.paths[0].firstError = 'B';
  u.rule.points[0].followThrough = true;
  assert.equal(item(u).firstError, 'B');
  assert.equal(item(u).score, 2.5);
  u.rule.paths[0].caps = [{whenBelowFull:'B',limit:2,reason:'遗漏端点'}, {whenBelowFull:'D',limit:1.5,reason:'结论错误'}];
  assert.equal(item(u).score, 1.5);
  assert.match(item(u).reason, /结论错误/);
});

test('alternative proofs cannot be spliced, conflicts require explicit path policy', () => {
  const u = written();
  u.rule.points[0].exclusive = 'method';
  u.rule.points.push({...structuredClone(u.rule.points[0]),id:'E'});
  u.rule.paths.push({id:'second',points:['E','B','C','D']});
  const path = structuredClone(u.judgment.paths[0]);
  path.id = 'second';
  path.marks[0].id = 'E';
  path.marks[0].level = 'one';
  u.judgment.paths.push(path);
  assert.equal(item(u).code, 'PATH_CONFLICT');
  u.rule.pathPolicy = 'highest';
  assert.equal(item(u).score, 3);
  assert.equal(item(u).path, 'bounds');
  u.rule.paths[1].points.push('A');
  assert.equal(item(u).code, 'EXCLUSIVE');
});

test('confirmed choices follow explicit single, partial, wrong and ambiguous option policies', () => {
  const score = (...args) => item(objective(...args)).score;
  assert.equal(score('single','B','b'),4);
  assert.equal(score('single','B','BC'),null);
  assert.equal(score('single','B','BC',{multipleIsWrong:true}),0);
  assert.equal(score('multi','ACD','DCa'),4);
  assert.equal(score('multi','ACD','AD'),null);
  assert.equal(score('multi','ACD','AD',{partial:1.5}),1.5);
  assert.equal(score('multi','ACD','AB'),0);
  assert.equal(score('multi','ACD','AA'),null);
  const u = single();
  u.answer.confirmed = false;
  assert.equal(item(u).score,null);
});

test('one fill per unit with exact rational, set, literal and explicit tolerance checks', () => {
  const score = (key,value,compare='number',extra={}) => item(objective('fill',key,value,{compare,...extra})).score;
  assert.equal(score('1/2','2/4'),4);
  assert.equal(score('−1/2','1/-2'),4);
  assert.equal(score('1/3','0.3333'),0);
  assert.equal(score('0.3','0.31','number',{tolerance:'0.01'}),4);
  assert.equal(score('0.3','0.31','number',{approximate:true}),null);
  assert.equal(score('1','1/0'),null);
  assert.equal(score('{1/2,2}','{2， 0.5}','set'),4);
  assert.equal(score('{1,2}','{1,3}','set'),0);
  assert.equal(score('sqrt(2)','√2','literal'),null);
  assert.equal(score('5','5cm'),null);
});

test('optional groups and parent totals prevent double accounting', () => {
  const a = single(), b = written();
  a.question.group = b.question.group = 'one';
  const sheet = {schema:1, units:[a,b]};
  assert.equal(scoreSheet(sheet).report.summary.pending,2);
  sheet.selections = {one:'extrema'};
  const report = scoreSheet(sheet).report;
  assert.equal(report.summary.max,6);
  assert.equal(report.excluded[0].unitId,'obj');
  sheet.selections.one = 'other';
  assert.throws(() => scoreSheet(sheet));
  for (const unit of [a,b]) {
    delete unit.question.group;
    unit.question.parentId = 'root';
  }
  const parent = {question:{kind:'group',id:'root',label:'总题',max:10},parts:[a,b]};
  assert.deepEqual(run(parent).report.summary,{graded:2,pending:0,score:7,max:10});
  parent.question.max = 9;
  assert.equal(run(parent).report.summary.graded,0);
  parent.rule = {};
  assert.throws(() => run(parent));
  assert.throws(() => run(single(),single()));
});

test('SQLite restart and existing report API serve legacy and new reports without exposing grading inputs', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'scoring-'));
  const path = join(dir, 'paper.sqlite'), password = randomUUID();
  const db = store(path,password);
  const owner = db.create('learner',password);
  const record = run(single(),written());
  const fixtures = [[randomUUID(), example.result],[randomUUID(), record]];
  for (const [rid,data] of fixtures) {
    db.hold(owner,rid,'local','核分');
    db.finish(owner,rid,data);
  }
  assert.deepEqual(replay(JSON.parse(db.job(owner,fixtures[1][0]).result)),record);
  db.close();
  const s = application({path,env:{ADMIN_PASSWORD:password},mark:null,knowledge:{catalog:[]}});
  t.after(async () => {
    await new Promise(resolve => s.close(resolve));
    for (const name of readdirSync(dir)) unlinkSync(join(dir,name));
    rmdirSync(dir);
  });
  await new Promise(resolve => s.listen(0,'127.0.0.1',resolve));
  const origin = `http://127.0.0.1:${s.address().port}`;
  const login = await fetch(origin+'/api/login',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({name:'learner',password})});
  const cookie = login.headers.get('set-cookie').split(';')[0];
  for (const [rid,data] of fixtures) {
    const r = await fetch(origin+'/api/report?rid='+rid,{headers:{cookie}});
    assert.equal(r.status,200);
    const result = (await r.json()).result;
    assert.deepEqual(result, reportView(data));
    assert.equal(result.input, undefined);
    assert.equal(result.findings, undefined);
  }
});

test('offline command exports UTF-8 records and replays the saved fixture without a database', t => {
  const cli = fileURLToPath(new URL('../tools/score.mjs', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(),'score-cli-'));
  const path = join(dir,'record.json');
  t.after(() => {
    for (const name of readdirSync(dir)) unlinkSync(join(dir,name));
    rmdirSync(dir);
  });
  const execute = (...args) => execFileSync(process.execPath, [cli,...args], {cwd:dir,encoding:'utf8'});
  writeFileSync(path,execute('--record'),'utf8');
  const report = JSON.parse(execute(path));
  assert.equal(report.summary.score,3);
  assert.equal(report.summary.max,6);
  assert.deepEqual(report,JSON.parse(execute()));
  assert.equal(report.input,undefined);
});
