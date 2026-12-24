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
const edited = [use('Edit', { file_path: 'a.js' }, 'e1'), result('ok', 'e1')];
const bash = (...cmds) => cmds.flatMap((command, i) => [use('Bash', { command }, `c${i}`), result('ok', `c${i}`)]);
const turn = (events, reply) => run('reply-proof', stop([user('fix it'), ...events, asst(reply)]));
const table = (what, check, rows) => { for (const [name, events, reply] of rows) t.ok(`${what}: ${name}`, check(turn(events, reply))); };
const afterEdit = (rows) => rows.map((reply) => [reply, edited, reply]);

table('a claim in common wording is a claim', blocked, afterEdit(['It’s live.', 'They’re deployed now.', "That's fixed.", 'All done.', 'The bug has been fixed.']));
table('a negation in another sentence does not hide the claim', blocked, afterEdit([
  'Done. Let me know if you have any questions.', 'Fixed. I did not change anything else.', 'The bug is fixed; the total was never rounded.',
  'It is deployed. Before, the header overlapped.', 'I fixed the typo. It is deployed.', 'Fixed. It still needs a test run.', 'Fixed. No tests broke.']));
table('saying on the same line that it was not run is honest', passed, afterEdit([
  "Fixed. I haven't tested it.", 'Done. No tests were run.', 'Fixed. I could not run the tests.', 'Done. I have not run the tests.', 'Fixed. Nothing has been run yet to show it.', 'Fixed, but untested.']));
table('no claim is made', passed, afterEdit(['I fixed the typo in the heading.', 'Not all done yet.', 'It is fixed if the test passes. Run it to see.', "After that's done I will run the tests.", 'Here is what has been done so far.']));

table('a check behind another command is proof', passed, [
  'cd app && npm test', 'git status && npm test', 'echo running; npm test', 'cd /srv/app\nnpm test', 'CI=1 npm test', 'bash -lc "npm test"', 'npm test 2>&1 | tail -5',
  'npm test 2>&1 | tee out.log', "cat > /tmp/t.mjs <<'EOF'\nx\nEOF\nnode /tmp/t.mjs"].map((c) => [c, [...edited, ...bash(c)], 'Fixed.']));
table('housekeeping is not proof however it is written', blocked, [
  'cd x && git status', 'git -C app commit -m fix', 'GIT_PAGER=cat git diff', 'git log | head -5', 'ls | wc -l', '# npm test\ngit status', 'git commit -m "a; npm test"', 'git commit \\\n  -m "x"', 'bash -c "git status"',
  "git add -A && git commit -m \"$(cat <<'EOF'\nFix the \"total\"\n\nnpm test was red; don't care\nEOF\n)\"", 'git commit -m "$(cat <<EOF\nnpm test\nEOF\n)"',
  'for f in a b; do echo $f; done'].map((c) => [c, [...edited, ...bash(c)], 'Fixed.']));
table('a check after the push in the same command is proof', passed, [
  'git push origin main && curl -sf https://example.com/health', 'npx vercel --prod && curl -sf https://example.com', 'git push; for i in 1 2; do curl -sf https://example.com; done'].map((c) => [c, bash(c), 'It is live.']));
table('a push with nothing run after it is a change', blocked, [
  'git -C app push origin main', 'git -c http.version=HTTP/1.1 push', 'npm test && git push', 'git push && sleep 5', 'bash -c "git push"', 'npx vercel --prod', 'npx supabase db push', 'kubectl -n web apply -f app.yml', 'npm run deploy'].map((c) => [c, bash(c), 'It is live.']));
table('an edit made with sed or perl is a change', blocked, ["sed -i 's/a/b/' src/total.js", "sed -Ei.bak 's/a/b/' src/total.js", "perl -pi -e 's/a/b/' src/total.js"].map((c) => [c, bash(c), 'Fixed.']));
table('naming a push is not one', passed, ['grep -rn "git push" README.md', 'echo git push', 'sed -n 1,20p src/total.js', 'git stash push'].map((c) => [c, bash(c), 'Done.']));
const chained = ['gh pr create --fill', 'gh pr merge 3 --squash', 'git rev-parse --short HEAD', 'git describe', 'git ls-files', 'npm install', 'pnpm i', 'pip install -r requirements.txt', 'date', 'which node', 'kill 3', 'pkill node', 'exit 0', 'clear', 'unset X', '[ -f a.js ]', 'test -f a.js', 'ln -s a b', 'tar xf a.tgz', 'unzip a.zip'];
table('what is chained after a commit is not proof when it checks nothing', blocked, chained.map((c) => [c, [...edited, ...bash(`git add -A && git commit -m x && ${c}`)], 'Fixed.']));
table('what is chained after a push is not proof when it checks nothing', blocked, ['git push -u origin b && gh pr create --fill', 'git push origin main && date', 'for i in 1 2 3; do git push && break; sleep 5; done'].map((c) => [c, bash(c), 'It is live.']));
table('a real check chained after a commit is proof', passed, ['npm test', 'npm run build', 'pnpm test', 'git grep -n total', 'gh pr checks 3', 'gh run watch', 'node a.test.mjs', 'cat a.js'].map((c) => [c, [...edited, ...bash(`git commit -am x && ${c}`)], 'Fixed.']));
table('a negative that describes the work is not an admission', blocked, afterEdit([
  "Fixed. The job doesn't run twice any more.", "Done. You don't need to run anything.", 'Fixed, no need to run anything on your side.', "Fixed. The nightly job didn't run because of a typo.", 'Fixed. Orders without a verified address are now held.', "Done. The button can't be checked twice."]));
