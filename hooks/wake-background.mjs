#!/usr/bin/env node
// wake-background: PreToolUse on Bash.
//
// WHAT IT STOPS: the main session starting a wait loop in the background: a sleep, a while or until
// loop, watch, tail -f, a CI or deploy watcher. Helper agents are never judged.
//
// WHY: every background job wakes its session once when it ends, and every wake re-reads the whole
// conversation. Counted in one working day of the session this came from: 130 background launches,
// 136 turns nobody typed, re-reading about thirty times what the person's own eleven messages cost.
// A wait belongs in the foreground with a timeout, or inside a helper that waits and reports once.
//
// CONFIG: `backgroundAllow`, regular expressions (as strings) for commands that may run in the
// background anyway (for example the one command that lands and closes a piece of work).
//
// WHAT IT READS: only the words the shell would run. Quoted text, comments and here-documents count
// when they are handed to a shell (`bash -c "..."`, eval, ssh, su) and are skipped otherwise. A loop that
// reads its input (`while read line`) is not a wait.
//
// WHAT IT DOES NOT SEE: a wait inside a script file or another language, and `xargs sleep`.
// An unquoted wait-for or wait-on anywhere in the command counts as one, even in a search.

import { readInput, config, regexOf, deny, log, runGuard, isHelper } from './lib/io.mjs';
import { parseShell } from './lib/shell.mjs';

// Matched against the output of `run`: one command a line, one space between words.
export const WAITS = [
  ['a sleep', /(^|\s|\/bin\/)sleep\s+(\.?\d|\$|infinity\b)/],
  ['a polling loop', /(^|\s)(until|while(?!\s+((IFS=\S*|"")\s+)?read\b))\s/],
  ['a CI or deploy watcher', /\bgh\s[^\n]{0,200}?\brun\s+watch\b|(^|\s)--watch(?![\w-])(?!(=|\s)(false|0)\b)|\bwait-on\b|\bwait-for\b/],
  // yarn watch, cargo watch and npm run watch are a project's own dev watchers.
  ['watch', /(^|\s|\/bin\/)(?<!\b(yarn|pnpm|cargo|run)\s)watch\s/],
  ['a followed log', /\btail\s([^\n]{0,200}?\s)?(-[\dbcqrvz]*[fF][\dbcqrvznF]*|--follow(=\w+)?)(?=\s|$)/],
];

const SHELL = /^(?:.*\/)?(?:(?:ba|z|da|k)?sh|ssh|su|eval)$/;

/** The words a command runs, one command a line, with quoted text left out unless a shell is handed it. */
export function run(cmd, depth = 0) {
  const src = String(cmd);
  const lines = [];
  for (const c of parseShell(src)) {
    const shell = depth < 5 ? c.words.findIndex((w) => SHELL.test(w.text)) : -1;
    lines.push(c.words.map((w, i) => {
      if (shell >= 0 && i > shell && /\s/.test(w.text)) {
        if (/(^|\/)(ssh|eval)$/.test(c.words[shell].text) || /^-[a-z]*c[a-z]*$/.test(c.words[i - 1].text)) return `\n${run(w.text, depth + 1)}\n`;
      }
      if (w.subs.length) return '$()'; // what it runs is a command of its own in this list
      // A quoted word is text, unless it is the program, a path, a number or a variable.
      const quoted = /["']/.test(src.slice(w.start, w.end));
      return quoted && (/\s/.test(w.text) || (i > 0 && !/^([\d.$/]|infinity$)/.test(w.text))) ? '""' : w.text;
    }).join(' '));
    if (shell >= 0) for (const h of c.heredocs) lines.push(run(src.slice(h.start, h.end), depth + 1));
  }
  return lines.join('\n');
}

export function verdict(input, cfg) {
  if (input?.tool_name !== 'Bash' || input?.tool_input?.run_in_background !== true) return null;
  if (isHelper(input)) return null;
  const cmd = String(input.tool_input.command ?? '');
  if (cfg.backgroundAllow.some((s) => regexOf(s)?.test(cmd))) return null;
  const text = run(cmd);
  const hit = WAITS.find(([, re]) => re.test(text));
  if (!hit) return null;
  return `Refused: ${hit[0]} in the background wakes this session when it ends, and each wake re-reads the whole conversation. `
    + 'Run it in the foreground with a timeout, or hand the wait to one helper that reports back once.';
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input) return;
  const reason = verdict(input, config(input, { backgroundAllow: [] }));
  if (!reason) return;
  log('wake-background', 'deny', reason, input);
  deny(reason);
});
