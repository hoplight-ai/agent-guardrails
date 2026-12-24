import fs from 'node:fs';
import path from 'node:path';
import { suite, run, transcript, user, use, result, denied, passed, withConfig } from './helpers.mjs';

const t = suite('review-rounds');
const rv = (job, kind, round) => `REVIEW job=${job} kind=${kind} round=${round}\nRead the diff.`;
const past = (n, job = 'export', kind = 'code') => {
  const recs = [user('fix the export')];
  for (let i = 1; i <= n; i++) { recs.push(use('Agent', { prompt: rv(job, kind, i) }, `r${i}`)); recs.push(result('VERDICT FIX', `r${i}`)); }
  return transcript(recs);
};
const call = (tp, prompt, extra = {}) => ({ tool_name: 'Agent', tool_input: { prompt }, transcript_path: tp, ...extra });

t.ok('first round passes', passed(run('review-rounds', call(past(0), rv('export', 'code', 1)))));
t.ok('third round passes', passed(run('review-rounds', call(past(2), rv('export', 'code', 3)))));
t.ok('fourth round refused', denied(run('review-rounds', call(past(3), rv('export', 'code', 4)))));
t.ok('the written round number is not trusted', denied(run('review-rounds', call(past(3), rv('export', 'code', 1)))));
t.ok('another kind has its own count', passed(run('review-rounds', call(past(3), rv('export', 'design', 1)))));
t.ok('another job has its own count', passed(run('review-rounds', call(past(3), rv('import', 'code', 1)))));
t.ok('a look-up with no review line passes', passed(run('review-rounds', call(past(3), 'Find where totals are computed.'))));
t.ok('a review line not first is not a review', passed(run('review-rounds', call(past(3), 'Hello\nREVIEW job=export kind=code round=4'))));
t.ok('the call being judged is not counted', passed(run('review-rounds', call(past(3), rv('export', 'code', 3), { tool_use_id: 'r3' }))));
t.ok('a configured cap is honoured', denied(run('review-rounds', call(past(1), rv('export', 'code', 2)), withConfig({ reviewRounds: 1 }))));
t.ok('a higher cap lets round four through', passed(run('review-rounds', call(past(3), rv('export', 'code', 4)), withConfig({ reviewRounds: 5 }))));
const side = (r) => ({ ...r, isSidechain: true });
const reviews = (n, tag = 'r') => Array.from({ length: n }, (_, i) => use('Agent', { prompt: rv('export', 'code', i + 1) }, `${tag}${i + 1}`));
const refusal = (id, text = 'Refused: the "general-purpose" helper names no model.') => {
  const r = result(text, id);
  r.message.content[0].is_error = true;
  return r;
};
const withHelper = (main, helper) => {
  const parent = transcript([user('fix the export'), ...main]);
  const dir = path.join(parent.slice(0, -'.jsonl'.length), 'subagents');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'agent-h1.jsonl'), helper.map((r) => JSON.stringify(side(r))).join('\n') + '\n');
  return { parent, own: path.join(dir, 'agent-h1.jsonl') };
};
const fourth = rv('export', 'code', 4);

t.ok('reviews a helper started count for that helper', denied(run('review-rounds', call(transcript(reviews(3).map(side), { helper: true }), fourth))));
{
  const { parent, own } = withHelper(reviews(1, 'm'), reviews(2, 'h'));
  t.ok('reviews by a helper and by the main session add up, seen from the main session', denied(run('review-rounds', call(parent, fourth))));
  t.ok('and seen from the helper with the parent\'s transcript', denied(run('review-rounds', call(parent, fourth, { agent_id: 'h1' }))));
  t.ok('and seen from the helper with its own transcript', denied(run('review-rounds', call(own, fourth, { agent_id: 'h1' }))));
  t.ok('a call written in two files counts once', passed(run('review-rounds', call(withHelper(reviews(2), reviews(2)).parent, rv('export', 'code', 3)))));
}
{
  const [a, b, c, d] = reviews(4);
  t.ok('a call a guard refused is not a round', passed(run('review-rounds', call(transcript([a, result('VERDICT FIX', 'r1'), b, refusal('r2'), c, refusal('r3')]), rv('export', 'code', 2)))));
  t.ok('refused calls do not hide three real ones', denied(run('review-rounds', call(transcript([a, refusal('r1'), b, c, d]), fourth))));
  t.ok('a review that says "Refused:" is a round', denied(run('review-rounds', call(transcript([a, b, c, result('Refused: the diff is wrong', 'r3')]), fourth))));
  t.ok('a review that failed some other way is a round', denied(run('review-rounds', call(transcript([a, b, c, refusal('r3', 'timed out')]), fourth))));
  const both = transcript([a, b, c, d]);
  t.ok('two reviewers started together: the third round passes', passed(run('review-rounds', call(both, rv('export', 'code', 3), { tool_use_id: 'r3' }))));
  t.ok('two reviewers started together: the fourth is refused', denied(run('review-rounds', call(both, fourth, { tool_use_id: 'r4' }))));
}
t.ok('past reviews started as Task count', denied(run('review-rounds', call(transcript([1, 2, 3].map((i) => use('Task', { prompt: rv('export', 'code', i) }, `k${i}`))), fourth))));
for (const line of ['REVIEW job=Export kind=Code round=4', 'REVIEW job="export" kind=`code` round=4', 'REVIEW job=export, kind=code; round=4']) {
  t.ok(`the same job spelled differently: ${line}`, denied(run('review-rounds', call(past(3), line))));
}
t.ok('job a.b is not job a', passed(run('review-rounds', call(past(3, 'a.b'), rv('a', 'code', 1)))));
for (const [cap, before, refuse] of [['three', 0, false], ['three', 3, true], [null, 0, false], [[], 0, false], [-1, 0, false], ['5', 4, false], [0, 0, true]]) {
  t.ok(`cap ${JSON.stringify(cap)} after ${before} reviews`, (refuse ? denied : passed)(run('review-rounds', call(past(before), rv('export', 'code', 1)), withConfig({ reviewRounds: cap }))));
}
t.done();
