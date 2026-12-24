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
// file that does not exist (a folder and the file itself do not count), is refused. A file that reads
// as a record (what happened, what was measured) passes.
//
// WHY: a rule written as prose changes nothing while the agent that wrote it believes it did
// something. Counted in the workspace this came from: 187 saved notes, 124 of them ordering future
// sessions about, and not one naming what made the order true. The same orders kept being broken.
//
// HOW A RULE IS RECOGNISED: a fixed list of markers, read clause by clause, with no model call. A
// flat word list ("never", "always", "must") refused most plain records, because a measurement note
// says "the key never worked" as readily as a rule says "never do this". The markers count only
// where the clause gives an order, so "never reached" and "always saw" are read as the past, but
// "Secrets: never committed" and "All commits always signed" (a short list of verbs) as orders. Fenced
// code blocks and quoted lines are never read. Between the two `---` lines only real frontmatter is
// left unread: a `key:` line and what stands under it. Any other line there is read like the body.
//
// WHAT IT GETS WRONG: a few plain records still read as orders ("the session cannot be resumed",
// "Status: never merged", "Always slow on big accounts", "Never worked on staging" at the start of a line). A code block made
// by indenting is read like any other text.
//
// WHAT IT DOES NOT SEE: a rule written as the value of a frontmatter key (`description: never ...`),
// because an ordinary description reads like one.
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

export const DEFAULT_RULE_FILES = ['**/CLAUDE.md', '**/CLAUDE.local.md', '**/AGENTS.md', '**/.claude/rules/**/*.md', '**/.claude/agents/**/*.md', '**/.claude/commands/**/*.md'];
const MEMORY_NOTE = /\/\.claude\/projects\/[^/]+\/memory\/[^/]+\.md$/;

