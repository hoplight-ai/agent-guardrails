#!/usr/bin/env node
// check-switched-on: SessionStart.
//
// WHAT IT DOES: at the start of every session, names any guard that sits in a hooks folder and is
// neither switched on (named in a command a settings file runs on a hook event the harness knows, or
// imported by a guard that is) nor
// retired on purpose (listed in config `retired` with a date and a reason). The session is told to
// switch it on or retire it before other work.
//
// WHY: in the workspace this came from, two checks (the repeated-reply check and the check that
// refuses rule-prose) were built and then left switched off for 73 days, while the person raised the
// two failures they catch 35 times. Nothing counted a check that was built and never turned on.
//
// FOLDERS READ: this package's own hooks folder and the project's `.claude/hooks`, or config
// `checkDirs`. Settings read: the project's `.claude/settings.json` and `settings.local.json`, and
// the home folder's `.claude/settings.json`. A settings file that is not valid JSON switches nothing on.
//
// WHAT IT DOES NOT SEE: a guard named in a command that never runs it (after a `#`, behind a matcher
// that fits no tool). A hook event added to the harness after this list was written: a guard wired
// only there is named until the list has it. Guards are matched by file name, not folder, so wiring one copy counts for a
// copy of the same name elsewhere. Imports are read in JavaScript only: a shell or Python file that a
// wired guard loads is still named, and can be retired with a reason.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readInput, config, answer, runGuard, projectDir } from './lib/io.mjs';

const HOOKS = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const isGuard = (f) => /\.(mjs|cjs|js|sh|py)$/.test(f) && !/\.(test|replay)\.(mjs|cjs|js|sh|py)$/.test(f);
const IMPORT = /(?:from\s+|(?:import|require)\s*\(\s*|^[ \t]*import\s+)['"]\.\/([^'"]+)['"]/gm;

// The events the harness runs hooks on. A guard under any other key (a misspelt event, one renamed to
// park it) runs never, so it is not switched on.
const EVENTS = new Set(['SessionStart', 'Setup', 'UserPromptSubmit', 'UserPromptExpansion', 'PreSkillShellCommand', 'PreToolUse', 'PermissionRequest', 'PermissionDenied', 'PostToolUse', 'PostToolUseFailure', 'PostToolBatch', 'Notification', 'MessageDisplay', 'SubagentStart', 'SubagentStop', 'TaskCreated', 'TaskCompleted', 'Stop', 'StopFailure', 'Interrupt', 'TeammateIdle', 'InstructionsLoaded', 'ConfigChange', 'CwdChanged', 'DirectoryAdded', 'FileChanged', 'WorktreeCreate', 'WorktreeRemove', 'PreCompact', 'PostCompact', 'PreModelSwitch', 'PostModelSwitch', 'Elicitation', 'ElicitationResult', 'SessionEnd']);

/** The commands one settings file runs: its hooks, status line and file suggestion. One per line. */
export function wiredCommands(text) {
  let s;
  try { s = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return ''; }
  const hooks = Object.entries(s?.hooks ?? {}).filter(([event]) => EVENTS.has(event)).flatMap(([, groups]) => groups).flatMap((g) => g?.hooks ?? []);
  return [...hooks, s?.statusLine, s?.fileSuggestion].flatMap((h) => [h?.command, h?.args].flat()).filter((c) => typeof c === 'string').join('\n');
}

/** Whether `commands` holds this file name whole: spend.mjs is not in my-spend.mjs or spend.mjs.bak. */
const named = (commands, f) => new RegExp(`(^|[\\\\/\\s"'])${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.-])`, 'm').test(commands);

export function unaccounted(dirs, commands, retired) {
  const ok = new Set((Array.isArray(retired) ? retired : []).filter((r) => r?.file && /^\d{4}-\d{2}-\d{2}$/.test(String(r.retired ?? '')) && String(r.why ?? '').trim()).map((r) => r.file));
  const out = [];
  for (const dir of dirs) {
    let files = [];
    try { files = fs.readdirSync(dir).filter(isGuard); } catch { continue; }
    const on = new Set(files.filter((f) => named(commands, f)));
    for (let grew = true; grew;) {
      grew = false;
      for (const f of [...on]) {
        for (const m of read(path.join(dir, f)).replace(/^[ \t]*\/\/.*$/gm, '').matchAll(IMPORT)) {
          const dep = [m[1], `${m[1]}.js`].find((d) => files.includes(d));
          if (dep && !on.has(dep)) { on.add(dep); grew = true; }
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
  const commands = [path.join(project, '.claude', 'settings.json'), path.join(project, '.claude', 'settings.local.json'), path.join(home, '.claude', 'settings.json')].map(read).map(wiredCommands).join('\n');
  const off = unaccounted(cfg.checkDirs.map((d) => path.resolve(project, d)), commands, cfg.retired);
  if (!off.length) return;
  answer(`GUARD BUILT AND NOT SWITCHED ON: ${off.join(', ')}. Each sits in a hooks folder, is wired in no settings file, and is not retired with a date and a reason. `
    + 'Before other work, tell the person which ones and what each stops, and ask whether to switch it on or retire it with a reason. A guard that is built and off stops nothing.\n');
});
