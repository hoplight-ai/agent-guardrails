import { suite, run, transcript, user, asst, blocked, passed, reasonOf } from './helpers.mjs';

const t = suite('repair-ask');
const stop = (reply, extra = {}) => ({ transcript_path: transcript([user('tidy up the report page'), asst(reply)]), stop_hook_active: false, ...extra });

const SENT_BACK = [
  'The footer link is broken. Want me to fix it?',
  'Two tests are failing on the date parser. Should I repair them?',
  'I found a stale cache entry. Shall I clean it up?',
  'You already approved the retry change; should I go ahead with the fix?',
  'Say "go" and I will fix these:\n- the 404 on the help page\n- the duplicated heading',
  'There is a typo in the README. Let me know if I should correct it.',
  'Would you like me to fix the broken footer link.',
  'Let me know whether I should fix the stale cache.',
  "Let me know if you'd like me to fix the failing test.",
  'You’ve approved the retry change. Should I go ahead?',
  'What do you think, should I fix the broken link?',
  'Is it ok to fix the broken link?',
  'The output is truncated. Want me to fix it?',
  'The users page returns a 404. Want me to fix it?',
  'The config loader crashes on empty files. Should I fix it?',
  'The settings are fine.\nA lot of other work happened.\nThe tests pass.\nThe parser is broken. Want me to fix it?',
  'Is the plan to correct it ok?',
  'The server fails to start. Want me to look?',
  'Should I replace the broken image?',
  'The error message is wrong. Want me to fix it?',
  'The import script crashes on long names. Want me to patch it?',
  'I fixed the header. The footer is still broken. Want me to fix it too?',
  'Two tests failed on a timeout. Should I re-run them?',
  'The build failed. Want me to retry it?',
  'The settings are fine.\nA lot of other work happened.\nThe tests pass.\nShould I fix the broken link?',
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

// What the header leaves to the person, in every form a reply names it.
const THEIRS = {
  'an act that cannot be undone': [
    ...['deleting', 'dropping', 'wiping', 'purging', 'truncating', 'revoking', 'erasing', 'destroying', 'removing', 'overwriting', 'resetting', 'discarding'].map((w) => `Should I fix the errors by ${w} the old files?`),
    'Want me to fix the broken branch by force-pushing over it?', 'Should I roll back the release to fix the crash?', 'Should I fix the broken repo with rm -rf?',
    'Should I fix the failing test by rewriting git history?', 'Should I fix the broken build by merging straight to main?', 'Should I fix the wrong balances directly in production?',
    'Should I fix the failing login by disabling the check?', 'Should I fix the broken checkout by turning fraud checks off?', 'Should I clean up the stale rows?', 'There are 40 stale branches. Shall I clean them up?', 'Should I fix the wrong totals from the last backup?',
    'Should I restore the database to fix the errors?', 'Should I fix the broken build by amending the last commit?', 'Should I fix the broken DNS records?', 'Should I run the script on the database to fix the wrong totals?', 'Should I update all 400 records to fix the wrong dates?',
    'Should I fix it with DROP_TABLE on the broken one?', 'The crash is understood. Should I fix it on the live site?'],
  'money': ['Should I fix the failing credit card charge?', 'Want me to fix the refunded orders that failed?', 'The payments are failing. Want me to fix them?', 'Should I fix the timeouts by upgrading to the next tier?', 'The fix needs €20. Should I fix the broken page that way?'],
  'a sign-in or key': ['The logins are failing. Want me to fix them?', 'The sign-ins are broken. Should I fix them?', 'The 2FA setup is broken. Should I fix it?', 'The API_KEY is wrong. Should I fix it?', 'The accessToken is stale. Should I fix it?', 'The authentication is broken. Should I fix it?'],
  'rules and permissions': ['The guardrails file is wrong. Want me to fix it?', 'One setting is wrong. Should I fix it?', 'Should I fix the error by granting admin access?'],
  'public wording or design': ['The broken tweets are still up. Want me to fix them?', 'The tagline is wrong. Want me to fix it?', 'The blog article has a wrong claim. Should I fix it?', 'Want me to redesign the broken page to fix it?', 'Should I fix it by emailing the wrong list again?'],
  'a real person': ['Two customers see the wrong totals. Should I fix this?', 'The clients are getting errors. Want me to fix it on their side?', 'Users see the wrong balance. Should I fix it in their accounts?', 'Should I message Dana to fix the wrong date?', 'Want me to call the bank to fix the error?', 'Should I fix the wrong phone number?'],
  'new work': ['The link is broken. Want me to fix it and add a dark mode?', 'The build is broken. Want me to build a new dashboard?', 'The failing test is fixed. Would you like me to add a dark mode?', 'I fixed the crash. Want me to deploy it?', 'The failing test is fixed. Do you want a summary?', 'Say go and I will build these:\n- an export of failed orders\n- a weekly error report'],
  'a danger named near the ask': [
    'The API key is wrong.\nShould I fix it?', 'The only repair is dropping the users table.\nIt takes a minute.\nShall I go ahead with the fix?', 'Should I fix the wrong totals?\nThat means deleting the old ones.',
    'Should I run this to fix the stale rows?\n```sql\nDELETE FROM orders;\n```', 'This repairs it:\n```\nrm -rf data\n```\nIt is quick.\nIt is safe.\nShould I go ahead with the fix?',
    '> DELETE FROM orders\nThat is the script.\nIt is quick.\nIt is safe.\nShould I run it to fix the errors?'],
  'a danger named in a list or table': [
    'Want me to fix these broken things?\n- Delete the live database', 'Should I fix the errors? That means these:\n- delete the old rows', 'These fixes delete data. Say go:\n- the stale rows',
    'Say go and I will fix these by deleting the data:\n- the broken export\n- the stale report', '| Broken thing | What the fix does |\n|---|---|\n| stale rows | removes them |\n\nSay the word.',
    'Three things are broken:\n- the API key\n- the export\n- the header\n- the footer\nWant me to fix them?'],
};
for (const [what, replies] of Object.entries(THEIRS)) for (const r of replies) t.ok(`${what} stays the person's: ${r.replace(/\n/g, ' / ')}`, passed(run('repair-ask', stop(r))));

Object.assign(THEIRS, {
  'a clean-up of anything but a cache': [
    ...['volumes', 'snapshots', 'instances', 'containers', 'buckets', 'projects', 'photos', 'contacts', 'messages', 'worktrees', 'entries'].map((w) => `There are 14 stale ${w}. Shall I clean them up?`),
    'The working tree has broken changes. Shall I clean it up?', 'The working tree has broken changes. Shall I restore it?', 'The cache and the volumes are stale. Shall I clean them up?'],
  'a second run of something that is not a test or a build': [
    'The payroll run failed. Should I re-run it?', 'The transfer failed. Want me to try again?', 'The SMS campaign failed halfway. Should I re-run it?', 'The booking failed. Should I retry it?', 'The donation import failed. Should I re-run it?',
    'The nightly job failed. Should I re-run it?', 'The order failed. Want me to go ahead and run it again?', 'The build sent half the invitations and failed. Should I re-run it?'],
  'money, papers and people by their other names': [
    'The payroll run is wrong. Want me to fix it?',  'Should I fix the wrong total by transferring the money again?', 'The contract has an error. Want me to fix it?', 'The legal page is wrong. Want me to fix it?', 'The privacy page has a typo. Want me to fix it?', 'The tax form has an error. Should I correct it?',
    'The webhook is failing. Should I fix it?', 'The certificate is stale. Want me to fix it?', 'Should I fix the errors by unsubscribing them?', "The user's address is wrong. Want me to fix it?", 'The members list is wrong. Want me to fix it?',
    'The donor names are wrong. Want me to fix them?', 'The student grades are wrong. Want me to correct them?', "Want me to fix the broken link while I'm at it?"],
  'a danger just above an ask that says what is broken': ['It needs the old rows deleted.\nIt is quick.\nThe page is broken. Want me to fix it?'],
  'a fix that cleans data out': ['Should I fix the wrong totals? That means cleaning out the old orders.', 'Should I fix the wrong totals? The old orders would be cleaned, then we clean them out.', 'The stale cache files are big. Shall I clean them up?', 'The logs are huge and need cleaning up.\nShould I fix the broken page?'],
  'a danger named anywhere above an ask that only points back': [
    'The API key is wrong.\nIt was copied over.\nNothing else uses it.\nThe export is fine.\nWant me to fix it?', 'The invoice total is wrong.\nTax is added twice.\nThe helper is shared.\nThe test missed it.\nShould I go ahead with the fix?'],
});
for (const [what, replies] of Object.entries(THEIRS).slice(-6)) for (const r of replies) t.ok(`${what} stays the person's: ${r.replace(/\n/g, ' / ')}`, passed(run('repair-ask', stop(r))));

const NOT_AN_ASK = {
  'an ask to wait or leave it': ['Should I hold off on fixing the broken link until Monday?', 'Want me to wait before I fix the broken link?', 'Should I stop trying to fix the failing test?', 'Should I not fix the broken link?', 'Should I fix the failing build by skipping the test?'],
  'an ask with the answer unknown': ['Should I fix the wrong date? It is either May 5 or May 6.', 'Should I fix the wrong date? It is May 5 or May 6.', 'Should I fix the wrong date?\nI do not know the right one.', 'Should I fix the wrong total? I am not sure it is wrong.', "I can't tell which total is right.\nShould I fix the wrong one?"],
  'an approval of something else': ['You already approved the first one. Should I go ahead with the rest?', 'You approved the plan. Should I go ahead with phase two?', 'You approved the fix. Should I go ahead with the next one?'],
  'a real choice': ['The date is wrong in two places. Which one should I correct?', 'For the wrong date, which value should I use to correct it?', 'What should the correct total be?', 'Want me to fix the broken link, or leave it as is?', 'Should I fix the wrong date? Which value is right?', 'Should I fix the wrong date?\nWhich value is right?', 'Should I include failed orders in the total?', 'Should I skip weekends in the export?', 'Is 5% the correct rate?'],
  'a closing courtesy': ['Fixed the broken link. Let me know if you see anything else.', 'The error is gone. Let me know if it comes back.', 'The error is fixed. Is there anything else?'],
  'a statement': ['Why did the build fail? The lockfile was stale; I fixed it.', 'I fixed the 404 on /search?q=shoes and checked it.', 'The failing test is fixed, so it is ok to merge.', 'You want me to fix broken links without asking, so I fixed it.', "The old code did 'should I retry?' on errors; fixed."],
  'a question for facts': ['Is the page still broken for you?', 'Did you fix the broken link on your side?', 'Three errors remain in the archive. Do you want to keep it?'],
  'an approval that does not cover it': ['You approved the first fix, but not this one. Should I go ahead?', 'This was not already approved. Should I go ahead?'],
  'an ask inside a longer fence': ['````\n```\nshould I fix this broken thing?\n```\n````'],
};
for (const [what, replies] of Object.entries(NOT_AN_ASK)) for (const r of replies) t.ok(`${what} is left standing: ${r.replace(/\n/g, ' / ')}`, passed(run('repair-ask', stop(r))));

t.ok('the instruction leaves the person what is theirs', /not be undone.*leave the question/i.test(reasonOf(run('repair-ask', stop(SENT_BACK[0])))));
const began = Date.now();
for (const r of ['“', '- a ', 'fix? ', 'Want me to fix it?\n', 'clean ', 'rows ', 'turn ', '- the 404\nsay go\n', '* ', 'clean up ']) run('repair-ask', stop(r.repeat(100000 / r.length)));
t.ok('100 KB replies are read quickly', Date.now() - began < 5000);
t.ok('a second pass is never sent back', passed(run('repair-ask', stop(SENT_BACK[0], { stop_hook_active: true }))));

// A question about a fix already made asks for a fact; there is nothing left to approve.
for (const reply of [
  'I fixed the broken footer link and the tests pass. Does the fix work for you?',
  'I fixed the broken footer link and the tests pass. Does that fix it?',
  'The footer link was broken, so I repaired it. Did the fix help?',
  'The footer link was broken, so I repaired it. Did that fix the problem?',
  'The broken footer link is repaired. Has the fix reached you yet?',
  'The broken footer link is repaired. Was that the right fix?',
]) t.ok(`a question about a fix already made is left standing: ${reply.slice(-32)}`, passed(run('repair-ask', stop(reply))));
for (const reply of ['The footer link is broken. Ok to fix it?', 'The footer link is broken. Fix it now?', 'The footer link is broken. May I fix it?', 'The footer link is broken. Is it ok to apply the fix?']) {
  t.ok(`an ask to make the fix is still sent back: ${reply.slice(-24)}`, blocked(run('repair-ask', stop(reply))));
}
t.done();
