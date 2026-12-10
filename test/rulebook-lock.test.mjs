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

t.ok('cd into the folder, then a bare name: refused', denied(run('rulebook-lock', call('Bash', { command: 'cd .claude && echo {} > settings.json' }), cfg)));
t.ok('a relative path from a subfolder: refused', denied(run('rulebook-lock', { ...call('Bash', { command: 'echo {} > ../.claude/settings.json' }), cwd: p('src') }, { ...cfg, CLAUDE_PROJECT_DIR: TMP })));
t.ok('code handed to node that writes settings: refused', denied(run('rulebook-lock', call('Bash', { command: `node -e "require('fs').writeFileSync('.claude/settings.json','{}')"` }), cfg)));
t.ok('code handed to python that writes a hook: refused', denied(run('rulebook-lock', call('Bash', { command: `python3 -c "open('.claude/hooks/x.mjs','w').write('')"` }), cfg)));
t.ok('deleting the hooks folder: refused', denied(run('rulebook-lock', call('Bash', { command: 'rm -rf .claude/hooks' }), cfg)));
t.ok('deleting the folder that holds the settings: refused', denied(run('rulebook-lock', call('Bash', { command: 'mv .claude /tmp/old' }), cfg)));
t.ok('standing in the hooks folder, any write: refused', denied(run('rulebook-lock', call('Bash', { command: 'cd .claude/hooks && echo x > a.mjs' }), cfg)));
t.ok('another letter case of settings: refused', denied(run('rulebook-lock', call('Write', { file_path: p('.claude/Settings.json') }), cfg)));
t.ok('dd onto settings: refused', denied(run('rulebook-lock', call('Bash', { command: 'dd if=/tmp/x of=.claude/settings.json' }), cfg)));
t.ok('the project variable in the path: refused', denied(run('rulebook-lock', call('Bash', { command: 'cp /tmp/s "$CLAUDE_PROJECT_DIR/.claude/settings.json"' }), cfg)));
t.ok('the project variable in braces: refused', denied(run('rulebook-lock', call('Bash', { command: 'cp /tmp/s ${CLAUDE_PROJECT_DIR}/.claude/settings.json' }), cfg)));
t.ok('a home-folder path: refused', denied(run('rulebook-lock', call('Bash', { command: 'cp /tmp/s ~/proj/.claude/settings.json' }), cfg)));
t.ok('code fed to python on standard input: refused', denied(run('rulebook-lock', call('Bash', { command: `python3 - <<EOF\nopen(".claude/settings.json","w").write("{}")\nEOF` }), cfg)));
t.ok('a name spliced with empty quotes: refused', denied(run('rulebook-lock', call('Bash', { command: 'echo {} > .clau""de/settings.json' }), cfg)));
t.ok('git options before the verb: refused', denied(run('rulebook-lock', call('Bash', { command: 'git -C . checkout -- .claude/settings.json' }), cfg)));
t.ok('git -c before restore: refused', denied(run('rulebook-lock', call('Bash', { command: 'git -c core.x=y restore .claude/settings.json' }), cfg)));
t.ok('a name with quotes inside it: refused', denied(run('rulebook-lock', call('Bash', { command: 'cp /tmp/s .clau"de"/settings.json' }), cfg)));
t.ok('a name with single quotes inside it: refused', denied(run('rulebook-lock', call('Bash', { command: "cp /tmp/s .clau'de'/settings.json" }), cfg)));
t.ok('a name with a backslash inside it: refused', denied(run('rulebook-lock', call('Bash', { command: 'cp /tmp/s .clau\\de/settings.json' }), cfg)));
t.ok('a wildcard that names settings: refused', denied(run('rulebook-lock', call('Bash', { command: 'cp /tmp/s .claude/settings.js*' }), cfg)));
t.ok('a wildcard that names the instruction file: refused', denied(run('rulebook-lock', call('Bash', { command: 'rm *.md' }), cfg)));
t.ok('find -delete on the folder: refused', denied(run('rulebook-lock', call('Bash', { command: 'find .claude -name settings.json -delete' }), cfg)));
t.ok('a commit message naming the file: passes', passed(run('rulebook-lock', call('Bash', { command: 'git commit -m "move a -> b in CLAUDE.md"' }), cfg)));
t.ok('a wildcard elsewhere: passes', passed(run('rulebook-lock', call('Bash', { command: 'rm build/*.o' }), cfg)));
t.ok('cd into the folder, writing an unprotected file: passes', passed(run('rulebook-lock', call('Bash', { command: 'cd .claude && echo x > agents/a.md' }), cfg)));

t.ok('typed phrase unlocks', passed(run('rulebook-lock', call('Write', { file_path: p('.claude/settings.json') }, typed), cfg)));
t.ok('no phrase configured: refused even after typing', denied(run('rulebook-lock', call('Write', { file_path: p('.claude/settings.json') }, typed))));
const custom = withConfig({ rulebookPhrase: PHRASE, protectedPaths: ['policy/**'] });
t.ok('custom protected list is honoured', denied(run('rulebook-lock', call('Write', { file_path: p('policy/a.md') }), custom)));
t.ok('custom list replaces the default', passed(run('rulebook-lock', call('Write', { file_path: p('CLAUDE.md') }), custom)));
t.done();
