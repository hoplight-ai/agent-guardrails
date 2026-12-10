#!/usr/bin/env node
// rulebook-lock: PreToolUse on Write, Edit, MultiEdit, NotebookEdit and Bash.
//
// WHAT IT STOPS: an agent changing the files that govern agents: the harness settings, the guards
// themselves, the project instruction files, and this package's config. A guard an agent can edit
// is a guard the agent it stops can switch off in an ordinary commit.
//
// THE UNLOCK: a person types the rulebook phrase (config `rulebookPhrase`) as a message of its own
// in this session. With no phrase configured, the protected files cannot be changed by an agent at
// all; a person edits them by hand.
//
// WHAT IT READS IN A SHELL COMMAND: a protected path, or a folder holding one, named together with
// something that writes: a redirect, tee, cp, mv, install, ln, rm, chmod, truncate, dd, patch, rsync,
// touch, sed -i, perl -i or -e, code handed to node, python or ruby on the command line or in a
// here-document, and the git verbs that rewrite files. Paths are resolved from where the command
// stands, including after a `cd`, with $CLAUDE_PROJECT_DIR, $HOME, $PWD and a leading ~ expanded and
// quotes and backslashes inside a name spliced out (`.clau"de"`), and compared without regard to
// letter case. A protected path under any folder (`/elsewhere/.claude/settings.json`) counts too. A
// wildcard given to cp, mv, rm and the like counts when it names a protected file on disk
// (`.claude/settings.js*`, `*.md` beside CLAUDE.md). git's own options before the verb
// (`git -C . checkout`) are read through, and find with -delete or -exec counts as a write. A commit
// or pull-request message is not read, unless it is double-quoted and holds $( , ${ or a backtick,
// which the shell runs.
//
// BROADER THAN EXACT: a command that writes nothing passes, even when it names a protected file (cat,
// grep, head). A command that writes anything while naming a protected path is refused, even when the
// write lands elsewhere (`echo "see CLAUDE.md" > notes.txt`). The phrase unlocks it.
//
// NOT SEEN: it reads the command as typed. A script file that writes a protected path, run by name,
// a path built from pieces at run time, a variable other than those above, or a wildcard handed to a
// redirect or an interpreter is not seen.
//
// PROTECTED BY DEFAULT (config `protectedPaths`, globs relative to the project):
//   .claude/settings.json, .claude/settings.local.json, .claude/hooks/**, .claude/guardrails.json,
//   **/CLAUDE.md, and the folder this guard itself runs from.
//
// FAILS CLOSED on a protected write whose transcript cannot be read.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readInput, readText, typedPhrase, config, deny, log, runGuard, projectDir } from './lib/io.mjs';
import { relToProject, matchesAny, holdsAny, pathWords, globRe } from './lib/paths.mjs';
import { gitRe, stripMessages } from './lib/shell.mjs';

const HOOKS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PROTECTED = ['.claude/settings.json', '.claude/settings.local.json', '.claude/hooks/**', '.claude/guardrails.json', '**/CLAUDE.md', 'CLAUDE.md'];

