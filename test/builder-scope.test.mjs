import fs from 'node:fs';
import path from 'node:path';
import { suite, run, transcript, denied, passed, withConfig, TMP } from './helpers.mjs';

const t = suite('builder-scope');
const start = (prompt, subagent_type = 'general-purpose') => ({ tool_name: 'Agent', tool_input: { prompt, subagent_type } });

t.ok('a helper with no scope is refused', denied(run('builder-scope', start('Fix the login bug.'))));
t.ok('an empty Touches line is refused', denied(run('builder-scope', start('Fix it.\nTouches:\n'))));
t.ok('a Touches line passes', passed(run('builder-scope', start('Fix it.\nTouches: src/login.js, test/login.test.js'))));
t.ok('a read-only helper passes', passed(run('builder-scope', start('READ-ONLY: writes no file\nFind the bug.'))));
t.ok('an exempt type passes', passed(run('builder-scope', start('Run the tests.', 'checker'), withConfig({ scopeExempt: ['checker'] }))));
t.ok('a custom label is honoured', passed(run('builder-scope', start('Fix it.\nFiles: src/**'), withConfig({ touchesLabel: 'Files:' }))));

const prompt = (text) => ({ type: 'user', isSidechain: true, message: { role: 'user', content: text } });
const scoped = transcript([prompt('Fix it.\nTouches: src/login/**, `README.md`')], { helper: true });
const unscoped = transcript([prompt('Look around.')], { helper: true });
const write = (rel, tp = scoped) => ({ tool_name: 'Edit', tool_input: { file_path: path.join(TMP, rel) }, transcript_path: tp, agent_id: 'a1' });

t.ok('a write inside the scope passes', passed(run('builder-scope', write('src/login/form.js'))));
t.ok('a write to a named file passes', passed(run('builder-scope', write('README.md'))));
t.ok('a write outside the scope is refused', denied(run('builder-scope', write('src/billing/total.js'))));
t.ok('a write to the root config is refused', denied(run('builder-scope', write('package.json'))));
t.ok('a helper that declared no scope is not judged on writes', passed(run('builder-scope', write('anything.js', unscoped))));
{
  // The harness hands the helper's call the parent's transcript; the helper's own file beside it holds the scope.
  const parent = transcript([prompt('please fix the login')]);
  const dir = path.join(parent.slice(0, -'.jsonl'.length), 'subagents');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'agent-b1.jsonl'), JSON.stringify(prompt('Fix it.\nTouches: src/login/**')) + '\n');
  const viaParent = (rel) => ({ tool_name: 'Edit', tool_input: { file_path: path.join(TMP, rel) }, transcript_path: parent, agent_id: 'b1' });
  t.ok('parent transcript given: the helper\'s own scope still holds', denied(run('builder-scope', viaParent('src/billing/total.js'))));
  t.ok('parent transcript given: a write inside the scope passes', passed(run('builder-scope', viaParent('src/login/form.js'))));
}
t.ok('the main session is not judged on writes', passed(run('builder-scope', { tool_name: 'Edit', tool_input: { file_path: path.join(TMP, 'x.js') }, transcript_path: transcript([prompt('Touches: a.js')]) })));
for (const p of ['Fix it.\nTouches:\nThen run the tests.', 'Touches:\n\nRefactor the whole repo.', 'Touches:\r\nRefactor.']) {
  t.ok(`an empty Touches line does not take its files from the next line: ${JSON.stringify(p)}`, denied(run('builder-scope', start(p))));
}
for (const p of ['Touches:\n- src/a.js', 'Touches:\r\n* `src/a.js`\r\n']) t.ok(`a list under the label is a scope: ${JSON.stringify(p)}`, passed(run('builder-scope', start(p))));
for (const p of ['Touches:\n1. src/a.js\n2. src/b.js', 'Touches:\n1) src/a.js', 'Touches:\n• src/a.js']) t.ok(`a numbered or dotted list is a scope: ${JSON.stringify(p)}`, passed(run('builder-scope', start(p))));
for (const [what, scope] of [['thousands of brace groups', '{a,b}'.repeat(3800)], ['brace groups that multiply', '{a,b,c,d}'.repeat(8)], ['a huge list after some groups', `${'{a,b}'.repeat(9)}{${'x,'.repeat(9000)}x}`]]) {
  const began = Date.now();
  t.ok(`${what}: refused at the start`, denied(run('builder-scope', start(`Touches: ${scope}`))));
  t.ok(`${what}: the write is refused`, denied(run('builder-scope', write('src/a.js', transcript([prompt(`Touches: ${scope}`)], { helper: true })))));
  t.ok(`${what}: read quickly`, Date.now() - began < 4000);
}

