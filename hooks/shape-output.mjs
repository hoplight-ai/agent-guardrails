#!/usr/bin/env node
// shape-output: PostToolUse on Bash.
//
// WHAT IT DOES: when a command prints more than the threshold (config `shapeLines`, default 200
// lines), the session keeps the first 40 lines, the last 60, and every line in between that looks
// like an error, plus one line saying where the full output was saved. Nothing is lost: the whole
// output is written to a file the session can open.
//
// WHY: every tool result stays in the conversation and is re-sent on every later step. One long log
// read early in a long session is paid for again on every step after it. Most of a long output is
// never looked at; the head, the tail and the errors are.
//
// FAILS OPEN: anything unexpected leaves the output exactly as it was.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readInput, config, runGuard } from './lib/io.mjs';

const ERROR = /\b(error|failed|failure|fatal|exception|traceback|panic|denied|not found)\b/i;

export function shape(text, { limit = 200, head = 40, tail = 60 } = {}) {
  const lines = String(text).split('\n');
  if (lines.length <= limit) return null;
  const middle = lines.slice(head, lines.length - tail);
  const errors = middle.filter((l) => ERROR.test(l)).slice(0, 40);
  return { lines, kept: [...lines.slice(0, head), ...(errors.length ? ['[error lines from the middle:]', ...errors] : []), '[...]', ...lines.slice(-tail)], errors: errors.length };
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input || input.tool_name !== 'Bash') return;
  const resp = input.tool_response;
  if (!resp || typeof resp.stdout !== 'string') return;
  const cfg = config(input, { shapeLines: 200 });
  const s = shape(resp.stdout, { limit: cfg.shapeLines });
  if (!s) return;
  const dir = path.join(process.env.GUARDRAILS_STATE || path.join(os.tmpdir(), 'agent-guardrails'), 'outputs');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${String(input.session_id || 'none').replace(/[^\w-]/g, '_')}-${Date.now()}.txt`);
  fs.writeFileSync(file, resp.stdout);
  const stdout = `${s.kept.join('\n')}\n[shaped: kept 40 head, 60 tail and ${s.errors} error lines of ${s.lines.length}; full output: ${file}]`;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: { ...resp, stdout } } }));
});
