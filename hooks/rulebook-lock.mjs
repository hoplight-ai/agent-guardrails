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
// WHAT IT READS IN A SHELL COMMAND: a protected path named together with something that writes:
// a redirect, tee, cp, mv, install, ln, rm, chmod, truncate, sed -i, perl -i, git checkout or git
// restore. Reading a protected file (cat, grep, head) passes.
//
// PROTECTED BY DEFAULT (config `protectedPaths`, globs relative to the project):
//   .claude/settings.json, .claude/settings.local.json, .claude/hooks/**, .claude/guardrails.json,
//   **/CLAUDE.md, and the folder this guard itself runs from.
//
// FAILS CLOSED on a protected write whose transcript cannot be read.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readInput, readText, typedPhrase, config, deny, log, runGuard, projectDir } from './lib/io.mjs';
import { relToProject, matchesAny, pathWords } from './lib/paths.mjs';

const HOOKS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PROTECTED = ['.claude/settings.json', '.claude/settings.local.json', '.claude/hooks/**', '.claude/guardrails.json', '**/CLAUDE.md', 'CLAUDE.md'];

const WRITES = /(^|[^<>&\d])>>?(?!&)|\btee\b|(^|[\s;&|(])(cp|mv|install|ln|rm|chmod|chown|truncate|unlink)\s|\bsed\b[^|;&]*\s-i|\bperl\b[^|;&]*\s-i|\bgit\s+(checkout|restore)\b/;

function isProtected(p, project, globs) {
  const rel = relToProject(p, project);
  if (!rel) return false;
  if (matchesAny(rel, globs)) return true;
  const abs = path.resolve(project, String(p));
  return abs === HOOKS_DIR || abs.startsWith(HOOKS_DIR + path.sep);
}

export function target(input, project, globs) {
  const tool = String(input?.tool_name ?? '');
  const ti = input?.tool_input ?? {};
  if (/^(Write|Edit|MultiEdit)$/.test(tool)) return isProtected(ti.file_path, project, globs) ? String(ti.file_path) : null;
  if (tool === 'NotebookEdit') return isProtected(ti.notebook_path, project, globs) ? String(ti.notebook_path) : null;
  if (tool === 'Bash') {
    const cmd = String(ti.command ?? '');
    if (!WRITES.test(cmd)) return null;
    const hit = pathWords(cmd).find((w) => /[/.]/.test(w) && isProtected(w, input?.cwd || project, globs));
    return hit ?? null;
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
