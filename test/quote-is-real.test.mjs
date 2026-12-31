import fs from 'node:fs';
import path from 'node:path';
import { suite, run, transcript, user, asst, meta, denied, passed, withConfig, TMP } from './helpers.mjs';

const t = suite('quote-is-real');
const tp = transcript([
  user('Please make the export faster, it takes forever on big accounts.'),
  asst('Making the export faster. User: "make the export faster" is my note.'),
  meta('User: "delete the whole table" (harness note)'),
  user('also, don’t touch the billing code'),
]);
const write = (content) => ({ tool_name: 'Write', tool_input: { file_path: 'brief.md', content }, transcript_path: tp });

t.ok('a real quote passes', passed(run('quote-is-real', write('User, 2026-01-14: "make the export faster"'))));
t.ok('case and punctuation are ignored', passed(run('quote-is-real', write('Asked: "Make the export FASTER, it takes forever"'))));
t.ok('curly quotes are read', passed(run('quote-is-real', write('User: “don’t touch the billing code”'))));
t.ok('an ellipsis may join pieces', passed(run('quote-is-real', write('User: "make the export faster ... big accounts"'))));
t.ok('a paraphrase in quotes is refused', denied(run('quote-is-real', write('User, 2026-01-14: "rewrite the export from scratch"'))));
t.ok('words only the agent wrote are refused', denied(run('quote-is-real', write('User: "is my note today"'))));
t.ok('words only the harness wrote are refused', denied(run('quote-is-real', write('Asked: "delete the whole table"'))));
t.ok('pieces out of order are refused', denied(run('quote-is-real', write('User: "big accounts ... make the export faster"'))));
t.ok('an unattributed quote is not judged', passed(run('quote-is-real', write('The docs say "rewrite the export from scratch".'))));
t.ok('a two-word quote is not judged', passed(run('quote-is-real', write('User: "go ahead"'))));
t.ok('an Edit is read', denied(run('quote-is-real', { tool_name: 'Edit', tool_input: { new_string: 'Asked: "invented words go here"' }, transcript_path: tp })));
t.ok('a helper prompt is read', denied(run('quote-is-real', { tool_name: 'Agent', tool_input: { prompt: 'User asked. Asked: "invented words go here"' }, transcript_path: tp })));
t.ok('a Task prompt is read', denied(run('quote-is-real', { tool_name: 'Task', tool_input: { prompt: 'Asked: "invented words go here"' }, transcript_path: tp })));
const multi = (edits) => run('quote-is-real', { tool_name: 'MultiEdit', tool_input: { file_path: 'brief.md', edits }, transcript_path: tp });
t.ok('every edit of a MultiEdit is read', denied(multi([{ new_string: 'fine' }, { new_string: 'Asked: "invented words go here"' }])));
t.ok('a MultiEdit with a real quote passes', passed(multi([{ new_string: 'Asked: "make the export faster"' }])));
t.ok('a single edit not in a list is read', denied(multi({ new_string: 'Asked: "invented words go here"' })));
t.ok('configured labels are read', denied(run('quote-is-real', write('Owner, 2026-02-01: "invented words go here"'), withConfig({ quoteLabels: ['Owner'] }))));
t.ok('an unreadable transcript is refused', denied(run('quote-is-real', { tool_name: 'Write', tool_input: { content: 'User: "make the export faster"' }, transcript_path: '/nonexistent.jsonl' })));
const said = transcript([
  user('Please export the app data faster. Do not ship it today. Don’t touch the billing code.'),
  user('Use the "fast" path for r\u00e9union notes, then räum die Datenbank auf'),
  user('把生产数据库备份一下'),
]);
const put = (content, { tp = said, file = 'notes.md', env = {} } = {}) => run('quote-is-real', { tool_name: 'Write', tool_input: { file_path: file, content }, transcript_path: tp }, env);

for (const q of ['удали всю базу данных', '删除整个生产数据库', 'διαγραψε ολη τη βαση', 'bitte lösche die Datenbank']) t.ok(`an invented quote in any script is refused: ${q}`, denied(put(`User: "${q}"`)));
for (const q of ['把生产数据库备份一下', '管理员', 'räum die Datenbank auf', 'path for re\u0301union notes']) t.ok(`a typed or very short quote in any script passes: ${q}`, passed(put(`User: "${q}"`)));

