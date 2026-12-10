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
t.done();