const ACTORS = 'agent|agents|helper|helpers|session|sessions|assistant|model|reply|replies|answer|answers|report|reports|note|notes|commit|commits|script|scripts|you|we';
export const MARKERS = [
  ['an order to never, always or not do something', /^(?:[\s>*_#\d.)+-]|\[[ x]\])*(never|always|do not|don'?t|refuse|avoid)\b/i],
  ['someone told what they must do', new RegExp(`\\b(every|each|no|any|a|an|the|this|all)\\s+(?:\\w+\\s+)?(${ACTORS})\\b[^.;:]{0,60}\\b(must(?!\\s+have\\b)|never|always|may not|cannot|shall|is forbidden|are forbidden)\\b`, 'i')],
  ['you or we, told what to do', /\b(you|we)\s+(must(?!\s+have\b)|never|always|may not|shall|do not|don'?t)\b/i],
  ['must not or may not', /\bmust not\b|\bmay not\b/i],
  ['banned or forbidden', /\b(is|are)\s+(banned|forbidden|off limits|not allowed)\b/i],
  ['before doing anything', /\bbefore (any|doing|writing|starting|shipping|merging|pushing)\b/i],
];

// "never" or "always" straight before a past verb tells what happened. At the start of a sentence only
// verbs that cannot be read as an order count ("Never got", not "Never committed secrets, please").
const PAST = /(?<!\b(?:is|are|be)\s)\b(?:(?:[Nn]ever|[Aa]lways)(?=\s+(?:got|ran|saw|was|were|had|did|made)\b)|(?:never|always)(?=\s+(?!embed\b|shed\b)\w*[^\We]ed\b))/g;
// The same words are an order when a clause opens with them, or with "all commits" and the like before them.
const POLICY = /^(?:[\s>*_#\d.)+-]|\[[ x]\])*(?:(?:all|every|each)\s+[\w-]+\s+)?(?:never|always)\s+(?:committed|hardcoded|merged|pushed|logged|stored|copied|shared|edited|signed|reviewed)\b/i;

function clauses(line) { return line.split(/(?<=[.;:!?])\s+|(?<!\s)\s+[-–]\s+|\|/).map((s) => s.trim()).filter(Boolean); }

export function ruleMarkers(body) {
  const found = new Map();
  let fence = null;
  for (const line of String(body ?? '').split('\n')) {
    // A block closes only on a bare fence of the same character, at least as long as the one that opened it.
    const [, mark, info] = /^\s*(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (fence) { if (mark?.startsWith(fence) && !info.trim()) fence = null; continue; }
    if (mark && !(mark[0] === '`' && info.includes('`'))) { fence = mark; continue; }
    if (/^\s*>/.test(line)) continue;
    const bare = line.replace(/"[^"\n]*"|“[^“”\n]*”|`[^`\n]*`/g, ' ').replace(/\*\*|__/g, '').replace(/’/g, "'");
    for (const clause of clauses(bare)) {
      const c = POLICY.test(clause) ? clause : clause.replace(PAST, ' ');
      for (const [name, re] of MARKERS) if (!found.has(name) && re.test(c)) found.set(name, c);
    }
  }
  return [...found.entries()].map(([marker, clause]) => ({ marker, clause }));
}

export function splitFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(String(text ?? ''));
  return m ? { fm: m[1], body: String(text).slice(m[0].length) } : { fm: '', body: String(text ?? '') };
}

/**
 * The lines of a frontmatter block that are not YAML: anything but a `key:` line, and the list items,
 * indented lines and comments under one. They are text like the rest of the file, so a rule written
 * between two `---` lines is still read.
 */
export function looseLines(fm) {
  const out = [];
  let under = false;
  for (const l of String(fm ?? '').split(/\r?\n/)) {
    if (!l.trim()) continue;
    if (/^[A-Za-z_][\w.-]*[ \t]*:(?:\s|$)/.test(l)) { under = true; continue; }
    if (under && /^(?:[ \t]+\S|-[ \t]|[ \t]*#)/.test(l)) continue;
    under = false;
    out.push(l);
  }
  return out.join('\n');
}

export function enforcers(fm) {
  const value = (s) => s.replace(/(^|\s)#.*$/, '').trim();
  const lines = fm.split(/\r?\n/);
  const at = lines.findIndex((l) => /^enforced_by\s*:/.test(l));
  if (at < 0) return null;
  let names = value(lines[at].slice(lines[at].indexOf(':') + 1));
  if (!names) {
    // A YAML list, one `- name` to a line, or the name on an indented line of its own.
    const items = [];
    for (const l of lines.slice(at + 1)) {
      const item = /^(?:\s+(?:-\s+)?|-\s+)(\S.*)$/.exec(l);
      if (!item) break;
      items.push(value(item[1]));
    }
    names = items.join(',');
  }
  return names.replace(/^\[|\]$/g, '').split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
}

function newText(input) {
  const ti = input.tool_input ?? {};
  if (input.tool_name === 'Write') return String(ti.content ?? '');
  const lf = (s) => String(s ?? '').replace(/\r\n/g, '\n');
  let current = '';
  try { current = lf(fs.readFileSync(ti.file_path, 'utf8')); } catch { current = ''; }
  const old = lf(ti.old_string);
  const neu = lf(ti.new_string);
  if (old && current.includes(old)) return ti.replace_all ? current.split(old).join(neu) : current.replace(old, () => neu);
  return `${splitFrontmatter(current).fm ? `---\n${splitFrontmatter(current).fm}\n---\n` : ''}${neu}`;
}

export function watched(file, project, globs) {
  const p = String(file ?? '').replace(/\\/g, '/');
  if (!p) return false;
  // The path as the file system reads it: `memory//a.md`, `memory/./a.md` and `memory/x/../a.md` are one note.
  const abs = path.posix.resolve(String(project).replace(/\\/g, '/'), p);
  if (MEMORY_NOTE.test(abs)) return path.posix.basename(abs) !== 'MEMORY.md';
  return matchesAny(relToProject(p, project), globs);
}

/** A check is a file that exists and is not the very file that carries the rule. */
function isCheck(name, file, project) {
  const p = path.resolve(project, name);
  try { return p !== path.resolve(project, file) && fs.statSync(p).isFile(); } catch { return false; }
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
    const missing = named.filter((n) => !isCheck(n, file, project));
    if (!missing.length) return null;
    return `Refused: this file names ${missing.join(', ')} under enforced_by, and ${missing.length === 1 ? 'that is not another file that exists' : 'those are not other files that exist'}. Name the check that really makes this true.`;
  }
  if (named) return 'Refused: enforced_by is present and empty. An empty declaration is a claim that failed. Name the check, or remove the line.';
  const markers = ruleMarkers(`${looseLines(fm)}\n${body}`);
  if (!markers.length) return null;
  return `Refused: this reads as a rule for future agents and does not say what makes it true.\n${markers.slice(0, 4).map((m) => `  ${m.marker}: "${m.clause.slice(0, 100)}"`).join('\n')}\n`
    + 'Either build the check (a hook, a test, a step that refuses) and name it on an enforced_by line in the frontmatter, or rewrite the text as a record of what happened. Prose alone will not change what the next agent does.';
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input) return;
  if (typeof input.cwd !== 'string') delete input.cwd; // a crash here would let the call through
  const cfg = config(input, { ruleFiles: DEFAULT_RULE_FILES });
  const reason = verdict(input, cfg);
  if (!reason) return;
  log('rule-needs-check', 'deny', reason, input);
  deny(reason);
});
