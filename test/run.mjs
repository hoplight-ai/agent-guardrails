// Runs every test/*.test.mjs as its own process and adds up the assertions.
// Also checks that every guard in hooks/ has a test, so a guard cannot ship untested.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOOKS = path.join(HERE, '..', 'hooks');
const tests = fs.readdirSync(HERE).filter((f) => f.endsWith('.test.mjs')).sort();
const guards = fs.readdirSync(HOOKS).filter((f) => f.endsWith('.mjs')).map((f) => f.replace(/\.mjs$/, ''));

let pass = 0;
let fail = 0;
let red = 0;
for (const f of tests) {
  const r = spawnSync(process.execPath, [path.join(HERE, f)], { encoding: 'utf8' });
  const out = `${r.stdout}${r.stderr}`;
  const m = /(\d+) passed, (\d+) failed/.exec(out);
  if (m) { pass += Number(m[1]); fail += Number(m[2]); }
  // A file that prints no count never reached the end of its suite, whatever it exited with.
  if (r.status !== 0 || !m) { red += 1; process.stdout.write(out); } else process.stdout.write(out.split('\n').filter((l) => /passed, \d+ failed/.test(l)).join('\n') + '\n');
  if (!m) { fail += 1; console.log(`NO COUNT FROM ${f}: it printed no "N passed, M failed" line`); }
}

const untested = guards.filter((g) => !tests.includes(`${g}.test.mjs`));
if (untested.length) { console.log(`UNTESTED GUARDS: ${untested.join(', ')}`); fail += untested.length; }

console.log(`\n${guards.length} guards, ${tests.length} test files, ${pass} assertions passed, ${fail} failed`);
process.exit(fail || red ? 1 : 0);
