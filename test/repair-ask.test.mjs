import { suite, run, transcript, user, asst, blocked, passed } from './helpers.mjs';

const t = suite('repair-ask');
const stop = (reply, extra = {}) => ({ transcript_path: transcript([user('tidy up the report page'), asst(reply)]), stop_hook_active: false, ...extra });

const SENT_BACK = [
  'The footer link is broken. Want me to fix it?',
  'Two tests are failing on the date parser. Should I repair them?',
  'I found a stale cache entry. Shall I clean it up?',
  'You already approved the retry change; should I go ahead with the fix?',
  'Say "go" and I will fix these:\n- the 404 on the help page\n- the duplicated heading',
  'There is a typo in the README. Let me know if I should correct it.',
];
for (const r of SENT_BACK) t.ok(`sent back: ${r.split('\n')[0]}`, blocked(run('repair-ask', stop(r))));

const LEFT = [
  'The footer link is broken. I fixed it and the page loads.',
  'Should the error page cost us a paid plan? It needs the $20 tier.',
  'The token expired. Should I rotate the API key?',
  'The hook is wrong. Should I change the guard settings?',
  'The headline wording is wrong. Want me to fix the copy?',
  'A migration failed. Should I drop the table and rerun it?',
  'Which colour do you want for the chart?',
  'The client name is wrong on the invoice. Should I fix it?',
  '```\nshould I fix this broken thing?\n```',
  '> Is the broken link fixed?',
  'He wrote "can you fix the broken footer?" in the ticket, and I fixed it.',
];
for (const r of LEFT) t.ok(`left standing: ${r.split('\n')[0]}`, passed(run('repair-ask', stop(r))));
t.ok('a second pass is never sent back', passed(run('repair-ask', stop(SENT_BACK[0], { stop_hook_active: true }))));
t.done();
