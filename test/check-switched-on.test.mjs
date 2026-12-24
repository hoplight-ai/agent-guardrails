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

// Each row is a fresh project: the files in its hooks folder, its settings, and what must be named.
const CMD = 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/spend.mjs"';
const wire = (command, more = {}) => ({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command, ...more }] }] } });
const one = { 'spend.mjs': '' };
let n = 0;
function named(files, settings, cfg = {}) {
  n += 1;
  const proj = path.join(TMP, `row${n}`);
  const dir = path.join(proj, '.claude', 'hooks');
  fs.mkdirSync(dir, { recursive: true });
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), text);
  const texts = Array.isArray(settings) ? settings : [settings];
  ['settings.json', 'settings.local.json'].forEach((f, i) => {
    if (texts[i] !== undefined) fs.writeFileSync(path.join(proj, '.claude', f), typeof texts[i] === 'string' ? texts[i] : JSON.stringify(texts[i]));
  });
  const r = run('check-switched-on', { session_id: 'x' }, { CLAUDE_PROJECT_DIR: proj, GUARDRAILS_HOME: path.join(TMP, 'nobody'), ...withConfig({ checkDirs: [dir], ...cfg }) });
  return /SWITCHED ON: (.*?)\. Each/.exec(r.stdout)?.[1] ?? '';
}
const BAD_JSON = JSON.stringify(wire(CMD)).replace(/\}$/, ',}');
for (const [name, files, settings, want, cfg] of [
  ['a permission rule that names a guard does not switch it on', one, { permissions: { allow: ['Bash(node .claude/hooks/spend.mjs:*)'], deny: ['Edit(./.claude/hooks/spend.mjs)'] } }, 'spend.mjs'],
  ['a guard parked under another key is off', one, { _disabledHooks: wire(CMD).hooks }, 'spend.mjs'],
  ['a settings file that does not parse wires nothing', one, BAD_JSON, 'spend.mjs'],
  ['one bad settings file does not hide the other', one, [BAD_JSON, wire(CMD)], ''],
  ['a settings file with a byte order mark is read', one, `\uFEFF${JSON.stringify(wire(CMD))}`, ''],
  ['a wired backup copy does not count', one, wire('node .claude/hooks/spend.mjs.bak'), 'spend.mjs'],
  ['a longer name does not count: my-spend.mjs', one, wire('node .claude/hooks/my-spend.mjs'), 'spend.mjs'],
  ['a longer name does not count: log.jsonl', { 'log.js': '' }, wire('tee /tmp/x/log.jsonl'), 'log.js'],
  ['a name after cd counts', one, wire('cd .claude/hooks && node spend.mjs --flag'), ''],
  ['a name in args counts', one, wire('node', { args: ['.claude/hooks/spend.mjs'] }), ''],
  ['a status line script is on', { 'line.sh': '' }, { statusLine: { type: 'command', command: '.claude/hooks/line.sh' } }, ''],
  ['a file suggestion script is on', { 'files.sh': '' }, { fileSuggestion: { type: 'command', command: '.claude/hooks/files.sh' } }, ''],
  ['a .cjs guard is a guard', { 'spend.cjs': '' }, {}, 'spend.cjs'],
  ['a .ts source is not read as a guard', { 'spend.ts': '' }, {}, ''],
  ['required files are on', { 'spend.mjs': "const a = require('./a.cjs');\nconst b = require('./b');\n", 'a.cjs': '', 'b.js': '' }, wire(CMD), ''],
  ['a file imported for its effect is on', { 'spend.mjs': "import './a.mjs';\n", 'a.mjs': '' }, wire(CMD), ''],
  ['a comment that names another guard does not switch it on', { 'spend.mjs': "// import './a.mjs'; or require('./a.mjs')\n", 'a.mjs': '' }, wire(CMD), 'a.mjs'],
  ['tests in any language are not guards', { 'a.test.js': '', 'a.test.cjs': '', 'a.test.py': '', 'a.replay.sh': '', 'test-runner.mjs': '' }, {}, 'test-runner.mjs'],
  ['a relative folder is read from the project', one, {}, 'spend.mjs', { checkDirs: ['.claude/hooks'] }],
  ['one folder as plain text is read', one, {}, 'spend.mjs', { checkDirs: '.claude/hooks' }],
  ['a retired entry that is not a list does not silence the check', one, {}, 'spend.mjs', { retired: { file: 'old.mjs' } }],
  ['an empty retired entry is skipped', { ...one, 'old.mjs': '' }, {}, 'spend.mjs', { retired: [null, { file: 'old.mjs', retired: '2026-01-02', why: 'replaced' }] }],
]) {
  const got = named(files, settings, cfg);
  t.ok(name, got === want, `named "${got}", wanted "${want}"`);
}

// This package's own folder: every shipped guard is wired in the example settings.
const example = fs.readFileSync(new URL('../examples/settings.json', import.meta.url), 'utf8');
const shipped = fs.readdirSync(new URL('../hooks/', import.meta.url)).filter((f) => f.endsWith('.mjs'));
const unwired = shipped.filter((f) => !example.includes(`/hooks/${f}`));
t.ok('every shipped guard is wired in the example settings', unwired.length === 0, `not wired: ${unwired.join(', ')}`);

// A guard under a key that is no hook event never runs, so it is not switched on.
for (const key of ['_disabled_PreToolUse', 'PreToolUses', 'pretooluse', 'PreToolUse.off']) {
  const P2 = path.join(TMP, `proj-${key.replace(/\W/g, '')}`);
  fs.mkdirSync(path.join(P2, '.claude', 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(P2, '.claude', 'hooks', 'parked.mjs'), '// built\n');
  fs.writeFileSync(path.join(P2, '.claude', 'settings.json'), JSON.stringify({ hooks: { [key]: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node .claude/hooks/parked.mjs' }] }] } }));
  const said = run('check-switched-on', { session_id: 'x' }, { CLAUDE_PROJECT_DIR: P2, GUARDRAILS_HOME: H, ...withConfig({ checkDirs: [path.join(P2, '.claude', 'hooks')] }) }).stdout;
  t.ok(`a guard wired under ${key} is named as off`, /parked\.mjs/.test(said));
}
{
  const P3 = path.join(TMP, 'proj-events');
  fs.mkdirSync(path.join(P3, '.claude', 'hooks'), { recursive: true });
  const events = ['PostToolUseFailure', 'SubagentStart', 'SessionEnd', 'PreCompact'];
  for (const e of events) fs.writeFileSync(path.join(P3, '.claude', 'hooks', `${e}.mjs`), '// built\n');
  fs.writeFileSync(path.join(P3, '.claude', 'settings.json'), JSON.stringify({ hooks: Object.fromEntries(events.map((e) => [e, [{ hooks: [{ type: 'command', command: `node .claude/hooks/${e}.mjs` }] }]])) }));
  t.ok('a guard wired under a real event other than the common ones counts as on', run('check-switched-on', { session_id: 'x' }, { CLAUDE_PROJECT_DIR: P3, GUARDRAILS_HOME: H, ...withConfig({ checkDirs: [path.join(P3, '.claude', 'hooks')] }) }).stdout === '');
}
t.done();
