import { suite, run, transcript, user, asst, use, result, passed, reasonOf } from './helpers.mjs';

const t = suite('said-once');
const PROGRESS = 'The export now streams rows in batches of five hundred, so large accounts finish in under a minute.';
let s = 0;
const sid = () => `said-${(s += 1)}`;
const stop = (tp, session_id) => ({ transcript_path: tp, session_id, stop_hook_active: false });
const next = (session_id) => run('hand-back', { session_id, prompt: 'ok' });

// Within a turn.
let id = sid();
const within = transcript([user('speed up the export'), asst(PROGRESS), use('Bash', { command: 'npm test' }, 'b1'), result('ok', 'b1'),
  asst(`Done. ${PROGRESS.replace('now ', '')} Tests pass.`)]);
t.ok('a restated line is not sent back', passed(run('said-once', stop(within, id))));
let h = next(id);
t.ok('it is handed back at the next message', /export.*streams rows/i.test(reasonOf(h)));
t.ok('the hand-back says what to do', /said once/.test(reasonOf(h)));
t.ok('it is handed back only once', passed(next(id)));

id = sid();
const fresh = transcript([user('speed up the export'), asst('Looking at the export code now.'), use('Bash', { command: 'npm test' }, 'b1'), result('ok', 'b1'),
  asst('The export streams rows in batches; tests pass and large accounts finish in under a minute.')]);
run('said-once', stop(fresh, id));
t.ok('a short progress line restated is not counted', passed(next(id)));

id = sid();
const different = transcript([user('speed up the export'), asst(PROGRESS), asst('Tests pass on all three platforms and the release notes are written.')]);
run('said-once', stop(different, id));
t.ok('a close with only new content holds nothing', passed(next(id)));

// Across turns.
const Q = 'Should the nightly export also include archived accounts from before the migration?';
id = sid();
const across = transcript([user('speed up the export'), asst(`Done. ${Q}`), user('also fix the header'), asst(`Header fixed. ${Q}`)]);
run('said-once', stop(across, id));
h = next(id);
t.ok('a question asked again in a later turn is handed back', /earlier turn/.test(reasonOf(h)));

id = sid();
const answered = transcript([user('speed up the export'), asst(`Done. ${Q}`), user('also fix the header'), asst('Header fixed. Should the header use the new logo?')]);
run('said-once', stop(answered, id));
t.ok('a new question is not a repeat', passed(next(id)));

t.ok('an unreadable transcript passes', passed(run('said-once', stop('/nonexistent.jsonl', sid()))));
t.ok('hand-back with nothing held says nothing', passed(next('nothing-held')));
t.done();
