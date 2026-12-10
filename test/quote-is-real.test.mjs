import { suite, run, transcript, user, asst, meta, denied, passed, withConfig } from './helpers.mjs';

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
t.ok('configured labels are read', denied(run('quote-is-real', write('Owner, 2026-02-01: "invented words go here"'), withConfig({ quoteLabels: ['Owner'] }))));
t.ok('an unreadable transcript is refused', denied(run('quote-is-real', { tool_name: 'Write', tool_input: { content: 'User: "make the export faster"' }, transcript_path: '/nonexistent.jsonl' })));
t.done();
