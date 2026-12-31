// Red proof: a test suite that still passes when its guard does nothing proves nothing.
// This copies the repository to a temp folder, removes every answer each guard gives (refuse, ask,
// send back, hold a note, print), runs the whole suite against the muted copy, and fails unless
// every suite goes red.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dst = fs.mkdtempSync(path.join(os.tmpdir(), 'guardrails-red-'));
fs.cpSync(ROOT, dst, { recursive: true, filter: (p) => path.relative(ROOT, p).split(path.sep)[0] !== '.git' });
for (const f of fs.readdirSync(path.join(dst, 'hooks'))) {
  if (!f.endsWith('.mjs')) continue;
  const p = path.join(dst, 'hooks', f);
  const s = fs.readFileSync(p, 'utf8')
    .replace(/^\s*(deny|ask|block|holdNote|note)\(.*\);\s*$/gm, '')
    .replace(/process\.stdout\.write\(|\banswer\(/g, 'void (');
  fs.writeFileSync(p, s);
}
const files = fs.readdirSync(path.join(dst, 'test')).filter((f) => f.endsWith('.test.mjs')).length;
const r = spawnSync(process.execPath, [path.join(dst, 'test', 'run.mjs')], { encoding: 'utf8' });
fs.rmSync(dst, { recursive: true, force: true });
const suites = [...r.stdout.matchAll(/^([\w-]+): (\d+) passed, (\d+) failed$/gm)];
const green = suites.filter((m) => m[3] === '0').map((m) => m[1]);
const failed = suites.reduce((n, m) => n + Number(m[3]), 0);
console.log(`red proof: ${suites.length - green.length} of ${suites.length} suites go red with their guard muted (${failed} assertions fail)`);
// A suite that printed no count is not known to have gone red: it may have said nothing at all.
if (suites.length !== files) { console.log(`ONLY ${suites.length} OF ${files} TEST FILES REPORTED A COUNT WITH THE GUARDS MUTED`); process.exit(1); }
if (green.length || !suites.length) { console.log(`STILL GREEN WITH THE GUARD MUTED: ${green.join(', ') || 'no suites ran'}`); process.exit(1); }
