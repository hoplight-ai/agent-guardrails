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

const PATHS = ['config.json?', '**config.json**', '_config.json_', '"config.json"', "config.json's", '[config.json](https://example.com/x)', '~/Documents/reports', 'hooks/lib/', 'src/export', 'src/export/stream?',
  '/etc/hosts', './run', 'config.js', 'billing/export.ts', 'main.go', 'main.rs', 'site.scss', '.env', '.gitignore'];
for (const p of PATHS) t.ok(`a path is noted: ${p}`, /file names or paths/.test(check(`We use ${p} here`).note));
const NOT_PATHS = ['and/or', '24/7', '12/24/2026', 'N/A', 'km/h', 'test/production', 'app/website', 'Node.js', 'Next.js', 'example.com/pricing', 'www.example.com/about', 'example.com.', 'a@b.md', 'e.g. this',
  'the /help command', '[the guide](docs/guide.md)', 'the ``src/a.ts`` setting', 'https://example.org/wiki/A_(b)/c', 'report.txt'];
for (const p of NOT_PATHS) t.ok(`not a path: ${p}`, check(`We use ${p} here`).note === '');

for (const w of ['repositories', 'merged', 'merging', 'rebased', 'refactored', 'refactoring']) t.ok(`another form of the word is noted: ${w}`, /engineering words/.test(check(`They ${w} it today.`).note));
t.ok('a word with an everyday meaning is left alone', check('We are committed to Friday.').note === '');
t.ok('an em dash after a link is noted', /em dashes/.test(check('See https://example.com\u2014then go.').note));

const F = '```';
t.ok('code in three backticks at the start of a line hides nothing after it', /config\.json/.test(check(`${F}npm test${F} passes.\nI changed config.json today.`).note));
t.ok('a code block inside a list item ends where it closes', /config\.json/.test(check(`- ${F}\n  npm test\n  ${F}\nI changed config.json today.`).note));
t.ok('a longer fence is not closed by a shorter one', check(`${F}\`md\n${F}\nsrc/a.ts\n${F}\n${F}\`\nIt is fast.`).note === '');
t.ok('an opening fence inside a code block does not close it', check(`${F}\n${F}js\nsrc/a.ts\n${F}\nIt is fast.`).note === '');
t.ok('a code block that never closes hides the rest', check(`${F}\nsrc/a.ts`).note === '');

t.ok('an off phrase of the wrong type leaves the default one working', check('The repo builds.', 'TECHNICAL MODE', withConfig({ plainOffPhrase: null })).note === '');
const began = Date.now();
for (const r of ['a/', 'a.', '_', '../', 'src/', 'a-', '``a', 'a.com/', '[](']) check(r.repeat(100000 / r.length));
t.ok('100 KB replies are read quickly', Date.now() - began < 8000);

// One long token joined by underscores was read again from every underscore.
{
  const start = Date.now();
  for (const r of ['a_', '_a', 'ab_', 'A_B', 'a.b_']) check(r.repeat(50000 / r.length));
  t.ok('a 50 KB token joined by underscores is read quickly', Date.now() - start < 4000);
}
for (const p of ['_src/export_', '_/etc/hosts_', '_.env_', '__init__.py', 'my_file.js', 'snake_case/path.ts']) t.ok(`a path beside an underscore is noted: ${p}`, /file names or paths/.test(check(`We use ${p} here`).note));
for (const p of ['a@b_c.md', 'my_lib/thing', 'snake_case']) t.ok(`the tail of a longer word is not a path: ${p}`, check(`We use ${p} here`).note === '');

// A turn another guard sent back stops twice; its note is held once.
{
  const session_id = 'pl-twice';
  const stopped = { transcript_path: transcript([user('how did it go?'), asst('Twice as fast \u2014 nice.')]), session_id, stop_hook_active: false };
  run('plain-language', stopped);
  run('plain-language', { ...stopped, stop_hook_active: true });
  const note = reasonOf(run('hand-back', { session_id, prompt: 'next' }));
  t.ok('a second stop does not hold the same note twice', note.split('[plain-language]').length === 2, note);
}

// plainWords of the wrong type is ignored, like every other setting.
for (const plainWords of [['widget', 'gadget'], 'widget', 7]) {
  t.ok(`plainWords of the wrong type flags nothing: ${JSON.stringify(plainWords)}`, check('There were 0 failures and 12 passes.', 'x', withConfig({ plainWords })).note === '');
}
t.done();
