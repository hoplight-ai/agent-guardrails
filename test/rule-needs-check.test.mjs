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
t.done();
