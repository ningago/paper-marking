// Optional private-corpus regression. No question text, keys or answers are logged.
import assert from 'node:assert/strict';
import {library, localRecord} from '../knowledge.mjs';
import {replay, reportView} from '../scoring/index.mjs';

const lib = library();
assert(lib.catalog.length, '请先构建 v1/data/national.json');
const counts = {papers:lib.catalog.length, keys:0, checked:0, partial:0, pending:0};
for (const paper of lib.catalog) {
  const ref = lib.select({paperId:paper.id});
  for (const {n, multi} of paper.slots) {
    const q = ref.paper.questions[n - 1];
    assert.equal(q.n, n);
    assert.equal(q.answer.length > 1, multi);
    const mask = letters => [...letters].reduce((bits, c) => bits | (1 << 'ABCD'.indexOf(c)), 0);
    const key = mask(q.answer);
    counts.keys++;
    for (let bits = 1; bits < 16; bits++) {
      if (!multi && (bits & (bits - 1)) !== 0) continue;
      const value = [...'DCBA'].filter(c => bits & mask(c)).join('');
      const expected = bits === key ? q.max : (bits & ~key) !== 0 ? 0 : q.partial ?? null;
      const record = localRecord(ref, {[n]:value});
      const view = reportView(record);
      assert.equal(view.items[0].score, expected);
      assert.equal(view.summary.max, expected === null ? null : q.max);
      assert.equal(view.summary.score, expected);
      assert.equal(view.input, undefined);
      assert.equal(view.findings, undefined);
      assert.equal(JSON.stringify(replay(JSON.parse(JSON.stringify(record)))) === JSON.stringify(record), true, '复算结果不一致');
      if (expected === null) counts.pending++;
      else if (expected > 0 && expected < q.max) counts.partial++;
      counts.checked++;
    }
  }
}
assert(counts.checked > 0, '题库中没有可核对的选择题');
console.log(counts);