const WRITES = new RegExp([
  /(^|[^<>&\d])>>?(?!&)/.source,
  /\btee\b/.source,
  /(^|[\s;&|(])(cp|mv|install|ln|rm|rmdir|chmod|chown|truncate|unlink|dd|patch|rsync|touch)\s/.source,
  /\bsed\b[^|;&]*\s-[a-zA-Z]*i/.source,
  /\bsed\b[^|;&]*--in-place/.source,
  /\bperl\b[^|;&]*\s-[a-zA-Z]*[ie]/.source,
  /\b(node|deno|bun)\b[^|;&]*\s(-e|-p|--eval|--print)\b/.source,
  /\b(python3?|ruby)\b[^|;&]*\s-[ce]\b/.source,
  /\b(python3?|ruby|node|perl|deno|bun|bash|sh|zsh)\b[^|;&\n]*(<<|\s-(?=\s|$))/.source,
  gitRe(String.raw`(checkout|restore|apply|am|stash|reset|mv|rm)\b`).source,
  /\bfind\b[^|;&]*\s-(delete|exec|execdir|ok|okdir|fprint|fls)\b/.source,
].join('|'));

// Paths are compared without regard to letter case: on a default macOS or Windows disk,
// `.claude/Settings.json` is the same file as `.claude/settings.json`.
function isProtected(p, base, project, globs) {
  if (!p) return false;
  const abs = path.resolve(base, String(p));
  const rel = relToProject(abs, project);
  if (!rel) return false;
  if (matchesAny(rel, globs, { caseless: true })) return true;
  const a = abs.toLowerCase();
  const h = HOOKS_DIR.toLowerCase();
  return a === h || a.startsWith(h + path.sep);
}

/** The command with the variables an agent names a project by expanded, and empty quotes (`.clau""de`) spliced out. */
function expand(cmd, project, cwd) {
  const home = process.env.HOME || '';
  return cmd
    .replace(/\$\{?CLAUDE_PROJECT_DIR\}?/g, project)
    .replace(/\$\{?PWD\}?/g, cwd)
    .replace(/\$\{?HOME\}?/g, home)
    .replace(/(^|[\s=:'"(])~(?=\/|\s|$)/g, `$1${home}`)
    .replace(/(""|'')+(?=[\w./-])/g, '');
}

// The writers that take their targets as arguments, where a wildcard can name a protected file.
const MOVES = /(^|[\s;&|(])(cp|mv|install|ln|rm|rmdir|chmod|chown|truncate|unlink|rsync|touch|tee)\s|\bsed\b[^|;&]*\s-[a-zA-Z]*i|--in-place/;

/**
 * True when a wildcard path (`.claude/settings.js*`, `*.md` beside CLAUDE.md) names a protected file.
 * A wildcard in the last part is matched against what is on disk in that folder, so `rm -rf dist/*`
 * passes unless dist holds a protected file. A folder that does not exist, or a wildcard in a folder
 * part, is matched against the protected paths as written.
 */
function wildcardReaches(abs, project, globs) {
  const dir = path.dirname(abs);
  const base = path.basename(abs);
  if (!/[*?[]/.test(dir)) {
    let entries = null;
    try { entries = fs.readdirSync(dir); } catch { entries = null; }
    if (entries) {
      const re = globRe(base, 'i');
      return entries.some((e) => {
        if (!re.test(e)) return false;
        const rel = relToProject(path.join(dir, e), project);
        return matchesAny(rel, globs, { caseless: true }) || holdsAny(rel, globs, { caseless: true }) || isProtected(e, dir, project, globs);
      });
    }
  }
  const word = globRe(relToProject(abs, project), 'i');
  return globs.some((gl) => !/[*?]/.test(gl) && word.test(gl));
}

/** Every folder a shell command may be standing in when it writes: where it started, and each `cd` or `pushd` target. */
function standingIn(cmd, start) {
  const dirs = [start];
  let here = start;
  for (const seg of String(cmd).split(/&&|\|\||[;|\n]/)) {
    const m = seg.trim().match(/^(?:cd|pushd)\s+("[^"]*"|'[^']*'|\S+)/);
    if (!m) continue;
    here = path.resolve(here, m[1].replace(/^["']|["']$/g, '').replace(/^~(?=\/|$)/, process.env.HOME || '~'));
    dirs.push(here);
  }
  return dirs;
}

export function target(input, project, globs) {
  const tool = String(input?.tool_name ?? '');
  const ti = input?.tool_input ?? {};
  const cwd = input?.cwd || project;
  if (/^(Write|Edit|MultiEdit)$/.test(tool)) return isProtected(ti.file_path, cwd, project, globs) ? String(ti.file_path) : null;
  if (tool === 'NotebookEdit') return isProtected(ti.notebook_path, cwd, project, globs) ? String(ti.notebook_path) : null;
  if (tool === 'Bash') {
    // A commit or pull-request message describes; it does not write.
    const cmd = expand(stripMessages(String(ti.command ?? '')), project, cwd);
    if (!WRITES.test(cmd)) return null;
    const dirs = standingIn(cmd, cwd);
    // The folder a `cd` names is where the command stands, not what it writes.
    const acted = cmd.replace(/(^|&&|\|\||[;|\n])\s*(?:cd|pushd)\s+("[^"]*"|'[^']*'|\S+)/g, '$1');
    const anywhere = globs.map((gl) => (gl.startsWith('**/') ? gl : `**/${gl}`));
    // To the shell, .clau"de, .clau'de' and .clau\de all name .claude: read the words with every quote
    // and backslash removed too.
    const words = new Set([...pathWords(acted), ...pathWords(acted.replace(/["'\\]/g, ''))]);
    const moves = MOVES.test(cmd);
    for (const w of words) {
      if (w.includes('/') && matchesAny(w.replace(/\\/g, '/'), anywhere, { caseless: true })) return w;
      for (const d of dirs) {
        const rel = relToProject(path.resolve(d, w), project);
        if (isProtected(w, d, project, globs) || holdsAny(rel, globs, { caseless: true })) return w;
        if (moves && /[*?[]/.test(w) && wildcardReaches(path.resolve(d, w), project, globs)) return w;
      }
    }
    // Standing inside a protected folder (`cd .claude/hooks`), any write may land on a protected file.
    const inside = dirs.find((d) => d !== cwd && (matchesAny(`${relToProject(d, project)}/x`, globs, { caseless: true }) || isProtected('x', d, project, globs)));
    return inside ? relToProject(inside, project) : null;
  }
  return null;
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input) return;
  const cfg = config(input, { rulebookPhrase: '', protectedPaths: DEFAULT_PROTECTED });
  const hit = target(input, projectDir(input), cfg.protectedPaths);
  if (!hit) return;
  const phrase = process.env.GUARDRAILS_RULEBOOK_PHRASE || cfg.rulebookPhrase;
  const transcript = input.transcript_path ? readText(input.transcript_path) : null;
  if (phrase && transcript && typedPhrase(transcript, phrase)) return;
  const reason = phrase
    ? `Refused: ${hit} governs how agents behave, and changing it needs "${phrase}" typed by a person as a message of its own in this session. Describe the change in your reply and stop.`
    : `Refused: ${hit} governs how agents behave, and no rulebook phrase is configured, so an agent cannot change it. Describe the change in your reply; a person makes it.`;
  log('rulebook-lock', 'deny', reason, input);
  deny(reason);
});
