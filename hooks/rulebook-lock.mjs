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
// touch, sed -i, perl -i or -e, code handed to node, python or ruby on the command line, and the git
// verbs that rewrite files. Paths are resolved from where the command stands, including after a
// `cd`, and compared without regard to letter case. A command that only reads a protected file
// (cat, grep, head) passes. It reads the command as typed: a script file that writes a protected
// path, run by name, is not seen.
//
// PROTECTED BY DEFAULT (config `protectedPaths`, globs relative to the project):
//   .claude/settings.json, .claude/settings.local.json, .claude/hooks/**, .claude/guardrails.json,
//   **/CLAUDE.md, and the folder this guard itself runs from.
//
// FAILS CLOSED on a protected write whose transcript cannot be read.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readInput, readText, typedPhrase, config, deny, log, runGuard, projectDir } from './lib/io.mjs';
import { relToProject, matchesAny, holdsAny, pathWords } from './lib/paths.mjs';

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
  /\bgit\s+(checkout|restore|apply|am|stash|reset)\b/.source,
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
    const cmd = String(ti.command ?? '');
    if (!WRITES.test(cmd)) return null;
    const dirs = standingIn(cmd, cwd);
    // The folder a `cd` names is where the command stands, not what it writes.
    const acted = cmd.replace(/(^|&&|\|\||[;|\n])\s*(?:cd|pushd)\s+("[^"]*"|'[^']*'|\S+)/g, '$1');
    for (const w of pathWords(acted)) {
      for (const d of dirs) {
        const rel = relToProject(path.resolve(d, w), project);
        if (isProtected(w, d, project, globs) || holdsAny(rel, globs, { caseless: true })) return w;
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
