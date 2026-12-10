import { suite, run, transcript, user, asst, use, result, blocked, passed } from './helpers.mjs';

const t = suite('reply-proof');
const stop = (recs, extra = {}) => ({ transcript_path: transcript(recs), session_id: 'rp', stop_hook_active: false, ...extra });

const editThenClaim = [user('fix the total'), use('Edit', { file_path: 'a.js' }, 'e1'), result('ok', 'e1'), asst('Fixed. The total is now correct.')];
t.ok('edit then "fixed" with nothing run: sent back', blocked(run('reply-proof', stop(editThenClaim))));
t.ok('a second pass is never sent back', passed(run('reply-proof', stop(editThenClaim, { stop_hook_active: true }))));

t.ok('edit, test, then "fixed": passes', passed(run('reply-proof', stop([user('fix the total'), use('Edit', {}, 'e1'), result('ok', 'e1'), use('Bash', { command: 'npm test' }, 'b1'), result('12 passed', 'b1'), asst('Fixed. The total is now correct and the tests pass.')]))));
t.ok('test before the edit does not count', blocked(run('reply-proof', stop([user('fix the total'), use('Bash', { command: 'npm test' }, 'b1'), result('ok', 'b1'), use('Edit', {}, 'e1'), result('ok', 'e1'), asst('It is fixed now.')]))));
t.ok('push then "live" with no fetch: sent back', blocked(run('reply-proof', stop([user('push the page'), use('Bash', { command: 'git push origin main' }, 'b1'), result('ok', 'b1'), asst('The page is now live.')]))));
t.ok('push then fetch then "live": passes', passed(run('reply-proof', stop([user('push the page'), use('Bash', { command: 'git push origin main' }, 'b1'), result('ok', 'b1'), use('WebFetch', { url: 'https://example.com' }, 'w1'), result('200', 'w1'), asst('The page is now live.')]))));
t.ok('a commit is not proof', blocked(run('reply-proof', stop([user('fix it'), use('Edit', {}, 'e1'), result('ok', 'e1'), use('Bash', { command: 'git commit -m "fix"' }, 'b1'), result('ok', 'b1'), asst('Done, it is fixed.')]))));
t.ok('an honest "not yet proven" passes', passed(run('reply-proof', stop([user('fix it'), use('Edit', {}, 'e1'), result('ok', 'e1'), asst('The change is made. It is not fixed until the test runs, which I have not done.')]))));
t.ok('a claim in quotes is not a claim', passed(run('reply-proof', stop([user('fix it'), use('Edit', {}, 'e1'), result('ok', 'e1'), asst('I changed the label to "Fixed" as asked.')]))));
t.ok('a claim with no change passes', passed(run('reply-proof', stop([user('is it live?'), use('Bash', { command: 'curl -sI https://example.com' }, 'b1'), result('200', 'b1'), asst('It is live.')]))));

t.ok('"You\'re right" with nothing looked up: sent back', blocked(run('reply-proof', stop([user('the total is wrong'), asst('You\'re right, the total is wrong. I will fix it.')]))));
t.ok('"Good catch" with nothing looked up: sent back', blocked(run('reply-proof', stop([user('the date is off'), asst('Good catch. It is off by one.')]))));
t.ok('"You\'re right" after reading the code: passes', passed(run('reply-proof', stop([user('the total is wrong'), use('Read', { file_path: 'a.js' }, 'r1'), result('code', 'r1'), asst('You\'re right: line 12 adds tax twice.')]))));
t.ok('a plain answer passes', passed(run('reply-proof', stop([user('what does this do?'), asst('It adds the rows and applies tax once.')]))));
t.ok('an unreadable transcript passes', passed(run('reply-proof', { transcript_path: '/nonexistent.jsonl', stop_hook_active: false })));
t.done();
