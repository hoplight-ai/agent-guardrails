import { suite, run, denied, passed, withConfig } from './helpers.mjs';

const t = suite('wake-background');
const bg = (command, extra = {}) => ({ tool_name: 'Bash', tool_input: { command, run_in_background: true }, transcript_path: '/s/t.jsonl', ...extra });
const fg = (command) => ({ tool_name: 'Bash', tool_input: { command }, transcript_path: '/s/t.jsonl' });

const WAITS = ['sleep 60 && curl -s https://example.com/health', 'while ! test -f done.txt; do sleep 5; done', 'until gh run view 1 --json status; do sleep 10; done', 'watch -n 5 ls', 'tail -f build.log', 'gh run watch 123', 'gh pr checks 4 --watch', 'npx wait-on http://localhost:3000'];
for (const c of WAITS) t.ok(`background wait refused: ${c}`, denied(run('wake-background', bg(c))));
for (const c of WAITS.slice(0, 3)) t.ok(`foreground wait passes: ${c}`, passed(run('wake-background', fg(c))));

t.ok('a background build passes', passed(run('wake-background', bg('npm run build'))));
t.ok('a background dev server passes', passed(run('wake-background', bg('npm run dev'))));
t.ok('a helper waiting in the background passes', passed(run('wake-background', bg('sleep 30', { agent_id: 'a1' }))));
t.ok('a helper by transcript path passes', passed(run('wake-background', bg('sleep 30', { transcript_path: '/s/subagents/a.jsonl' }))));
t.ok('a configured command passes', passed(run('wake-background', bg('npm run ship -- --watch'), withConfig({ backgroundAllow: ['^npm run ship\\b'] }))));
t.ok('the word sleep in a message is not a sleep', passed(run('wake-background', bg('git commit -m "sleepless"'))));
t.done();