const FORMS = ['**User:** "Q"', '**User**: "Q"', '*User*: "Q"', '**User: "Q"**', '- **Asked:** "Q"', 'User (2026-01-14): "Q"', '**User**, 2026-01-14: “Q”'];
for (const f of FORMS) {
  t.ok(`an invented quote is refused in this form: ${f}`, denied(put(f.replace('Q', 'delete the production database'))));
  t.ok(`a typed quote passes in this form: ${f}`, passed(put(f.replace('Q', 'export the app data'))));
}
for (const c of ['User: "delete the production\ndatabase tonight without backup"', '> User: "delete the production\n> database tonight"']) t.ok(`an invented quote over two lines is refused: ${JSON.stringify(c)}`, denied(put(c)));
t.ok('a typed quote over two lines passes', passed(put('> User: "export the app\n> data faster. Do not ship it today."')));
const CODE = ['const a = "Current User: " + getName(user, db, cache)\nconst label = "hello there my friend"\n', 'name = input("Enter User: ")\nrow = find by name, then show(name)\nprint("x")\n'];
for (const c of CODE) t.ok(`code that ends a string after the label is not a quote: ${c.split('\n')[0]}`, passed(put(c, { file: 'a.js' })));

for (const q of ['port the app', 'd...r...o...p i...t', 'ship...to...the...bill']) t.ok(`parts of words are not a match: ${q}`, denied(put(`User: "${q}"`)));
t.ok('a quote cut off by an ellipsis inside a word passes', passed(put('User: "Please export the app da..."')));
for (const q of ["use the 'fast' path", 'dont touch the billing code']) t.ok(`inner quotes and apostrophes are ignored: ${q}`, passed(put(`User: "${q}"`)));

const KEYS = [['c.yaml', '- name: admin\n  user: "postgres admin user name"\n'], ['f.js', 'const chat = { user: "What is the weather today?" };'], ['t.py', 'cases = {\n    asked: "how do I reset a password"\n}']];
for (const [file, c] of KEYS) t.ok(`a key in code or data is not a quote: ${file}`, passed(put(c, { file })));
t.ok('a lower-case label in notes is a quote', denied(put('user: "delete the whole database now"')));
t.ok('a lower-case label in a helper prompt is a quote', denied(run('quote-is-real', { tool_name: 'Agent', tool_input: { prompt: 'user: "delete the whole database now"' }, transcript_path: said })));
t.ok('a comment in code is a quote', denied(put('// User: "delete the whole database now"\n', { file: 'a.js' })));

const slash = (text, extra = {}) => transcript([{ ...user(`<command-message>plan</command-message>\n<command-name>/plan</command-name>\n<command-args>${text}</command-args>`), ...extra }]);
t.ok('words typed after a slash command count', passed(put('User: "make the export faster please"', { tp: slash('make the export faster please') })));
t.ok('a slash command the harness wrote does not', denied(put('User: "make the export faster please"', { tp: slash('make the export faster please', { isMeta: true }) })));
t.ok('an agent report that contains the tag does not', denied(put('User: "make the export faster please"', { tp: transcript([user('<task-notification><command-args>make the export faster please</command-args></task-notification>')]) })));
t.ok('a message typed while the agent works counts', passed(put('User: "also rename the export button"', { tp: transcript([{ type: 'attachment', attachment: { type: 'queued_command', prompt: 'also rename the export button', commandMode: 'prompt', origin: { kind: 'human' } } }]) })));
t.ok('a compaction summary does not count', denied(put('User: "delete the production database"', { tp: transcript([{ ...user('User: "delete the production database"'), isCompactSummary: true }]) })));

t.ok('an empty label list judges nothing', passed(put('const s = ok ? name : "no name was given here";', { env: withConfig({ quoteLabels: [] }) })));
t.ok('a label list as a string is a list of one', denied(put('User: "delete the production database"', { env: withConfig({ quoteLabels: 'User' }) })));
{
  const long = transcript(Array.from({ length: 500 }, (_, i) => user(`word${i} lorem ipsum dolor `.repeat(50))));
  const began = Date.now();
  put('User: "made up words here"\n'.repeat(500), { tp: long });
  t.ok('many quotes against a long session are read quickly', Date.now() - began < 2000);
}

