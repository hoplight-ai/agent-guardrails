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
t.done();
