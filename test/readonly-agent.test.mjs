import fs from 'node:fs';
import path from 'node:path';
import { suite, run, transcript, denied, passed, withConfig } from './helpers.mjs';

const t = suite('readonly-agent');
const prompt = (text) => ({ type: 'user', isSidechain: true, message: { role: 'user', content: text } });
const ro = transcript([prompt('READ-ONLY: writes no file\nFind where the totals are computed.')], { helper: true });
const rw = transcript([prompt('Fix the totals and commit.')], { helper: true });
const main = transcript([{ type: 'user', message: { role: 'user', content: 'hello' } }]);
const call = (tool_name, tool_input, tp = ro) => ({ tool_name, tool_input, transcript_path: tp });

t.ok('Write refused', denied(run('readonly-agent', call('Write', { file_path: 'a.js' }))));
t.ok('Edit refused', denied(run('readonly-agent', call('Edit', { file_path: 'a.js' }))));
t.ok('starting another agent refused', denied(run('readonly-agent', call('Agent', { prompt: 'do it' }))));

const READS = ['ls -la src', 'grep -rn total src | head -20', 'git log --oneline -5', 'git diff main', 'cat a.js > /dev/null', 'find . -name "*.js"', 'wc -l a.js && sort b.txt', 'node --version', "sed -n '1,20p' a.js"];
for (const c of READS) t.ok(`reading command passes: ${c}`, passed(run('readonly-agent', call('Bash', { command: c }))));

const WRITES = ['echo x > a.js', 'cat a >> b', 'rm a.js', 'git commit -m x', 'git push', 'sed -i "s/a/b/" a.js', 'find . -delete', 'ls $(touch x)', 'npm install', 'node -e "1"', 'node script.mjs', 'touch new.txt', 'curl -X POST https://example.com'];
for (const c of WRITES) t.ok(`writing command refused: ${c}`, denied(run('readonly-agent', call('Bash', { command: c }))));

t.ok('connector read passes', passed(run('readonly-agent', call('mcp__db__list_tables', {}))));
t.ok('connector get-with-write-word passes', passed(run('readonly-agent', call('mcp__ci__get_deploy_logs', {}))));
t.ok('connector write refused', denied(run('readonly-agent', call('mcp__db__execute_sql', {}))));
t.ok('connector send refused', denied(run('readonly-agent', call('mcp__mail__send_message', {}))));
t.ok('browser navigate refused', denied(run('readonly-agent', call('mcp__browser__navigate', {}))));

t.ok('an undeclared helper writes freely', passed(run('readonly-agent', call('Write', { file_path: 'a.js' }, rw))));
t.ok('the main session is never judged', passed(run('readonly-agent', call('Write', { file_path: 'a.js' }, main))));
t.ok('a declared agent type is held without the marker', denied(run('readonly-agent', { tool_name: 'Edit', tool_input: {}, agent_type: 'reader', agent_id: 'x', transcript_path: rw }, withConfig({ readOnlyAgents: ['reader'] }))));
t.ok('a helper whose prompt cannot be read is refused', denied(run('readonly-agent', { tool_name: 'Bash', tool_input: { command: 'rm x' }, transcript_path: '/nonexistent/subagents/x.jsonl' })));

// Writes the first version let through.
const MORE_WRITES = [
  `awk 'BEGIN{system("touch x")}'`,
  `awk '{print > "out.txt"}' a.txt`,
  `awk '{print | "sh"}' a.txt`,
  'sort -o out.txt in.txt',
  'sort --output=out.txt in.txt',
  'uniq in.txt out.txt',
  "sed -Ei 's/a/b/' a.js",
  "sed -n 'w out.txt' a.js",
  "sed 's/a/b/w out.txt' a.js",
  'git branch -D main',
  'git branch new-branch',
  'git tag -d v1',
  'git tag v2',
  'git remote set-url origin https://example.com/x.git',
  'git remote add up https://example.com/x.git',
  'git log --output=out.txt',
  'find . -fls out.txt',
];
for (const c of MORE_WRITES) t.ok(`writing command refused: ${c}`, denied(run('readonly-agent', call('Bash', { command: c }))));
const MORE_READS = [`awk '$3 > 5 {print $1}' a.txt`, 'git branch -a', 'git branch --show-current', 'git tag -l', 'git tag', 'git remote -v', 'git remote show origin', 'sort -n a.txt', 'uniq -c a.txt'];
for (const c of MORE_READS) t.ok(`reading command passes: ${c}`, passed(run('readonly-agent', call('Bash', { command: c }))));

