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
t.done();
