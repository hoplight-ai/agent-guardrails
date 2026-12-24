#!/usr/bin/env node
// builder-scope: PreToolUse on Agent and Task, and on Write, Edit, MultiEdit and NotebookEdit.
//
// WHAT IT DOES, in two halves:
//   1. Before a helper starts: its prompt either declares it read-only (the marker line, default
//      `READ-ONLY:`, held true by readonly-agent) or carries a `Touches:` line naming the files or
//      globs it may change. A helper with neither is refused. A helper that only reads files does not
//      need a scope; a helper that writes and never said where is the one that collides with another.
//   2. While the helper runs: a file write outside the globs on its own `Touches:` line is refused.
//      The scope it declared is the scope it gets.
//
// WHAT A SCOPE LINE MAY HOLD: files and globs, relative to the project or absolute, separated by
// commas, semicolons or spaces, with one level of braces (`src/{a,b}.js`). A folder is read as
// everything in it when it is written with a slash (`src/`, `src/login`). A bare word such as `src` is
// not, because a word in a sentence would open a folder. With nothing after the label, the bulleted
// or numbered list under it is the scope. Braces that stand for more than 1000 names are no scope.
//
// WHY: two agents in two copies of a repository can still rewrite the same file, and nothing notices
// until the merge. Declaring scope before the start is what lets a router prove two helpers disjoint
// (see the sibling project, Pandora's Router); holding the helper to it is this file.
//
// CONFIG: `touchesLabel` (default `Touches:`), `readOnlyMarker` (default `READ-ONLY:`),
// `scopeExempt` (agent types that never need a scope, for example a test runner).
//
// WHAT IT DOES NOT SEE: a write made through the shell. Comparing a helper's changed files with its
// scope after it finishes is the sibling project's job.
//
// FAILS OPEN on half 2 when the helper's own transcript (which opens with its prompt) cannot be found
// beside the parent's: the write passes, because half 1 already refused any writing helper started
// without a scope. The read-only guard fails closed in the same case, because there a missed marker
// would let a declared reader write.

import path from 'node:path';
import { readInput, readText, records, typedText, config, deny, log, runGuard, isHelper, helperTranscriptPath, projectDir } from './lib/io.mjs';
import { relToProject, matchesAny } from './lib/paths.mjs';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const BRACES = /\{([^{}]*,[^{}]*)\}/;
const MOST_NAMES = 1000;

/** `src/{a,b}.js` as `src/a.js` and `src/b.js`, null when that is too many. Braces with no comma in them are part of a name. */
function expand(glob) {
  if ((glob.match(/\{[^{}]*,/g) ?? []).length > Math.log2(MOST_NAMES)) return null;
  let out = [glob];
  while (out.some((g) => BRACES.test(g))) {
    if (out.reduce((n, g) => n + (BRACES.exec(g)?.[1].split(',').length ?? 1), 0) > MOST_NAMES) return null;
    out = out.flatMap((g) => {
      const m = BRACES.exec(g);
      return m ? m[1].split(',').map((part) => g.slice(0, m.index) + part.trim() + g.slice(m.index + m[0].length)) : [g];
    });
  }
  return out;
}

/** The globs on a prompt's Touches line, [] when the line is there and empty or stands for too many, null when absent. */
export function touches(prompt, label) {
  const text = String(prompt ?? '');
  const m = new RegExp(`^[^\\S\\r\\n]*${esc(label)}([^\\r\\n]*)`, 'mi').exec(text);
  if (!m) return null;
  let scope = m[1];
  if (!scope.trim()) {
    const list = [];
    for (const line of text.slice(m.index + m[0].length).trimStart().split(/\r?\n/)) {
      const item = /^\s*(?:[-*+•]|\d+[.)])\s+(.*)/.exec(line);
      if (!item) break;
      list.push(item[1]);
    }
    scope = list.join(' ');
  }
  // Commas inside braces do not end a name. Punctuation around a name is not part of it.
  const names = (scope.match(/(?:\{[^{}]*\}|[^,;\s])+/g) ?? []).map(expand);
  if (names.includes(null)) return [];
  return names.flat()
    .map((s) => s.replace(/^[`'"]+/, '').replace(/(?<![`'".:;])[`'".:;]+$/, '').replace(/^\.\//, '')).filter(Boolean);
}

/** Whether a declared entry covers a file: `rel` is its path in the project, `abs` its full path. */
function covers(entry, rel, abs) {
  const p = entry.startsWith('/') ? abs : rel;
  if (matchesAny(p, [entry])) return true;
  const folder = entry.replace(/(?<!\/)\/+$/, '');
  return entry.includes('/') && !/[*?]/.test(entry) && folder !== '' && !folder.endsWith('/') && p.startsWith(`${folder}/`);
}

export function startVerdict(ti, cfg) {
  const type = String(ti?.subagent_type ?? 'general-purpose');
  if ((cfg.scopeExempt ?? []).includes(type)) return null;
  const prompt = String(ti?.prompt ?? '');
  if (new RegExp(`^[^\\S\\r\\n]*${esc(cfg.readOnlyMarker)}`, 'm').test(prompt)) return null;
  const globs = touches(prompt, cfg.touchesLabel);
  if (globs && globs.length) return null;
  return `Refused: this helper may write files and its prompt does not say which. Add a line "${cfg.touchesLabel} <files or globs it may change>" (or the label with a list of them under it, each on a line opening with "- "), or a line "${cfg.readOnlyMarker} writes no file" if it only reads.`;
}

export function writeVerdict(input, transcriptText, cfg) {
  if (!isHelper(input) || transcriptText === null) return null;
  const first = records(transcriptText).find((d) => d.type === 'user');
  const globs = first ? touches(typedText(first), cfg.touchesLabel) : null;
  if (!globs) return null;
  const ti = input.tool_input ?? {};
  const file = ti.file_path ?? ti.notebook_path;
  if (!file) return null;
  const rel = relToProject(file, projectDir(input));
  const abs = path.posix.resolve(projectDir(input).replace(/\\/g, '/'), rel);
  if (globs.some((g) => covers(g, rel, abs))) return null;
  return `Refused: ${rel} is outside this helper's declared scope (${globs.slice(0, 50).join(', ')}${globs.length > 50 ? ', ...' : ''}). Report the change that is needed there instead of making it.`;
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input) return;
  if (typeof input.cwd !== 'string') delete input.cwd; // a crash here would let the call through
  const cfg = config(input, { touchesLabel: 'Touches:', readOnlyMarker: 'READ-ONLY:', scopeExempt: [] });
  const tool = String(input.tool_name ?? '');
  let reason = null;
  if (tool === 'Agent' || tool === 'Task') reason = startVerdict(input.tool_input, cfg);
  else if (/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(tool)) {
    // The helper's own transcript opens with its task prompt; the parent's would show the person's first message.
    const own = isHelper(input) ? helperTranscriptPath(input) : null;
    reason = writeVerdict(input, own ? readText(own) : null, cfg);
  }
  if (!reason) return;
  log('builder-scope', 'deny', reason, input);
  deny(reason);
});
