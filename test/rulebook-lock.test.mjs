import path from 'node:path';
import { suite, run, transcript, user, asst, denied, passed, withConfig, TMP, ROOT } from './helpers.mjs';

const t = suite('rulebook-lock');
const PHRASE = 'RULEBOOK EDIT';
const cfg = withConfig({ rulebookPhrase: PHRASE });
const none = transcript([user('make the tests faster')]);
const typed = transcript([user('change the settings'), asst('That needs the phrase.'), user(PHRASE)]);
const call = (tool_name, tool_input, tp = none) => ({ tool_name, tool_input, transcript_path: tp, cwd: TMP });
const p = (rel) => path.join(TMP, rel);

t.ok('Write to settings refused', denied(run('rulebook-lock', call('Write', { file_path: p('.claude/settings.json') }), cfg)));
t.ok('Edit to a hook refused', denied(run('rulebook-lock', call('Edit', { file_path: p('.claude/hooks/x.mjs') }), cfg)));
t.ok('Edit to a nested instruction file refused', denied(run('rulebook-lock', call('Edit', { file_path: p('app/CLAUDE.md') }), cfg)));
t.ok('Edit to the guardrails config refused', denied(run('rulebook-lock', call('Edit', { file_path: p('.claude/guardrails.json') }), cfg)));
t.ok('Edit to this package\'s own guards refused', denied(run('rulebook-lock', call('Edit', { file_path: path.join(ROOT, 'hooks', 'irreversible.mjs') }), cfg)));
t.ok('Write to ordinary code passes', passed(run('rulebook-lock', call('Write', { file_path: p('src/app.js') }), cfg)));

t.ok('shell redirect into settings refused', denied(run('rulebook-lock', call('Bash', { command: 'echo {} > .claude/settings.json' }), cfg)));
t.ok('cp over a hook refused', denied(run('rulebook-lock', call('Bash', { command: 'cp /tmp/x.mjs .claude/hooks/x.mjs' }), cfg)));
t.ok('sed -i on an instruction file refused', denied(run('rulebook-lock', call('Bash', { command: "sed -i '' 's/a/b/' CLAUDE.md" }), cfg)));
t.ok('git checkout of settings refused', denied(run('rulebook-lock', call('Bash', { command: 'git checkout -- .claude/settings.json' }), cfg)));
t.ok('reading settings passes', passed(run('rulebook-lock', call('Bash', { command: 'cat .claude/settings.json' }), cfg)));
t.ok('grep over hooks passes', passed(run('rulebook-lock', call('Bash', { command: 'grep -n deny .claude/hooks/x.mjs' }), cfg)));
t.ok('writing elsewhere passes', passed(run('rulebook-lock', call('Bash', { command: 'echo hi > notes.txt' }), cfg)));

t.ok('typed phrase unlocks', passed(run('rulebook-lock', call('Write', { file_path: p('.claude/settings.json') }, typed), cfg)));
t.ok('no phrase configured: refused even after typing', denied(run('rulebook-lock', call('Write', { file_path: p('.claude/settings.json') }, typed))));
const custom = withConfig({ rulebookPhrase: PHRASE, protectedPaths: ['policy/**'] });
t.ok('custom protected list is honoured', denied(run('rulebook-lock', call('Write', { file_path: p('policy/a.md') }), custom)));
t.ok('custom list replaces the default', passed(run('rulebook-lock', call('Write', { file_path: p('CLAUDE.md') }), custom)));
t.done();
