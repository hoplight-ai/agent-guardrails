import { suite, run, asked, passed, reasonOf, withConfig } from './helpers.mjs';

const t = suite('outward-send');
const call = (tool_name, tool_input = {}) => ({ tool_name, tool_input });

const HELD = [
  'mcp__mail__send_message', 'mcp__mail__reply', 'mcp__mail__forward', 'mcp__mail__send_email',
  'mcp__social__create_post', 'mcp__social__publish', 'mcp__calendar__create_event', 'mcp__chat__post_message',
  'mcp__drive__share_file',
];
for (const tool of HELD) t.ok(`holds ${tool}`, asked(run('outward-send', call(tool, { to: 'someone@example.com' }))));

const PASS = ['mcp__mail__create_draft', 'mcp__mail__search_threads', 'mcp__mail__list_drafts', 'mcp__calendar__list_events', 'Bash', 'Write', 'mcp__mail__get_thread'];
for (const tool of PASS) t.ok(`passes ${tool}`, passed(run('outward-send', call(tool))));

const r = run('outward-send', call('mcp__mail__send_message', { to: ['a@example.com', 'b@example.com'], subject: 'Quarterly numbers', body: 'Hello both, the figures are attached.' }));
t.ok('prompt names the recipients', /a@example\.com, b@example\.com/.test(reasonOf(r)));
t.ok('prompt names the subject', /Quarterly numbers/.test(reasonOf(r)));
t.ok('prompt shows the opening', /Hello both/.test(reasonOf(r)));

const cfg = withConfig({ sendTools: ['__run_newsletter_scenario$'], sendToolsAllow: ['mcp__agents__send_message'] });
t.ok('configured extra tool is held', asked(run('outward-send', call('mcp__auto__run_newsletter_scenario'), cfg)));
t.ok('configured internal tool passes', passed(run('outward-send', call('mcp__agents__send_message'), cfg)));
t.ok('off switch works', passed(run('outward-send', call('mcp__mail__send_message'), { GUARDRAILS_OUTWARD_SEND: '0' })));
t.done();
