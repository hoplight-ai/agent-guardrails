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
t.done();
