#!/usr/bin/env node
// rule-needs-check: PreToolUse on Write and Edit.
//
// WHAT IT CHECKS: a file that tells future agents what they may and may not do (an instruction
// file, a path-scoped rule, an agent definition, a saved command or a memory note) names the check
// that makes it true, and that check exists. A rule is declared in the file's frontmatter:
//     ---
//     enforced_by: hooks/irreversible.mjs, test/irreversible.test.mjs
//     ---
// A watched file whose text reads as a rule and has no such line, an empty one, or one naming a
// file that does not exist, is refused. A file that reads as a record (what happened, what was
// measured) passes.
//
// WHY: a rule written as prose changes nothing while the agent that wrote it believes it did
// something. Counted in the workspace this came from: 187 saved notes, 124 of them ordering future
// sessions about, and not one naming what made the order true. The same orders kept being broken.
//
// HOW A RULE IS RECOGNISED: a fixed list of markers, read clause by clause, with no model call. A
// flat word list ("never", "always", "must") refused most plain records, because a measurement note
// says "the key never worked" as readily as a rule says "never do this". The markers count only
// where the clause gives an order. Code blocks and quoted lines are never read.
//
// WHAT IT DOES NOT DO: it proves the named check exists. It does not read the check or know whether
// it enforces anything.
//
// CONFIG: `ruleFiles`, globs relative to the project, replacing the default list. Memory notes under
// the home folder's `.claude/projects/*/memory/` are always watched; their index, MEMORY.md, is not.

import fs from 'node:fs';
import path from 'node:path';
import { readInput, config, deny, log, runGuard, projectDir } from './lib/io.mjs';
import { relToProject, matchesAny } from './lib/paths.mjs';

export const DEFAULT_RULE_FILES = ['CLAUDE.md', '**/CLAUDE.md', '.claude/rules/**/*.md', '.claude/agents/**/*.md', '.claude/commands/**/*.md', 'AGENTS.md', '**/AGENTS.md'];
const MEMORY_NOTE = /\/\.claude\/projects\/[^/]+\/memory\/[^/]+\.md$/;

const ACTORS = 'agent|agents|helper|helpers|session|sessions|assistant|model|reply|replies|answer|answers|report|reports|note|notes|commit|commits|script|scripts|you|we';
export const MARKERS = [
  ['an order to never, always or not do something', /^[\s>*_#\d.)-]*(never|always|do not|don'?t|refuse|avoid)\b/i],
  ['someone told what they must do', new RegExp(`\\b(every|each|no|any|a|an|the|this|all)\\s+(?:\\w+\\s+)?(${ACTORS})\\b[^.;:]{0,60}\\b(must(?!\\s+have\\b)|never|always|may not|cannot|shall|is forbidden|are forbidden)\\b`, 'i')],
  ['you or we, told what to do', /\b(you|we)\s+(must(?!\s+have\b)|never|always|may not|shall|do not|don'?t)\b/i],
  ['must not or may not', /\bmust not\b|\bmay not\b/i],
  ['banned or forbidden', /\b(is|are)\s+(banned|forbidden|off limits|not allowed)\b/i],
  ['before doing anything', /\bbefore (any|doing|writing|starting|shipping|merging|pushing)\b/i],
];

function clauses(line) { return line.split(/(?<=[.;:!?])\s+|\s+[-–]\s+|\|/).map((s) => s.trim()).filter(Boolean); }

export function ruleMarkers(body) {
  const found = new Map();
  let fenced = false;
  for (const line of String(body ?? '').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue; }
    if (fenced || /^\s*>/.test(line)) continue;
    const bare = line.replace(/"[^"\n]*"|“[^”\n]*”|`[^`\n]*`/g, ' ');
    for (const c of clauses(bare)) for (const [name, re] of MARKERS) if (!found.has(name) && re.test(c)) found.set(name, c);
  }
  return [...found.entries()].map(([marker, clause]) => ({ marker, clause }));
}

export function splitFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(String(text ?? ''));
  return m ? { fm: m[1], body: String(text).slice(m[0].length) } : { fm: '', body: String(text ?? '') };
}

export function enforcers(fm) {
  const m = /^enforced_by\s*:\s*(.*)$/m.exec(fm);
  if (!m) return null;
  return m[1].replace(/^\[|\]$/g, '').split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
}

function newText(input) {
  const ti = input.tool_input ?? {};
  if (input.tool_name === 'Write') return String(ti.content ?? '');
  let current = '';
  try { current = fs.readFileSync(ti.file_path, 'utf8'); } catch { current = ''; }
  const old = String(ti.old_string ?? '');
  const neu = String(ti.new_string ?? '');
  if (old && current.includes(old)) return ti.replace_all ? current.split(old).join(neu) : current.replace(old, neu);
  return `${splitFrontmatter(current).fm ? `---\n${splitFrontmatter(current).fm}\n---\n` : ''}${neu}`;
}

export function watched(file, project, globs) {
  const p = String(file ?? '').replace(/\\/g, '/');
  if (!p) return false;
  if (MEMORY_NOTE.test(p)) return path.basename(p) !== 'MEMORY.md';
  return matchesAny(relToProject(p, project), globs);
}

export function verdict(input, cfg) {
  const tool = String(input?.tool_name ?? '');
  if (tool !== 'Write' && tool !== 'Edit') return null;
  const file = input.tool_input?.file_path;
  const project = projectDir(input);
  if (!watched(file, project, cfg.ruleFiles)) return null;
  const { fm, body } = splitFrontmatter(newText(input));
  const named = enforcers(fm);
  if (named && named.length) {
    const missing = named.filter((n) => !fs.existsSync(path.resolve(project, n)));
    if (!missing.length) return null;
    return `Refused: this file names ${missing.join(', ')} under enforced_by, and ${missing.length === 1 ? 'that file does' : 'those files do'} not exist. Name the check that really makes this true.`;
  }
  if (named) return 'Refused: enforced_by is present and empty. An empty declaration is a claim that failed. Name the check, or remove the line.';
  const markers = ruleMarkers(body);
  if (!markers.length) return null;
  return `Refused: this reads as a rule for future agents and does not say what makes it true.\n${markers.slice(0, 4).map((m) => `  ${m.marker}: "${m.clause.slice(0, 100)}"`).join('\n')}\n`
    + 'Either build the check (a hook, a test, a step that refuses) and name it on an enforced_by line in the frontmatter, or rewrite the text as a record of what happened. Prose alone will not change what the next agent does.';
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input) return;
  const cfg = config(input, { ruleFiles: DEFAULT_RULE_FILES });
  const reason = verdict(input, cfg);
  if (!reason) return;
  log('rule-needs-check', 'deny', reason, input);
  deny(reason);
});