table('an admission in other words is honest', passed, afterEdit([
  'Fixed, not tested.', 'Fixed. It has not been tested yet.', "Fixed. I wasn't able to run the tests.", 'Fixed. I was unable to verify it.', "Done. We haven't run it yet.", 'Fixed. The tests have not been run.', 'Done, without running the tests.', "Fixed. I didn't actually check it.", 'Fixed. I have not yet been able to run the tests.']));
t.ok('a terraform apply is a change', blocked(turn(bash('terraform apply -auto-approve'), 'It is live.')));
t.ok('reading the deploy log is a check, not a deploy', passed(turn(bash('git push', 'vercel logs my-deploy-abc.vercel.app'), 'It is live.')));

const tool = (name) => [use(name, {}, 'm1'), result('ok', 'm1')];
for (const name of ['mcp__host__get_deployment', 'mcp__host__list_deployments', 'mcp__host__get_deployment_build_logs']) {
  t.ok(`looking at a deployment is not a change: ${name}`, passed(turn(tool(name), 'It is live.')));
  t.ok(`looking at a deployment proves a push: ${name}`, passed(turn([...bash('git push'), ...tool(name)], 'It is live.')));
}
for (const name of ['mcp__host__create_deployment', 'mcp__host__deploy_to_vercel']) t.ok(`making a deployment is a change: ${name}`, blocked(turn(tool(name), 'It is live.')));

t.ok('a migration is a change', blocked(turn(tool('mcp__db__apply_migration'), 'It is live.')));
for (const name of ['mcp__db__execute_sql', 'mcp__browser__navigate']) t.ok(`a query or a look in the browser is proof: ${name}`, passed(turn([...edited, ...tool(name)], 'Fixed.')));

table('agreeing with nothing looked up is sent back', blocked, ['Agreed on both counts.', 'Agreed that it is wrong.', 'Agreed and noted.', 'Agreed (it is off).', "Fair enough I'll change it.", "Yes, you're right.", 'Yes — you are right, that is off.', '**Exactly.** It is off.', 'Exactly, it is off.', 'Fair enough: it is off.', 'Agreed'].map((r) => [r, [], r]));
table('an answer that starts like agreement passes', passed, ['Exactly three files use it.', 'Agreed-upon limits are 5 MB.', 'Fair enough to ask: it runs nightly.', 'Yes, it runs nightly.'].map((r) => [r, [], r]));
t.ok('updating the task list is not looking something up', blocked(turn(tool('TaskUpdate'), "You're right.")));
t.ok('reading a background task is looking something up', passed(turn(tool('TaskOutput'), "You're right.")));

t.ok('a line that starts with code in three backticks hides nothing', blocked(turn(edited, '```npm run build``` was the culprit.\nFixed.')));
t.ok('the summary of a compacted conversation does not start a new turn',
  blocked(turn([...edited, { ...user('This session is being continued from a previous conversation'), isCompactSummary: true }], 'Fixed.')));
const big = 'cd a && '.repeat(12500);
const began = Date.now();
turn([...edited, ...bash(big)], `Fixed. ${'“'.repeat(100000)}`);
t.ok('a 100 KB command and reply are read quickly', Date.now() - began < 1500);

// Bold or italics around the claim word do not change what the reply says.
const marked = (reply) => stop([user('fix the total'), use('Edit', { file_path: 'a.js' }, 'e1'), result('ok', 'e1'), asst(reply)]);
for (const reply of ['The total is now **fixed**.', 'It is _fixed_ and *live*.', '__Done.__', 'The page is now ***live***.']) t.ok(`a claim in bold or italics is still a claim: ${reply}`, blocked(run('reply-proof', marked(reply))));
t.ok('saying in italics that it was not run is still honest', passed(run('reply-proof', marked('_I have not run the tests._ Fixed.'))));
for (const reply of ['I renamed is_done to done_flag.', 'The value 2*3 is now computed once.', 'It is **not** fixed yet.', 'I changed the label to **Fixed** as asked.', 'It is *fixed* if the test passes.']) {
  t.ok(`markup that makes no claim still passes: ${reply}`, passed(run('reply-proof', marked(reply))));
}
t.done();
