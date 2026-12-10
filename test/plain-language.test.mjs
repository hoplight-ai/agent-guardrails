import { suite, run, transcript, user, asst, passed, reasonOf, withConfig } from './helpers.mjs';

const t = suite('plain-language');
let s = 0;
const check = (reply, typed = 'how did it go?', env = {}) => {
  const session_id = `pl-${(s += 1)}`;
  const r = run('plain-language', { transcript_path: transcript([user(typed), asst(reply)]), session_id, stop_hook_active: false }, env);
  const h = run('hand-back', { session_id, prompt: 'next' });
  return { stop: r, note: reasonOf(h) };
};

let c = check('I changed src/export/stream.ts and the tests pass.');
t.ok('never sends the turn back', passed(c.stop));
t.ok('a path in a sentence is noted', /stream\.ts/.test(c.note));
t.ok('a bare file name is noted', /config\.json/.test(check('Updated config.json so it loads faster.').note));
t.ok('jargon is noted with its plain word', /repo \(say "project"\)/.test(check('The repo now builds faster.').note));
t.ok('an upper-case term is matched exactly', /PR/.test(check('I opened a PR for the change.').note));
t.ok('em dashes are noted', /em dashes/.test(check('The export is faster \u2014 about twice as fast.').note));
t.ok('a plain reply holds nothing', check('The export is about twice as fast now, and the totals still match.').note === '');
t.ok('code blocks are not read', check('Here is the change:\n```\nsrc/export/stream.ts\n```\nIt is twice as fast.').note === '');
t.ok('backticked code is not read', check('The setting `repo.path` stays as it was. It is twice as fast.').note === '');
t.ok('web addresses are not read', check('It is live at https://example.com/docs/guide.md now.').note === '');
t.ok('the off phrase typed alone switches it off', check('The repo builds.', 'TECHNICAL MODE').note === '');
t.ok('the off phrase in a sentence does not', /repo/.test(check('The repo builds.', 'is TECHNICAL MODE on?').note));
t.ok('configured words are added', /widget \(say "tool"\)/.test(check('The widget is faster.', 'x', withConfig({ plainWords: { widget: 'tool' } })).note));
t.ok('em dash rule can be switched off', check('Twice as fast \u2014 nice.', 'x', withConfig({ noEmDash: false })).note === '');
t.done();
