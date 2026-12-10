import { suite, run, transcript, user, denied, passed, withConfig } from './helpers.mjs';

const t = suite('outside-folder');
const HOME = '/Users/sample';
const PROJECT = '/Users/sample/Documents/work/app';
const env = { GUARDRAILS_HOME: HOME, CLAUDE_PROJECT_DIR: PROJECT };
const none = transcript([user('find the invoice')]);
const call = (tool_name, tool_input, tp = none) => ({ tool_name, tool_input, transcript_path: tp, cwd: PROJECT });

const DENY = [
  ['Bash', { command: 'find ~/Downloads -name "*.pdf"' }],
  ['Bash', { command: 'ls $HOME/Desktop' }],
  ['Bash', { command: 'ls ${HOME}/Pictures' }],
  ['Bash', { command: 'grep -r invoice /Users/sample/Documents' }],
  ['Bash', { command: 'ls ~/downloads' }],
  ['Bash', { command: 'find ~ -name "*.pdf"' }],
  ['Bash', { command: 'ls ../../../Desktop' }],
  ['Bash', { command: 'cat "/Users/sample/Library/Mail/x"' }],
  ['Read', { file_path: '/Users/sample/Desktop/notes.txt' }],
  ['Grep', { pattern: 'x', path: '/Users/sample' }],
  ['Glob', { pattern: '*.pdf', path: '/Users/sample/Movies' }],
  ['Write', { file_path: '/Users/sample/Music/x.txt' }],
];
for (const [tool, input] of DENY) t.ok(`refuses ${tool} ${JSON.stringify(input)}`, denied(run('outside-folder', call(tool, input), env)));

const ALLOW = [
  ['Bash', { command: 'ls src' }],
  ['Bash', { command: 'git commit -m "moved Downloads handling"' }],
  ['Bash', { command: 'cat /Users/sample/Documents/work/app/README.md' }],
  ['Bash', { command: 'ls ~/.npm' }],
  ['Bash', { command: 'curl https://example.com/Downloads/file' }],
  ['Read', { file_path: '/Users/sample/Documents/work/app/src/a.js' }],
  ['Read', { file_path: '/tmp/x.log' }],
];
for (const [tool, input] of ALLOW) t.ok(`allows ${tool} ${JSON.stringify(input)}`, passed(run('outside-folder', call(tool, input), env)));

const attached = transcript([user('read this please /Users/sample/Downloads/brief.docx')]);
t.ok('a file the person attached is allowed', passed(run('outside-folder', call('Read', { file_path: '/Users/sample/Downloads/brief.docx' }, attached), env)));
t.ok('its folder stays shut', denied(run('outside-folder', call('Bash', { command: 'ls /Users/sample/Downloads' }, attached), env)));

const allowCfg = withConfig({ outsideAllow: ['/Users/sample/Library/Logs/mytool'] });
t.ok('a configured prefix is allowed', passed(run('outside-folder', call('Read', { file_path: '/Users/sample/Library/Logs/mytool/run.log' }), { ...env, ...allowCfg })));
t.ok('its neighbour is not', denied(run('outside-folder', call('Read', { file_path: '/Users/sample/Library/Logs/other/run.log' }), { ...env, ...allowCfg })));
t.done();
