import fs from 'node:fs';
import path from 'node:path';
import { suite, run, denied, passed, withConfig, TMP } from './helpers.mjs';

const t = suite('rule-needs-check');
fs.mkdirSync(path.join(TMP, 'hooks'), { recursive: true });
fs.writeFileSync(path.join(TMP, 'hooks', 'no-push.mjs'), '// a check\n');
const write = (rel, content) => ({ tool_name: 'Write', tool_input: { file_path: path.join(TMP, rel), content }, cwd: TMP });

const RULES = [
  'Never push to main without a review.',
  '- Always run the tests first.',
  'Every agent must write a report.',
  'You must ask before deleting anything.',
  'Agents may not edit the settings file.',
  'Force pushes are forbidden.',
  'Before shipping, run the linter.',
];
for (const r of RULES) t.ok(`a rule in prose is refused: ${r}`, denied(run('rule-needs-check', write('CLAUDE.md', `# Notes\n\n${r}\n`))));

const RECORDS = [
  'The key never worked on the staging server.',
  'On March 3 the deploy took 4 minutes.',
  'The export is always slow on accounts over 10,000 rows.',
  'The agents must have raced on the same file.',
  '```\nnever run this\n```',
  '> Never do this, said the old guide.',
];
for (const r of RECORDS) t.ok(`a record passes: ${r.split('\n')[0]}`, passed(run('rule-needs-check', write('CLAUDE.md', `# Notes\n\n${r}\n`))));

t.ok('a rule naming an existing check passes', passed(run('rule-needs-check', write('CLAUDE.md', '---\nenforced_by: hooks/no-push.mjs\n---\nNever push to main.\n'))));
t.ok('a rule naming a missing check is refused', denied(run('rule-needs-check', write('CLAUDE.md', '---\nenforced_by: hooks/imaginary.mjs\n---\nNever push to main.\n'))));
t.ok('an empty enforced_by is refused', denied(run('rule-needs-check', write('CLAUDE.md', '---\nenforced_by:\n---\nNever push to main.\n'))));
t.ok('a nested instruction file is watched', denied(run('rule-needs-check', write('app/CLAUDE.md', 'Never push.\n'))));
t.ok('a path-scoped rule is watched', denied(run('rule-needs-check', write('.claude/rules/db.md', 'You must never drop a table.\n'))));
t.ok('a memory note is watched', denied(run('rule-needs-check', { tool_name: 'Write', tool_input: { file_path: '/home/x/.claude/projects/p/memory/style.md', content: 'Always answer in one line.\n' }, cwd: TMP })));
t.ok('the memory index is not', passed(run('rule-needs-check', { tool_name: 'Write', tool_input: { file_path: '/home/x/.claude/projects/p/memory/MEMORY.md', content: 'Always answer in one line.\n' }, cwd: TMP })));
t.ok('ordinary files are not watched', passed(run('rule-needs-check', write('docs/guide.md', 'Never push to main.\n'))));

fs.writeFileSync(path.join(TMP, 'CLAUDE.md'), '---\nenforced_by: hooks/no-push.mjs\n---\nNever push to main.\n');
t.ok('an Edit keeps the file\'s declaration', passed(run('rule-needs-check', { tool_name: 'Edit', tool_input: { file_path: path.join(TMP, 'CLAUDE.md'), old_string: 'Never push to main.', new_string: 'Never push to main or release.' }, cwd: TMP })));
fs.writeFileSync(path.join(TMP, 'CLAUDE.md'), '# Notes\n\nThe build took 4 minutes.\n');
t.ok('an Edit that adds a rule is refused', denied(run('rule-needs-check', { tool_name: 'Edit', tool_input: { file_path: path.join(TMP, 'CLAUDE.md'), old_string: 'The build took 4 minutes.', new_string: 'Always build twice.' }, cwd: TMP })));
t.ok('a configured list replaces the default', passed(run('rule-needs-check', write('CLAUDE.md', 'Never push.\n'), withConfig({ ruleFiles: ['policy/*.md'] }))));
const claude = (content) => run('rule-needs-check', write('CLAUDE.md', content));
const MARKED = ['Do **not** push to main.', 'You **must** run the tests.', '**You** must run the tests.', 'Agents **must** **not** push.', 'Don’t push to main.', 'You don’t push to main.'];
for (const r of MARKED) t.ok(`bold and curly apostrophes do not hide a rule: ${r}`, denied(claude(`# N\n\n${r}\n`)));
for (const r of ['+ Never push to main.', '- [ ] Never push to main.', '  * [x] Always run the tests.']) t.ok(`a rule in any list form is refused: ${r}`, denied(claude(`${r}\n`)));

