import fs from 'node:fs';
import { suite, run, passed, withConfig } from './helpers.mjs';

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
t.done();
