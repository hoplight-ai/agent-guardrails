import fs from 'node:fs';
import path from 'node:path';
import { suite, run, withConfig, TMP } from './helpers.mjs';

const t = suite('check-switched-on');
const P = path.join(TMP, 'proj');
const H = path.join(TMP, 'home');
const hooks = path.join(P, '.claude', 'hooks');
fs.mkdirSync(hooks, { recursive: true });
fs.mkdirSync(path.join(H, '.claude'), { recursive: true });
fs.writeFileSync(path.join(hooks, 'wired.mjs'), "import { x } from './lib.mjs';\n");
fs.writeFileSync(path.join(hooks, 'lib.mjs'), 'export const x = 1;\n');
fs.writeFileSync(path.join(hooks, 'forgotten.mjs'), '// built, never wired\n');
fs.writeFileSync(path.join(hooks, 'old.mjs'), '// retired\n');
fs.writeFileSync(path.join(hooks, 'wired.test.mjs'), '// a test\n');
fs.writeFileSync(path.join(hooks, 'home-wired.sh'), '# wired at home\n');
fs.writeFileSync(path.join(P, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/wired.mjs"' }] }] } }));
fs.writeFileSync(path.join(H, '.claude', 'settings.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'bash ~/x/.claude/hooks/home-wired.sh' }] }] } }));

const env = (retired = [{ file: 'old.mjs', retired: '2026-01-02', why: 'replaced by wired.mjs' }]) => ({ CLAUDE_PROJECT_DIR: P, GUARDRAILS_HOME: H, ...withConfig({ checkDirs: [hooks], retired }) });
const out = (e) => run('check-switched-on', { session_id: 'x' }, e).stdout;

const o = out(env());
t.ok('a forgotten guard is named', /forgotten\.mjs/.test(o));
t.ok('a wired guard is not named', !/wired\.mjs,|wired\.mjs\./.test(o.replace('home-wired', '')));
t.ok('a library a wired guard imports is not named', !/lib\.mjs/.test(o));
t.ok('a retired guard with date and reason is not named', !/old\.mjs/.test(o));
t.ok('a test file is not a guard', !/wired\.test/.test(o));
t.ok('a guard wired in the home settings is not named', !/home-wired/.test(o));
t.ok('retired with no reason still counts as off', /old\.mjs/.test(out(env([{ file: 'old.mjs', retired: '2026-01-02', why: '' }]))));
t.ok('retired with no date still counts as off', /old\.mjs/.test(out(env([{ file: 'old.mjs', why: 'gone' }]))));
fs.unlinkSync(path.join(hooks, 'forgotten.mjs'));
t.ok('nothing to report says nothing', out(env()) === '');

// This package's own folder: every shipped guard is wired in the example settings.
const example = fs.readFileSync(new URL('../examples/settings.json', import.meta.url), 'utf8');
const shipped = fs.readdirSync(new URL('../hooks/', import.meta.url)).filter((f) => f.endsWith('.mjs'));
const unwired = shipped.filter((f) => !example.includes(`/hooks/${f}`));
t.ok('every shipped guard is wired in the example settings', unwired.length === 0, `not wired: ${unwired.join(', ')}`);
t.done();
