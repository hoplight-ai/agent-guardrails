// Proof for the two scripts that judge every other test: run.mjs and red-proof.mjs.
// A test file that reports no count must not read as green, and a suite that says nothing once its
// guard is muted must not read as red. This builds a small copy of the layout in a temp folder, with
// one made-up guard per case, and runs the real run.mjs and red-proof.mjs over it.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) pass += 1;
  else { fail += 1; console.log(`FAIL  harness: ${name}${detail ? `\n      ${detail}` : ''}`); }
};

const GUARD = "const block = (reason) => process.stdout.write(JSON.stringify({ decision: 'block', reason }));\nblock('no');\n";
const SUITE = (name) => `import { suite, run, blocked } from './helpers.mjs';\nconst t = suite('${name}');\nt.ok('refuses', blocked(run('${name}', {})));\nt.done();\n`;

/** A copy of the harness with a working guard `alpha`, plus the guards and test files given. */
function layout(tests) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'guardrails-harness-'));
  fs.mkdirSync(path.join(root, 'hooks'));
  fs.mkdirSync(path.join(root, 'test'));
  for (const f of ['run.mjs', 'red-proof.mjs', 'helpers.mjs']) fs.copyFileSync(path.join(HERE, f), path.join(root, 'test', f));
  for (const [name, text] of Object.entries({ alpha: SUITE('alpha'), ...tests })) {
    fs.writeFileSync(path.join(root, 'hooks', `${name}.mjs`), GUARD);
    fs.writeFileSync(path.join(root, 'test', `${name}.test.mjs`), text);
  }
  return root;
}

function runIn(root, script) {
  const r = spawnSync(process.execPath, [path.join(root, 'test', script)], { encoding: 'utf8', timeout: 120000 });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

function check(tests, verdicts) {
  const root = layout(tests);
  for (const [script, judge] of Object.entries(verdicts)) judge(runIn(root, script));
  fs.rmSync(root, { recursive: true, force: true });
}

check({}, {
  'run.mjs': (r) => ok('a layout where every suite reports is green', r.status === 0, r.out),
  'red-proof.mjs': (r) => ok('a layout where every suite goes red passes the red proof', r.status === 0, r.out),
});

check({ beta: '' }, {
  'run.mjs': (r) => {
    ok('an empty test file is not green', r.status !== 0, r.out);
    ok('an empty test file is named', /beta\.test\.mjs/.test(r.out), r.out);
  },
});

check({ beta: "import { suite } from './helpers.mjs';\nconst t = suite('beta');\nt.ok('never true', false);\n" }, {
  'run.mjs': (r) => {
    ok('a suite that never reports its count is not green', r.status !== 0, r.out);
    ok('its failing assertion is shown', /FAIL {2}beta: never true/.test(r.out), r.out);
  },
});

// Says nothing and exits 0 once its guard is muted: the case the red proof exists to catch.
check({ beta: "import { suite, run, blocked } from './helpers.mjs';\nconst t = suite('beta');\nconst r = run('beta', {});\nif (!blocked(r)) process.exit(0);\nt.ok('refuses', true);\nt.done();\n" }, {
  'run.mjs': (r) => ok('that suite is green while its guard answers', r.status === 0, r.out),
  'red-proof.mjs': (r) => ok('a suite that says nothing with its guard muted fails the red proof', r.status !== 0, r.out),
});

console.log(`harness proof: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