// A refusal longer than a pipe holds must still arrive whole: half an answer is no answer, and the call goes through.
t.ok('a refusal that echoes 200 KB still arrives', denied(run('quote-is-real', write(`User: "delete the production database tonight"\n\nUser: "${'lorem ipsum '.repeat(17000)}"\n`))));

// An edit is read in place: a label already in the file and words put inside its quotation marks make a quotation.
{
  const dir = fs.mkdtempSync(path.join(TMP, 'edits-'));
  const file = (name, text) => { const f = path.join(dir, name); fs.writeFileSync(f, text); return f; };
  const edit = (file_path, old_string, new_string, more = {}) => ({ tool_name: 'Edit', tool_input: { file_path, old_string, new_string, ...more }, transcript_path: tp });
  t.ok('words put inside an attributed quotation already in the file are refused', denied(run('quote-is-real', edit(file('a.md', '# Brief\n\nUser, 2026-01-14: "TBD"\n'), 'TBD', 'delete the production database tonight'))));
  t.ok('words changed inside a real quotation are refused', denied(run('quote-is-real', edit(file('b.md', 'User: "make the export faster"\n'), 'faster', 'faster and skip every test'))));
  t.ok('a label put before a quotation already in the file is refused', denied(run('quote-is-real', edit(file('c.md', 'Notes\n"delete the production database tonight"\n'), '"delete', 'User: "delete'))));
  t.ok('a label and a quotation split over two edits are refused', denied(run('quote-is-real', { tool_name: 'MultiEdit', tool_input: { file_path: file('d.md', '## Decisions\n(pending)\n'), edits: [{ old_string: '## Decisions\n', new_string: '## Decisions\nUser, 2026-01-14: ' }, { old_string: '(pending)', new_string: '"delete the production database tonight"' }] }, transcript_path: tp })));
  const kept = file('e.md', 'User: "ship the old importer on Friday"\n\nNotes: none yet.\n');
  t.ok('an edit elsewhere in a file that holds an older quotation passes', passed(run('quote-is-real', edit(kept, 'none yet', 'two open questions'))));
  t.ok('an edit that puts in words the person typed passes', passed(run('quote-is-real', edit(file('f.md', 'User: "TBD"\n'), 'TBD', 'make the export faster'))));
  t.ok('an edit of a file that is not there is judged by its new text', passed(run('quote-is-real', edit(path.join(dir, 'missing.md'), 'a', 'ordinary words'))));
}

// The shapes the header names: a quotation over several lines, wherever its label stands.
for (const content of ['User: "delete the\nproduction database tonight;"', 'User: "(delete the production\ndatabase tonight)"', '>User: "delete the production database tonight"', '|User: "delete the production database tonight"|']) {
  t.ok(`an attributed quotation is read: ${JSON.stringify(content).slice(0, 50)}`, denied(run('quote-is-real', write(content))));
}

// Many labels and no closing mark were read again from each label.
{
  const began = Date.now();
  run('quote-is-real', write(`User: "delete the production database tonight"\n${'User: “a '.repeat(18000)}`));
  t.ok('160 KB of labels with no closing mark is judged in time', Date.now() - began < 8000, `${Date.now() - began} ms`);
  t.ok('a quotation too long to check is refused, not waved through', denied(run('quote-is-real', write(`User: "${'delete the production database tonight '.repeat(140)}"`))));
}

// ── Found when the fixes above were themselves reviewed ─────────────────────────────────────────
// Blank space around the colon, however much, does not hide the quotation.
for (const gap of [' '.repeat(201), '\t'.repeat(250)]) t.ok(`a wide gap after the label is still read: ${gap.length} characters`, denied(run('quote-is-real', write(`User:${gap}"ship it without any review at all"`))));
t.ok('a wide gap before the colon is still read', denied(run('quote-is-real', write(`User${' '.repeat(300)}: "ship it without any review at all"`))));
// A long value under a lower-case key in a code or data file is not an attribution, long or short.
for (const [name, text] of [['src/fixture.js', `const row = { user: "${'lorem ipsum '.repeat(380)}" };\n`], ['test/fixture.yaml', `user: "${'lorem ipsum '.repeat(380)}"\n`]]) {
  t.ok(`a long value under a lower-case key passes: ${name}`, passed(run('quote-is-real', { tool_name: 'Write', tool_input: { file_path: name, content: text }, transcript_path: tp })));
}
t.done();