t.ok('a connector name with no known verb is refused', denied(run('readonly-agent', call('mcp__screen__key', {}))));
t.ok('a connector screenshot passes', passed(run('readonly-agent', call('mcp__screen__screenshot', {}))));

// A helper's call that carries the parent session's transcript: the helper's own file beside it is read.
{
  const parent = transcript([{ type: 'user', message: { role: 'user', content: 'please look into the totals' } }]);
  const dir = path.join(parent.slice(0, -'.jsonl'.length), 'subagents');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'agent-h1.jsonl'), JSON.stringify(prompt('READ-ONLY: writes no file\nFind the totals.')) + '\n');
  t.ok('parent transcript given, helper\'s own prompt read: write refused', denied(run('readonly-agent', { tool_name: 'Write', tool_input: { file_path: 'a.js' }, transcript_path: parent, agent_id: 'h1' })));
  t.ok('parent transcript given, helper\'s own file missing: refused', denied(run('readonly-agent', { tool_name: 'Write', tool_input: { file_path: 'a.js' }, transcript_path: parent, agent_id: 'h2' })));
  t.ok('agent_transcript_path is read first', passed(run('readonly-agent', { tool_name: 'Write', tool_input: { file_path: 'a.js' }, transcript_path: parent, agent_id: 'h3', agent_transcript_path: rw })));
}