const PAST = ['Never got a reply from the server.', 'The agent never replied to the second ping.', 'A script never ran on Tuesday.', 'Tried three times; never worked.', 'Result: never reached the queue.',
  'We always saw a 500 after the restart.', 'The commit never made it to the remote.', 'The key **never** worked.', '- [x] Shipped the export.'];
for (const r of PAST) t.ok(`what happened passes: ${r}`, passed(claude(`# Notes\n\n${r}\n`)));
const STILL = ['Never proceed without approval.', 'Every commit is always signed.', 'Always embed the logo.', 'Never seed the live database.', 'Never committed secrets, please.', 'An agent never exceeds its scope.', '- Setup\n\n    Never push to main.'];
for (const r of STILL) t.ok(`an order that looks like the past is refused: ${JSON.stringify(r)}`, denied(claude(`${r}\n`)));
for (const r of ['- Secrets: never committed', '- Commits: always signed, never amended', '- API keys: never hardcoded, always read from the environment', '| Production data | never copied to a laptop |', '- never merged without review', 'All commits always signed.']) {
  t.ok(`an order written with a past form is refused: ${r}`, denied(claude(`# Rules\n\n${r}\n`)));
}
for (const r of ['- The agent never committed the cache.', '- Queue: never drained.', 'The commit was never merged into the release.']) t.ok(`a record beside those passes: ${r}`, passed(claude(`# Notes\n\n${r}\n`)));

fs.writeFileSync(path.join(TMP, 'hooks', 'b.mjs'), '// a check\n');
fs.symlinkSync(path.join(TMP, 'hooks', 'b.mjs'), path.join(TMP, 'hooks', 'link.mjs'));
const named = (fm) => claude(`---\n${fm}\n---\nNever push to main.\n`);
for (const n of ['.', 'hooks', '/', 'CLAUDE.md']) t.ok(`a folder or the file itself is not a check: ${n}`, denied(named(`enforced_by: ${n}`)));
const DECLARED = ['enforced_by:\n  - hooks/no-push.mjs\n  - "hooks/b.mjs"', 'enforced_by:\n- hooks/no-push.mjs\ndescription: x', 'enforced_by: hooks/no-push.mjs  # the push guard', 'enforced_by: ["hooks/no-push.mjs", hooks/b.mjs]',
  'enforced_by:\n  hooks/no-push.mjs', 'enforced_by: hooks/link.mjs', `enforced_by: ${path.join(TMP, 'hooks', 'b.mjs')}`];
for (const fm of DECLARED) t.ok(`a declaration in valid YAML passes: ${JSON.stringify(fm.replace(TMP, ''))}`, passed(named(fm)));
for (const fm of ['enforced_by:\n  - hooks/no-push.mjs\n  - hooks/ghost.mjs', 'enforced_by:\ndescription: x', 'enforced_by: # later']) t.ok(`a declaration that names no real check is refused: ${JSON.stringify(fm)}`, denied(named(fm)));

const FENCES = ['```npm test``` runs the tests.', '~~~\n```\nx\n~~~', '````md\n```\nx\n````', '```js title\nx\n```'];
for (const f of FENCES) t.ok(`a rule after this is read: ${JSON.stringify(f)}`, denied(claude(`${f}\n\nNever push to main.\n`)));
t.ok('a rule inside a longer fence is not read', passed(claude('````\n```\nx\n```\nNever push to main.\n````\n')));

