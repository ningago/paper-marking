import {readFileSync} from 'node:fs';
import {format, replay, scoreSheet} from '../scoring/index.mjs';

// Run offline in a terminal. Only --record emits private inputs for later replay.
try {
  const args = process.argv.slice(2);
  const files = args.filter(arg => arg !== '--record');
  if (files.length > 1 || files[0]?.startsWith('-')) throw Error('用法：node tools/score.mjs [文件.json] [--record]');
  const file = files[0] ?? new URL('../test/fixtures/extrema.json', import.meta.url);
  const input = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const record = input?.format === format ? replay(input) : scoreSheet(input);
  console.log(JSON.stringify(args.includes('--record') ? record : record.report, null, 2));
} catch (error) {
  console.error(error.code ?? 'INPUT', error.message);
  process.exitCode = 1;
}