// ── Commands and connector names found in review ────────────────────────────────────────────────
const verdicts = (what, refused, commands) => {
  for (const c of commands) {
    const r = run('readonly-agent', call('Bash', { command: c }));
    t.ok(`${what}: ${c.slice(0, 90)}`, refused ? denied(r) : passed(r));
  }
};
verdicts('a substitution inside double quotes is refused', true, ['echo "$(touch x)"', 'echo "done: `touch x`"', `echo "it's $(touch x) isn't"`, 'echo $((1+$(touch x)))', 'cat <<EOF\n$(touch x)\nEOF']);
verdicts('a redirect to a file is refused', true, ['ls 1> out.txt', 'grep -rn foo src 2> err.txt', 'cat file1>out.txt', 'cat a <> new.txt', 'ls > /dev/nullx', 'ls >& out.txt', 'ls 2>&1& rm x']);
verdicts('a redirect that writes no file passes', false, ['ls 2>&1', 'grep -rn foo src 2>&1 | head -20', 'cat a >/dev/null 2>&1', 'echo x >&2', 'cat a &>/dev/null', 'cat a >> /dev/null', 'git branch -a 2>/dev/null', 'node --version 2>/dev/null', 'uniq < a.txt', "cat <<'EOF'\nit's text\nEOF"]);
verdicts('a sed script that writes or runs is refused', true, ["sed 's#a#b#w out.txt' a.js", "sed 's/a/b/gw out.txt' a.js", "sed 's/^/touch /e' a.txt", "sed -n '/x/s,a,b,w out.txt' a.js", "sed -ne 'p' -e 'w out.txt' a.js", 'sed --in-pl s/a/b/ a.js', "sed '-i' 's/a/b/' a.js", "sed -I .bak 's/a/b/' a.js"]);
verdicts('a sed script that prints passes', false, ["sed -n '1,20p' docs/api/v2/web.md", "sed -n '1,5p' 'web/app.js'", "sed 's/ e / /' a.txt", "sed -n '/foo e bar/p' a.js", 'sed -n "${from},${to}p" a.js', 'sed -n "$from,$to p" a.js', "sed ':a;N;$!ba;s/\\n/ /g' a.txt", "sed -E 's/[^[:space:]/]+/w/g; /^$/d' a.txt", "sed -e 's|/w e|x|' -e '$d' a.txt", "sed 's/a/b/;s/we/ew/2' a.txt"]);
verdicts('awk that writes or runs is refused', true, [`awk '{print $1 "; " $2 > "out.txt"}' a.txt`, `awk '{print "{" $1 "}" > "out.json"}' a.txt`, `awk "BEGIN{system(\\"touch x\\")}" 'a.txt'`, `awk -F'|' "{print > \\"out.txt\\"}" a.txt`, "awk -i inplace '{print $1}' a.txt", `awk '/"/ {print > "out.txt"}' a.txt`, `awk -F'"' '{print $2 > "o"}' a.txt`]);
verdicts('awk that prints passes', false, ["grep print a.js | awk '{print $1}'", "awk '{print $1}' a.txt | grep print | head", `awk '{print $1 " | " $2}' a.txt`, `awk '{print $1 " -> " $2}' a.txt`, `awk -F'"' '{print $2}' a.txt`]);
verdicts('a program that only shares a reading name is refused', true, ['./scripts/test', 'bin/test --all', './test']);
verdicts('a reading program in a system folder passes', false, ['/usr/bin/grep x a', '/bin/ls']);
verdicts('a quoted writing flag is refused', true, ['find . -name "*.tmp" "-delete"', "find . -type f '-exec' rm {} +", 'sort "-o" out.txt a.txt', 'git diff "--output=out.txt"']);
verdicts('an option that runs a program is refused', true, ['rg --pre ./run.sh foo src', 'rg --pre=./run.sh foo', "git grep -O'touch x' foo", 'git grep -nO./run.sh foo', 'git grep --open-files-in-pager=./run.sh foo']);
verdicts('a command set in a variable before git is refused', true, ["GIT_EXTERNAL_DIFF='touch x' git diff"]);
verdicts('a sed script that breaks off is refused', true, ["sed 's/a' a.txt", "sed '/a\\' a.txt"]);
verdicts('options that only look like those pass', false, ['rg --pretty foo', "rg --pre-glob '*.gz' foo", 'git grep -eOpen', 'GIT_PAGER=cat git log -3', 'date -d yesterday +%F', 'date -Iseconds', 'tree --noreport']);
verdicts('setting the clock or a shortened output option is refused', true, ["date -s '2020-01-01'", 'date --set=2020-01-01', 'sort --out=out.txt a.txt', 'tree -ao out.html']);
verdicts('git\'s own option values are not its verb', true, ['git -C log commit -m x', 'git -C show push', 'git --git-dir log push', 'git -c alias.log=!./run.sh log', 'git -c core.fsmonitor=./run.sh status', 'git --config-env=core.pager=X log']);
verdicts('git -C before a reading verb passes', false, ['git -C src log --oneline', 'git -C /repo status', 'git --no-pager log -3']);
verdicts('quotes and comments do not hide a later command', true, ["grep don\\'t a.txt > out.txt; echo 'done'", "ls # what's here\nls > out.txt # that's it", "echo '\n# a' ; rm x", "cat <<'EOF'\nit's\nEOF\nrm x\necho 'a'", 'cd src && rm x', 'find . -name x \\; rm y', 'sudo ls', 'ls | xargs cat', 'cat <(rm x)', 'if true; then rm x; fi']);
verdicts('cd, comments, line joins and escapes pass', false, ['cd src && ls', '# list the files\nls', 'grep -rn foo \\\n  src', 'grep foo\\|bar a.js', 'find . \\( -name a -o -name b \\)', "grep -n '$(' a.sh", 'grep -E "a|b;c > d" a.txt']);

for (const n of ['x__get_or_create_drive', 'x__getOrCreateUser', 'x__search_and_replace', 'x__resolve_comment', 'x__agents_resolve_conversation', 'x__documents_comments_resolve', 'x__change_thread_resolve_status', 'x__rerequest_check', 'x__enable_query_logs']) t.ok(`connector name that writes is refused: ${n}`, denied(run('readonly-agent', call(`mcp__${n}`, {}))));
for (const n of ['x__custom_app_change_get', 'x__get_agent_run', 'x__get_post', 'x__resolve-library-id', 'x__resolve_project_session']) t.ok(`connector name that reads passes: ${n}`, passed(run('readonly-agent', call(`mcp__${n}`, {}))));

