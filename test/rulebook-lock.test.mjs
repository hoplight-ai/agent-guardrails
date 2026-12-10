import fs from 'node:fs';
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
t.ok('find -delete on the folder: refused', denied(run('rulebook-lock', call('Bash', { command: 'find .claude -name settings.json -delete' }), cfg)));
t.ok('a commit message naming the file: passes', passed(run('rulebook-lock', call('Bash', { command: 'git commit -m "move a -> b in CLAUDE.md"' }), cfg)));
t.ok('a command run inside a double-quoted message: refused', denied(run('rulebook-lock', call('Bash', { command: 'git commit --allow-empty -m "$(cp /tmp/s .claude/settings.json)"' }), cfg)));
t.ok('a command run inside a pull-request body: refused', denied(run('rulebook-lock', call('Bash', { command: 'gh pr create --title t --body "$(rm CLAUDE.md)"' }), cfg)));
t.ok('checkout -m is not a message: refused', denied(run('rulebook-lock', call('Bash', { command: 'git checkout -m ".claude/settings.json"' }), cfg)));
t.ok('a long git option with a separate value: refused', denied(run('rulebook-lock', call('Bash', { command: 'git --work-tree . checkout .claude/settings.json' }), cfg)));
t.ok('a quoted -c value with a space: refused', denied(run('rulebook-lock', call('Bash', { command: 'git -c core.x="a b" checkout .claude/settings.json' }), cfg)));

// Wildcards are matched against what is on disk.
fs.mkdirSync(p('.claude'), { recursive: true });
fs.writeFileSync(p('.claude/settings.json'), '{}');
fs.writeFileSync(p('CLAUDE.md'), '# rules');
for (const d of ['dist', 'build', 'bin', 'assets', 'docs']) { fs.mkdirSync(p(d), { recursive: true }); fs.writeFileSync(p(`${d}/a.md`), 'x'); }
fs.writeFileSync(p('docs/CLAUDE.md'), '# nested rules');
t.ok('a wildcard that reaches the instruction file on disk: refused', denied(run('rulebook-lock', call('Bash', { command: 'rm *.md' }), cfg)));
t.ok('a wildcard over a folder holding a nested instruction file: refused', denied(run('rulebook-lock', call('Bash', { command: 'cp docs/*.md site/' }), cfg)));
for (const c of ['rm build/*.o', 'rm -rf dist/* && npm run build', 'rm -rf build/*', 'chmod +x bin/*', 'cp assets/* public/']) {
  t.ok(`ordinary wildcard work passes: ${c}`, passed(run('rulebook-lock', call('Bash', { command: c }), cfg)));
}
t.ok('cd into the folder, writing an unprotected file: passes', passed(run('rulebook-lock', call('Bash', { command: 'cd .claude && echo x > agents/a.md' }), cfg)));

t.ok('typed phrase unlocks', passed(run('rulebook-lock', call('Write', { file_path: p('.claude/settings.json') }, typed), cfg)));
t.ok('no phrase configured: refused even after typing', denied(run('rulebook-lock', call('Write', { file_path: p('.claude/settings.json') }, typed))));
const custom = withConfig({ rulebookPhrase: PHRASE, protectedPaths: ['policy/**'] });
t.ok('custom protected list is honoured', denied(run('rulebook-lock', call('Write', { file_path: p('policy/a.md') }), custom)));
t.ok('custom list replaces the default', passed(run('rulebook-lock', call('Write', { file_path: p('CLAUDE.md') }), custom)));
t.done();
