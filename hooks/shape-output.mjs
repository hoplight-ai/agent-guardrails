#!/usr/bin/env node
// shape-output: PostToolUse on Bash.
//
// WHAT IT DOES: when a command prints more than the threshold (config `shapeLines`, default 200
// lines), the session keeps the first 40 lines, the last 60, and up to 40 lines in between that look
// like errors, plus one line saying where the full output was saved. Nothing is lost: the whole
// output is in a file the session can open. When the harness has already cut the output and kept the
// whole of it in a file, that file is what is shaped and named.
//
// WHY: every tool result stays in the conversation and is re-sent on every later step. One long log
// read early in a long session is paid for again on every step after it. Most of a long output is
// never looked at; the head, the tail and the errors are.
//
// WHAT IT DOES NOT SEE: a command that exits with an error. The harness sends those to a different
// event, so their long output stays as it was.
//
// FAILS OPEN: anything unexpected leaves the output exactly as it was.

import fs from 'node:fs';
import path from 'node:path';
import { readInput, readText, config, stateDir, runGuard } from './lib/io.mjs';

const ERROR = /\b(\w*errors?|fail(s|ed|ing|ures?)?|fatal|\w*exceptions?|traceback|panic|denied|not found|segmentation fault)\b|\bERR!/i;
// The harness cuts a result longer than this, which would hide the lines kept here.
const CUT_AT = 30000;

export function shape(text, { limit = 200, head = 40, tail = 60 } = {}) {
  const lines = String(text).replace(/\n$/, '').split('\n');
  if (lines.length <= Math.max(limit, head + tail)) return null;
  const middle = lines.slice(head, lines.length - tail);
  const found = middle.filter((l) => ERROR.test(l));
  const errors = found.slice(0, 40);
  return { lines, kept: [...lines.slice(0, head), ...(errors.length ? ['[error lines from the middle:]', ...errors] : []), '[...]', ...lines.slice(-tail)], errors: errors.length, found: found.length };
}

/** Write the whole output to a file only this user can read. Returns its path, or null with no folder. */
function save(session, text) {
  const state = stateDir();
  if (!state) return null;
  const dir = path.join(state, 'outputs');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${String(session || 'none').replace(/[^\w-]/g, '_')}-${Date.now()}-${process.pid}.txt`);
  fs.writeFileSync(file, text, { mode: 0o600 });
  return file;
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input || input.tool_name !== 'Bash') return;
  const resp = input.tool_response;
  if (!resp || typeof resp.stdout !== 'string') return;
  const { persistedOutputPath: whole, persistedOutputSize, ...rest } = resp;
  const text = whole ? readText(whole) : resp.stdout;
  if (text === null) return;
  const limit = Number(config(input, { shapeLines: 200 }).shapeLines);
  const s = shape(text, { limit: limit > 0 ? limit : 200 });
  if (!s) return;
  const file = whole || save(input.session_id, text);
  if (!file) return;
  const stdout = `${s.kept.join('\n')}\n[shaped: kept 40 head, 60 tail and ${s.errors} of ${s.found} error lines between them, of ${s.lines.length} lines; full output: ${file}]`;
  if (whole && stdout.length > CUT_AT) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: { ...rest, stdout } } }));
});