const write = { file_path: 'a.js' };
for (const [what, recs] of [['is empty', []], ['holds no prompt yet', [{ type: 'system' }, { type: 'assistant', isSidechain: true, message: { role: 'assistant', content: [] } }]], ['opens with a harness note', [{ ...prompt('context'), isMeta: true }, prompt('READ-ONLY: look only')]]]) {
  t.ok(`a helper whose transcript ${what} is refused`, denied(run('readonly-agent', call('Write', write, transcript(recs, { helper: true })))));
}
t.ok('a helper whose prompt came wrapped as an agent message writes freely', passed(run('readonly-agent', call('Write', write, transcript([prompt('<teammate-message from="lead">Fix it</teammate-message>')], { helper: true })))));
for (const readOnlyMarker of [null, ['READ-ONLY:', 'RO:'], 7]) t.ok(`a marker of the wrong type falls back to the default: ${JSON.stringify(readOnlyMarker)}`, denied(run('readonly-agent', call('Write', write), withConfig({ readOnlyMarker }))));
t.ok('a blank marker does not hold every helper', passed(run('readonly-agent', call('Write', write, rw), withConfig({ readOnlyMarker: ' ' }))));
t.ok('one agent type written as a plain string counts', denied(run('readonly-agent', { ...call('Edit', {}, rw), agent_type: 'reader', agent_id: 'x' }, withConfig({ readOnlyAgents: 'reader' }))));
t.ok('a cwd that is not text does not switch the guard off', denied(run('readonly-agent', { ...call('Write', write), cwd: 5 }, { CLAUDE_PROJECT_DIR: undefined, GUARDRAILS_CONFIG: undefined })));

for (const [what, command] of [['escaped quotes', `echo "${'\\"'.repeat(50000)}`], ['awk quotes', `awk '${'print "\\"'.repeat(11000)}' a`], ['awk patterns', `awk '${'(/[a'.repeat(25000)}' a`], ['sed brackets', `sed 's/${'['.repeat(100000)}/b/' a`]]) {
  const began = Date.now();
  run('readonly-agent', call('Bash', { command }));
  t.ok(`100 KB of ${what} is judged in time`, Date.now() - began < 2000);
}

// git takes the word after --attr-source and --shallow-file as that option's value, so the verb is the word after it.
verdicts('a git option that takes the next word does not hide the verb', true, ['git --attr-source log branch -D main', 'git --shallow-file log push origin main', 'git --attr-source log tag v9', 'git --attr-source status config user.email x@example.com']);
verdicts('the same options before a reading verb pass', false, ['git --attr-source HEAD log -3', 'git --attr-source=HEAD log -3', 'git --shallow-file x status']);

// A writing flag the shell builds from braces, a default, the last command's words or an escape is still a writing flag.
verdicts('a flag built by brace expansion is refused', true, ['find . -name "*.bak" -{delete,print}', 'sort {-o,out.txt} in.txt', "sed -{i,E} 's/a/b/' a.js", 'uniq in.txt{,.out}', 'git log {--output=out.txt,-1}']);
verdicts('a flag built from a default or a cut of a variable is refused', true, ['find . -name "*.bak" ${X:--delete}', 'sort ${X:--o} out.txt in.txt', "sed ${X:--i} 's/a/b/' a.js", 'find . -name "*.bak" "${X:--delete}"', 'find . -name "*.bak" ${HOME:+-delete}', 'true ${X:=-delete}; find . -name "*.bak" $X', 'true <<< ${X:=-delete}; find . -name "*.bak" $X', 'true <<EOF\n${X:=-delete}\nEOF\nfind . -name "*.bak" $X']);
verdicts('a flag carried over from the command line itself is refused', true, ['true -delete; find . -name "*.bak" $_', 'echo -o >/dev/null; sort "$_" out.txt in.txt', 'true -delete; find . -name "*.bak" ${_}', 'printf -v X -- -delete; find . -name "*.bak" $X', "sed -n s/a/b/p x\\ -i a.js $BASH_COMMAND"]);
verdicts('a flag written as an escape is refused', true, ["find . -name '*.bak' $'\\x2ddelete'", "find . -name '*.bak' $'\\055delete'", "find . -name '*.bak' $'\\u002ddelete'", "sort $'\\x2do' out.txt in.txt"]);
verdicts('braces, variables and escapes that build no flag pass', false, ['grep -r "{a,b}" .', "awk '{print $1}' a.txt", 'find . -name "*.{js,ts}"', 'echo ${HOME}', 'ls src/{a,b}', "jq '{a: .b}' a.json", 'cat {a,b}.txt', 'wc -l src/{a,b}.js', 'grep -rn foo src/{lib,test}', 'git diff HEAD@{1}', 'git show stash@{0}', "grep -n '$_' a.pl", "grep -n '${X:-y}' a.sh", "rg 'a{2,3}' src", "printf '%s\\n' a b", "printf '%s' -v", "echo $'a\\tb'", 'find "$PWD" -name "*.md"', 'du -sh ${HOME}']);
t.done();
