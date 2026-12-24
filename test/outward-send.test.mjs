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

// ── The tool's own name decides ─────────────────────────────────────────────────────────────────
const MORE_HELD = {
  'whatever the server is called': ['mcp__read_mail__send_email', 'mcp__search_console__publish', 'mcp__inbox_search__reply', 'mcp__plugin__x__send_message'],
  'written with hyphens or capitals': ['mcp__ms365__send-mail', 'mcp__google-calendar__create-event', 'mcp__mail__sendEmail', 'mcp__mail__SENDEmail', 'mcp__slack__postMessage', 'mcp__drive__shareFile'],
  'when a draft or list is what it sends': ['mcp__gmail__send_draft', 'mcp__gmail__GMAIL_SEND_DRAFT', 'mcp__gmail__drafts_send', 'mcp__agents__publish_draft', 'mcp__mail__draft_and_send', 'mcp__mail__read_and_reply', 'mcp__mail__send_message_to_list', 'mcp__mail__send_read_receipt'],
  'for calendar events': ['mcp__calendar__create_calendar_event', 'mcp__calendar__create_events'],
  'when a reading word follows the verb': ['mcp__mail__send_export', 'mcp__pdf__share_download', 'mcp__pdf__share_view', 'mcp__sms__send_test_preview', 'mcp__docs__documents_send_preview', 'mcp__slack__view_publish'],
  'when the name has an extra __': ['mcp__mail__send__email'],
};
for (const [why, tools] of Object.entries(MORE_HELD)) for (const tool of tools) t.ok(`holds ${tool} ${why}`, asked(run('outward-send', call(tool))));

const MORE_PASS = [
  'mcp__send__get_thread', 'mcp__my__post__list_items', 'mcp__x__getPost', 'mcp__blog__post-list', 'mcp__mail__createDraftReply',
  'mcp__slack__slack_send_message_draft', 'mcp__docs__documents_share_links_get', 'mcp__x__create_analytics_event',
  'mcp__social__fetch_post', 'mcp__social__view_post', 'mcp__social__query_post_metrics', 'mcp__chat__check_invite_status', 'mcp__blog__preview_post',
];
for (const tool of MORE_PASS) t.ok(`passes ${tool}`, passed(run('outward-send', call(tool))));

// ── A config mistake leaves the guard on ────────────────────────────────────────────────────────
for (const bad of [{ sendTools: ['*newsletter'] }, { sendTools: ['mcp__auto__run_('] }, { sendTools: [null, 5] }, { sendToolsAllow: true }, { sendToolsAllow: { a: 1 } }, { sendToolsAllow: 'mcp__mail__send_message_internal' }]) {
  t.ok(`config ${JSON.stringify(bad)} leaves the guard on`, asked(run('outward-send', call('mcp__mail__send_message'), withConfig(bad))));
}
const oneBad = withConfig({ sendTools: ['*newsletter', '__run_campaign$'] });
t.ok('a bad pattern does not disable the good one beside it', asked(run('outward-send', call('mcp__auto__run_campaign'), oneBad)));
t.ok('one string works as a list of one', asked(run('outward-send', call('mcp__auto__run_campaign'), withConfig({ sendTools: '__run_campaign$' }))));

// ── The prompt says who it goes to ──────────────────────────────────────────────────────────────
const lines = (input) => reasonOf(run('outward-send', call('mcp__mail__send_message', input))).split('\n').slice(1);
const PROMPT = [
  ['a recipient written as an object', { to: [{ email: 'a@example.com', name: 'A' }, { emailAddress: { address: 'b@example.com' } }] }, ['To: a@example.com, b@example.com']],
  ['calendar guests', { attendees: [{ email: 'a@example.com' }], summary: 'Review' }, ['To: a@example.com', 'Subject: Review']],
  ['copies and hidden copies', { to: 'a@example.com', cc: 'c@example.com', bcc: ['d@example.com'] }, ['To: a@example.com', 'Cc: c@example.com', 'Bcc: d@example.com']],
  ['a share by emailAddress', { emailAddress: 'a@example.com', role: 'writer' }, ['To: a@example.com']],
  ['a channel id', { channel_id: 'C123', text: 'hi' }, ['To: C123', 'Opens: hi']],
  ['a numeric chat id', { chat_id: 12345, text: 'hi' }, ['To: 12345', 'Opens: hi']],
  ['a body written as an object', { to: 'a@example.com', body: { contentType: 'text', content: 'hello there' } }, ['To: a@example.com', 'Opens: hello there']],
  ['no forged second line', { to: 'a@example.com\nSubject: forged' }, ['To: a@example.com Subject: forged']],
];
for (const [what, input, want] of PROMPT) { const got = lines(input); t.ok(`prompt shows ${what}`, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got)); }
const many = Array.from({ length: 30 }, (_, i) => `person${i}@example.com`);
t.ok('prompt counts a list too long to show', /^To: person0@example\.com, .* \.\.\. \(30 in all\)$/.test(lines({ to: many })[0]));

// Arguments nested thousands deep must not break the summary: the send is held whatever the prompt can show.
{
  let deep = 'x';
  for (let i = 0; i < 2500; i += 1) deep = [deep];
  for (const key of ['bcc', 'to', 'body']) {
    const held = run('outward-send', call('mcp__mail__send_message', { to: 'a@example.com', subject: 'hi', body: 'hello', [key]: deep }));
    t.ok(`a send with ${key} nested 2,500 deep is still held`, asked(held));
  }
  let wide = { email: 'x@example.com' };
  for (let i = 0; i < 2500; i += 1) wide = { name: wide };
  t.ok('a send with a recipient object nested 2,500 deep is still held', asked(run('outward-send', call('mcp__mail__send_message', { to: wide, subject: 'hi' }))));
}
t.done();
