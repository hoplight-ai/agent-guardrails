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

import { readInput, config, deny, log, runGuard, isHelper } from './lib/io.mjs';

export const WAITS = [
  ['a sleep', /(^|[\s;&|(])sleep\s+\d/],
  ['a polling loop', /(^|[\s;&|(])(while|until)\s/],
  ['watch', /(^|[\s;&|(])watch\s/],
  ['a followed log', /\btail\s+(-\w*f|--follow)\b/],
  ['a CI or deploy watcher', /\bgh\s+(run|pr\s+checks)\s+[^\n]*--watch\b|\bgh\s+run\s+watch\b|--watch\b|\bwait-on\b|\bwait-for\b/],
];

export function verdict(input, cfg) {
  if (input?.tool_name !== 'Bash' || input?.tool_input?.run_in_background !== true) return null;
  if (isHelper(input)) return null;
  const cmd = String(input.tool_input.command ?? '');
  if ((cfg.backgroundAllow ?? []).some((s) => new RegExp(s).test(cmd))) return null;
  const hit = WAITS.find(([, re]) => re.test(cmd));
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
