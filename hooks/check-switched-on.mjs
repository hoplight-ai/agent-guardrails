#!/usr/bin/env node
// check-switched-on: SessionStart.
//
// WHAT IT DOES: at the start of every session, names any guard that sits in a hooks folder and is
// neither switched on (named in a settings file, or imported by a guard that is) nor retired on
// purpose (listed in config `retired` with a date and a reason). The session is told to switch it on
// or retire it before other work.
//
// WHY: in the workspace this came from, two checks (the repeated-reply check and the check that
// refuses rule-prose) were built and then left switched off for 73 days, while the person raised the
// two failures they catch 35 times. Nothing counted a check that was built and never turned on.
//
// FOLDERS READ: this package's own hooks folder and the project's `.claude/hooks`, or config
// `checkDirs`. Settings read: the project's `.claude/settings.json` and `settings.local.json`, and
// the home folder's `.claude/settings.json`.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readInput, config, runGuard, projectDir } from './lib/io.mjs';

const HOOKS = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const isGuard = (f) => /\.(mjs|js|sh|py)$/.test(f) && !/\.(test|replay)\.mjs$/.test(f);

export function unaccounted(dirs, settingsText, retired) {
  const ok = new Set((retired ?? []).filter((r) => r?.file && /^\d{4}-\d{2}-\d{2}$/.test(String(r.retired ?? '')) && String(r.why ?? '').trim()).map((r) => r.file));
  const out = [];
  for (const dir of dirs) {
    let files = [];
    try { files = fs.readdirSync(dir).filter(isGuard); } catch { continue; }
    const on = new Set(files.filter((f) => settingsText.includes(`/${f}`) || settingsText.includes(`\\${f}`)));
    for (let grew = true; grew;) {
      grew = false;
      for (const f of [...on]) {
        for (const m of read(path.join(dir, f)).matchAll(/from\s+['"]\.\/([^'"]+)['"]|import\s*\(\s*['"]\.\/([^'"]+)['"]/g)) {
          const dep = m[1] || m[2];
          if (files.includes(dep) && !on.has(dep)) { on.add(dep); grew = true; }
        }
      }
    }
    out.push(...files.filter((f) => !on.has(f) && !ok.has(f)));
  }
  return [...new Set(out)].sort();
}

runGuard(import.meta.url, () => {
  const input = readInput() ?? {};
  const project = projectDir(input);
  const cfg = config(input, { checkDirs: [HOOKS, path.join(project, '.claude', 'hooks')], retired: [] });
  const home = process.env.GUARDRAILS_HOME || os.homedir();
  const settings = [path.join(project, '.claude', 'settings.json'), path.join(project, '.claude', 'settings.local.json'), path.join(home, '.claude', 'settings.json')].map(read).join('\n');
  const off = unaccounted(cfg.checkDirs, settings, cfg.retired);
  if (!off.length) return;
  process.stdout.write(`GUARD BUILT AND NOT SWITCHED ON: ${off.join(', ')}. Each sits in a hooks folder, is wired in no settings file, and is not retired with a date and a reason. `
    + 'Before other work, tell the person which ones and what each stops, and ask whether to switch it on or retire it with a reason. A guard that is built and off stops nothing.\n');
});
