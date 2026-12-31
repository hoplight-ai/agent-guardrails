import fs from 'node:fs';
import path from 'node:path';
import { suite, run, passed, withConfig, TMP } from './helpers.mjs';

const t = suite('shape-output');
const lines = (n, at = -1) => Array.from({ length: n }, (_, i) => (i === at ? 'ERROR: disk full' : `line ${i + 1}`)).join('\n');
const call = (stdout, tool_name = 'Bash') => ({ tool_name, tool_input: { command: 'make' }, tool_response: { stdout, stderr: '', interrupted: false }, session_id: 'sh' });

const r = run('shape-output', call(lines(1000, 500)));
const out = r.out?.hookSpecificOutput?.updatedToolOutput?.stdout ?? '';
t.ok('long output is shaped', out.length > 0 && out.split('\n').length < 150);
t.ok('the head is kept', out.startsWith('line 1\n'));
t.ok('the tail is kept', /line 1000\n\[shaped/.test(out));
t.ok('an error in the middle is kept', /ERROR: disk full/.test(out));
t.ok('the other fields of the result are kept', r.out?.hookSpecificOutput?.updatedToolOutput?.interrupted === false);
const saved = /full output: (.+)\]$/.exec(out)?.[1];
t.ok('the full output is saved', Boolean(saved) && fs.readFileSync(saved, 'utf8').split('\n').length === 1000);
t.ok('short output is untouched', passed(run('shape-output', call(lines(150)))));
t.ok('other tools are untouched', passed(run('shape-output', call(lines(1000), 'Read'))));
t.ok('a configured threshold is honoured', passed(run('shape-output', call(lines(1000)), withConfig({ shapeLines: 5000 }))));
t.ok('a result with no text is untouched', passed(run('shape-output', { tool_name: 'Bash', tool_response: {} })));

const shaped = (stdout, env, more = {}) => run('shape-output', { ...call(stdout), tool_response: { ...call(stdout).tool_response, ...more } }, env).out?.hookSpecificOutput?.updatedToolOutput;
const pathIn = (o) => /full output: (.+)\]$/.exec(o?.stdout ?? '')?.[1];
const textAt = (file) => (file ? fs.readFileSync(file, 'utf8') : '');

// The harness cuts a very long result and keeps the whole of it in a file of its own.
const whole = `${Array.from({ length: 5000 }, (_, i) => (i === 3000 ? 'error: late one' : `line ${i + 1} ${'.'.repeat(20)}`)).join('\n')}\n`;
const kept = path.join(TMP, 'kept.txt');
fs.writeFileSync(kept, whole);
const cut = (file) => ({ persistedOutputPath: file, persistedOutputSize: whole.length });
const big = shaped(whole.slice(0, 30000), {}, cut(kept));
t.ok('a cut result is shaped from the whole file', /line 5000 /.test(big?.stdout) && /error: late one/.test(big?.stdout) && /of 5000 lines/.test(big?.stdout));
t.ok('a cut result names the file the harness kept', pathIn(big) === kept && fs.readFileSync(kept, 'utf8') === whole);
t.ok('a cut result is no longer marked as cut', Boolean(big) && !('persistedOutputPath' in big) && !('persistedOutputSize' in big));
t.ok('a cut result whose file is gone is untouched', shaped(whole.slice(0, 30000), {}, cut(path.join(TMP, 'gone.txt'))) === undefined);
const wide = path.join(TMP, 'wide.txt');
fs.writeFileSync(wide, Array(300).fill('x'.repeat(2000)).join('\n'));
t.ok('a cut result still too long once shaped is untouched', shaped('x'.repeat(30000), {}, cut(wide)) === undefined);

const middle = (word) => lines(500).replace('line 201\n', `${word}\n`);
for (const word of ['2 errors generated', 'npm ERR! code ELIFECYCLE', 'TypeError: x is not a function', 'FAIL src/a.test.js', 'java.lang.NullPointerException', '3 failing', 'Segmentation fault (core dumped)']) {
  t.ok(`kept as an error: ${word}`, shaped(middle(word))?.stdout.includes(word));
}
t.ok('not an error: mirror', shaped(middle('mirror synced'))?.stdout.includes('mirror') === false);
const many = shaped(Array.from({ length: 500 }, (_, i) => (i >= 100 && i < 200 ? `error ${i}` : `line ${i}`)).join('\n'))?.stdout ?? '';
t.ok('error lines left out are counted', /40 of 100 error lines/.test(many));

for (const [shapeLines, n] of [[50, 60], ['10', 12], ['abc', 5], [null, 5], [0, 5], [-1, 5]]) {
  t.ok(`shapeLines ${JSON.stringify(shapeLines)} leaves ${n} lines alone`, passed(run('shape-output', call(lines(n)), withConfig({ shapeLines }))));
}
t.ok('shapeLines written as text is honoured', passed(run('shape-output', call(lines(1000)), withConfig({ shapeLines: '5000' }))));
t.ok('shapeLines that is no number falls back to 200', shaped(lines(201), withConfig({ shapeLines: 'abc' })) !== undefined);
t.ok('a newline at the end is not a line', passed(run('shape-output', call(`${lines(200)}\n`))));
const ended = `${lines(300)}\n`;
t.ok('the saved copy keeps the newline at the end', textAt(pathIn(shaped(ended))) === ended);

const clock = path.join(TMP, 'clock.cjs');
fs.writeFileSync(clock, 'Date.now = () => 1;\n');
const [a, b] = ['first', 'second'].map((w) => pathIn(shaped(`${w}\n${lines(300)}`, { NODE_OPTIONS: `--require "${clock}"` })));
t.ok('two results in the same millisecond keep their own files', textAt(a).startsWith('first') && textAt(b).startsWith('second'));

if (process.getuid) {
  const tmp = path.join(TMP, 'tmp');
  fs.mkdirSync(tmp);
  const file = pathIn(shaped(lines(300), { TMPDIR: tmp, GUARDRAILS_STATE: '' }));
  const mode = (p) => fs.statSync(p).mode & 0o077;
  const state = path.join(tmp, `agent-guardrails-${process.getuid()}`);
  t.ok('nobody else can read the saved output', Boolean(file) && [file, path.dirname(file), state].every((p) => fs.existsSync(p) && mode(p) === 0));
  fs.mkdirSync(state, { recursive: true });
  fs.chmodSync(state, 0o777);
  t.ok('output is left alone when the folder is open to others', shaped(lines(300), { TMPDIR: tmp, GUARDRAILS_STATE: '' }) === undefined);
}

// An answer longer than a pipe holds must still arrive whole, or the shaping is silently lost.
{
  const wide = run('shape-output', call(Array.from({ length: 300 }, (_, i) => `${i} ${'x'.repeat(8000)}`).join('\n')));
  const kept = wide.out?.hookSpecificOutput?.updatedToolOutput?.stdout ?? '';
  t.ok('a shaped output of 800 KB still arrives', kept.startsWith('0 x') && kept.split('\n').length < 150);
}
t.done();