const SCOPES = [
  // [what, the prompt, writes that pass, writes that are refused]
  ['every line of a list under the label', 'Touches:\n- src/a.js\n- `src/b.js`\n\nDo not touch:\n- package.json', ['src/a.js', 'src/b.js'], ['src/c.js', 'package.json']],
  ['a list after a filled label is prose', 'Touches: src/a.js\n- also read package.json', ['src/a.js'], ['package.json']],
  ['a folder with a slash covers what is in it', 'Touches: src/, app/login', ['src/a.js', 'src/deep/b.js', 'app/login/form.js'], ['srcs/a.js', 'app/other.js']],
  ['a bare word is not a folder', 'Touches: src/a.js, leave test alone', ['src/a.js'], ['test/b.js']],
  ['a lone slash covers nothing', 'Touches: src/a.js / test', ['src/a.js'], ['/etc/x', 'test/b.js']],
  ['braces', 'Touches: src/{a,b}.js, lib/**/*.{ts,tsx}', ['src/a.js', 'src/b.js', 'lib/x/y.tsx'], ['src/c.js', 'lib/x/y.js']],
  ['a numbered list', 'Touches:\n1. src/a.js\n2. src/b.js', ['src/a.js', 'src/b.js'], ['src/c.js']],
  ['an unclosed brace', 'Touches: src/{a, src/b.js', ['src/b.js'], ['src/a.js']],
  ['absolute globs', 'Touches: /work/proj/src/**, /work/proj/README.md', ['src/a.js', 'README.md'], ['package.json', '/etc/x.js']],
  ['the whole project as an absolute glob', 'Touches: /work/proj/**', ['src/a.js'], ['/etc/x.js']],
  ['punctuation after a name', 'Touches: `src/a.js`; src/b.js, "src/c.js".', ['src/a.js', 'src/b.js', 'src/c.js'], ['src/d.js']],
  ['brackets and parentheses in folder names', 'Touches: app/[id]/page.tsx, app/(auth)/page.tsx', ['app/[id]/page.tsx', 'app/(auth)/page.tsx'], ['app/i/page.tsx']],
  ['a sibling working copy', 'Touches: **/*.js', ['/work/proj-wt/src/a.js'], []],
];
for (const [what, text, yes, no] of SCOPES) {
  const tp = transcript([prompt(text)], { helper: true });
  const go = (file) => run('builder-scope', { tool_name: 'Write', tool_input: { file_path: path.posix.resolve('/work/proj', file) }, transcript_path: tp, agent_id: 'a1' }, { CLAUDE_PROJECT_DIR: '/work/proj' });
  for (const f of yes) t.ok(`${what}: ${f} passes`, passed(go(f)));
  for (const f of no) t.ok(`${what}: ${f} is refused`, denied(go(f)));
}
t.ok('a cwd that is not text does not switch the guard off', denied(run('builder-scope', { ...write('src/billing/total.js'), cwd: 5 }, { CLAUDE_PROJECT_DIR: undefined })));
for (const key of ['touchesLabel', 'readOnlyMarker']) t.ok(`${key} set to null falls back to the default`, denied(run('builder-scope', start('Fix it.'), withConfig({ [key]: null }))));
{
  const began = Date.now();
  run('builder-scope', start('\n'.repeat(100000)));
  t.ok('a long blank prompt is read quickly', Date.now() - began < 2000);
}
t.done();