const edit = (before, old_string, new_string) => {
  fs.writeFileSync(path.join(TMP, 'CLAUDE.md'), before);
  return run('rule-needs-check', { tool_name: 'Edit', tool_input: { file_path: path.join(TMP, 'CLAUDE.md'), old_string, new_string }, cwd: TMP });
};
t.ok('a dollar sign in an Edit is plain text', denied(edit('Log line: ready.\n', 'ready.', 'Run it at the `$`. Never push to `main`.')));
const CRLF = '---\r\nenforced_by: hooks/no-push.mjs\r\n---\r\nNever push.\r\n';
t.ok('an Edit across Windows line ends is applied', denied(edit(CRLF, 'enforced_by: hooks/no-push.mjs\n---', 'enforced_by: hooks/ghost.mjs\n---')));
t.ok('a good Edit across Windows line ends passes', passed(edit(CRLF, 'enforced_by: hooks/no-push.mjs\n---', 'enforced_by: hooks/b.mjs\n---')));

for (const f of ['/Users/sample/.claude/agents/reviewer.md', '/Users/sample/.claude/rules/r.md', 'app/.claude/commands/ship.md', 'CLAUDE.local.md']) {
  t.ok(`watched: ${f}`, denied(run('rule-needs-check', { tool_name: 'Write', tool_input: { file_path: path.resolve(TMP, f), content: 'Never push.\n' }, cwd: TMP })));
}
for (const f of ['docs/claude.md', 'docs/agents.md']) t.ok(`not watched: ${f}`, passed(run('rule-needs-check', write(f, 'Never push.\n'))));
for (const v of ['CLAUDE.md', null]) t.ok(`ruleFiles as ${JSON.stringify(v)} still watches`, denied(run('rule-needs-check', write('CLAUDE.md', 'Never push.\n'), withConfig({ ruleFiles: v }))));
t.ok('a cwd that is not text does not switch the guard off', denied(run('rule-needs-check', { ...write('CLAUDE.md', 'Never push.\n'), cwd: 5 }, { CLAUDE_PROJECT_DIR: undefined })));
{
  const began = Date.now();
  claude(`x${' '.repeat(100000)}y\n`);
  t.ok('a long run of spaces is read quickly', Date.now() - began < 2000);
}

// A refusal longer than a pipe holds must still arrive whole.
t.ok('a refusal that names 200 KB of enforcer still arrives', denied(run('rule-needs-check', write('.claude/rules/long.md', `---\nenforced_by: ${'x'.repeat(200000)}\n---\nNever push to main without a review.\n`))));

// A rule between two --- lines is still a rule; only the values of real frontmatter keys are left unread.
for (const content of ['---\nNever push to main without a review.\nAlways run the tests first.\n---\nThe build took 4 minutes.\n', '---\n\nNever push to main without a review.\n\n---\n', '---\n- Never push to main without a review.\n---\nNotes.\n', '---\n# Never push to main without a review.\nname: x\n---\nNotes.\n']) {
  t.ok(`a rule written between two --- lines is refused: ${JSON.stringify(content).slice(0, 40)}`, denied(run('rule-needs-check', write('CLAUDE.md', content))));
}
for (const content of ['---\nname: reviewer\ndescription: Use this agent when you must review code before a merge.\n---\nReviewed 12 changes last week.\n', '---\nname: reviewer\ndescription: >\n  Use this agent when you must review code\n  before a merge.\ntools:\n  - Read\n---\nReviewed 12 changes last week.\n']) {
  t.ok(`ordinary frontmatter values are not read as rules: ${JSON.stringify(content).slice(15, 55)}`, passed(run('rule-needs-check', write('.claude/agents/reviewer.md', content))));
}

// One note, however its path is spelled.
for (const p of ['memory//style.md', 'memory/./style.md', 'memory/x/../style.md']) {
  t.ok(`a memory note is watched however its path is spelled: ${p}`, denied(run('rule-needs-check', { tool_name: 'Write', tool_input: { file_path: `/home/sample/.claude/projects/p/${p}`, content: 'Always answer in one line.\n' }, cwd: TMP })));
}
t.ok('the memory index is still exempt', passed(run('rule-needs-check', { tool_name: 'Write', tool_input: { file_path: '/home/sample/.claude/projects/p/memory/./MEMORY.md', content: 'Always answer in one line.\n' }, cwd: TMP })));

{
  const began = Date.now();
  run('rule-needs-check', write('CLAUDE.md', `Never push to main without a review.\n${'“'.repeat(160000)}\n`));
  t.ok('160 KB of opening quotation marks is judged in time', Date.now() - began < 3000, `${Date.now() - began} ms`);
}
t.done();
