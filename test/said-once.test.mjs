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

// Notes for a turn, read back once.
const held = (...recs) => { const x = sid(); run('said-once', stop(transcript(recs), x)); return reasonOf(next(x)); };
const step = [use('Bash', { command: 'npm test' }, 'b1'), result('ok', 'b1')];

t.ok('word endings do not hide a repeat', /pricing page/.test(held(user('tidy'), asst('I will update the pricing page, rename stale image files and remove unused routes.'), ...step,
  asst('Updated the pricing pages, renamed a stale image file, removed the unused route.'))));
t.ok('a question followed by a sentence is still a question', /earlier turn.*nightly/.test(held(user('go'), asst(`Done. ${Q} I can do either.`), user('fix the header'), asst(`Header fixed. ${Q} I can do either.`))));
t.ok('a question in bold is still a question', /earlier turn.*nightly/.test(held(user('go'), asst(`Done.\n**${Q}**`), user('fix the header'), asst(`Header fixed.\n**${Q}**`))));

const asked = (later, ...between) => held(user('go'), asst(`Done. ${Q}`), ...between, user('fix the header'), asst(`Header fixed. ${later}`));
t.ok('a question that shares some words is not a repeat', asked('Should the nightly export also run on weekends for the finance team?') === '');
t.ok('a short question is too little to call a repeat', held(user('go'), asst('Done. Should the export run?'), user('next'), asst('Fixed. Should the export run?')) === '');
t.ok('a question asked three turns back is a repeat', /earlier turn.*nightly/.test(asked(Q, user('a'), asst('One.'), user('b'), asst('Two.'))));
t.ok('a question asked four turns back is not seen', asked(Q, user('a'), asst('One.'), user('b'), asst('Two.'), user('c'), asst('Three.')) === '');
t.ok('a question a helper asked is not the agent asking twice', held(user('go'), { ...asst(Q), isSidechain: true }, asst('Done.'), user('next'), asst(`Fixed. ${Q}`)) === '');

const LOG = 'The deploy failed because the database password variable is missing from the production settings.';
t.ok('a line shown only in a code block is not a repeat', held(user('go'), asst(LOG), ...step, asst(`Here is the text for your host:\n\`\`\`\n${LOG}\n\`\`\``)) === '');
t.ok('a line shown only in a blockquote is not a repeat', held(user('go'), asst(LOG), ...step, asst(`Quoting the log:\n> ${LOG}\nAdded it.`)) === '');
t.ok('a line said again as a list item is a repeat', /deploy failed/.test(held(user('go'), asst(LOG), ...step, asst(`Findings:\n- ${LOG}`))));

const count = (text) => text.split('streams rows').length - 1;
t.ok('a line sent twice before the close is listed once', count(held(user('go'), asst(PROGRESS), ...step, asst(PROGRESS), ...step, asst(`Done. ${PROGRESS}`))) === 1);
id = sid();
run('said-once', stop(within, id));
run('said-once', { ...stop(within, id), stop_hook_active: true });
t.ok('a second stop does not hold the same note twice', count(reasonOf(next(id))) === 1);
run('said-once', stop(within, id));
t.ok('the same note is held again once the first was delivered', count(reasonOf(next(id))) === 1);
const began = Date.now();
for (const r of ['| ', '.', '“', '? ']) held(user('go'), asst(`${r.repeat(100000 / r.length)}x`), asst(`${r.repeat(100000 / r.length)}x`));
t.ok('100 KB replies are read quickly', Date.now() - began < 5000);

t.ok('an unreadable transcript passes', passed(run('said-once', stop('/nonexistent.jsonl', sid()))));
t.ok('hand-back with nothing held says nothing', passed(next('nothing-held')));
t.done();
