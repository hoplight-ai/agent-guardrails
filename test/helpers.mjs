// Test plumbing: build transcripts the way the harness writes them, run a guard as a real process
// with a real stdin, and count assertions. Every suite runs the installed guard file, not a copy.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'guardrails-test-'));

// ── Transcript records ──────────────────────────────────────────────────────────────────────────
export const user = (text) => ({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } });
export const userString = (text) => ({ type: 'user', message: { role: 'user', content: text } });
export const meta = (text) => ({ type: 'user', isMeta: true, message: { role: 'user', content: [{ type: 'text', text }] } });
export const asst = (text) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
export const use = (name, input = {}, id = `tu_${Math.random().toString(36).slice(2, 9)}`) =>
  ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
export const result = (text, id = 'tu_x') =>
  ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text }] } });

let n = 0;
/** Write records as a JSONL transcript in the temp folder; returns its path. */
export function transcript(recs, { helper = false } = {}) {
  n += 1;
  const dir = helper ? path.join(TMP, `s${n}`, 'subagents') : path.join(TMP, `s${n}`);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `t${n}.jsonl`);
  fs.writeFileSync(file, recs.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return file;
}

/**
 * Run a script with `input` on its standard input. The input goes through a file, not spawnSync's
 * `input`: on macOS, Node 24 sometimes never delivers a large one, and the script waits for ever.
 */
export function runFile(argv, input, options) {
  const file = path.join(TMP, 'stdin');
  fs.writeFileSync(file, typeof input === 'string' ? input : JSON.stringify(input));
  const fd = fs.openSync(file, 'r');
  const r = spawnSync(process.execPath, argv, { ...options, encoding: 'utf8', timeout: 60000, stdio: [fd, 'pipe', 'pipe'] });
  fs.closeSync(fd);
  // A guard that never answers prints nothing, which would read as "passed".
  if (r.error) throw new Error(`${argv[0]} did not finish: ${r.error.message}`);
  return r;
}

/**
 * Run hooks/<name>.mjs with `input` on stdin. Returns { status, out, stdout, stderr }, where `out`
 * is the parsed JSON answer or null when the guard said nothing (a pass).
 */
export function run(name, input, env = {}, args = []) {
  const r = runFile([path.join(ROOT, 'hooks', `${name}.mjs`), ...args], input, {
    env: {
      ...process.env,
      GUARDRAILS_LOG: path.join(TMP, 'log.jsonl'),
      GUARDRAILS_STATE: path.join(TMP, 'state'),
      GUARDRAILS_CONFIG: path.join(TMP, 'no-config.json'),
      CLAUDE_PROJECT_DIR: TMP,
      ...env,
    },
  });
  let out = null;
  try { out = r.stdout.trim() ? JSON.parse(r.stdout) : null; } catch { out = { raw: r.stdout }; }
  return { status: r.status, out, stdout: r.stdout, stderr: r.stderr };
}

export const denied = (r) => r.out?.hookSpecificOutput?.permissionDecision === 'deny';
export const asked = (r) => r.out?.hookSpecificOutput?.permissionDecision === 'ask';
export const blocked = (r) => r.out?.decision === 'block';
export const passed = (r) => r.status === 0 && r.out === null;
export const reasonOf = (r) => String(r.out?.hookSpecificOutput?.permissionDecisionReason ?? r.out?.reason ?? r.out?.hookSpecificOutput?.additionalContext ?? '');

/** Write a config file and return env pointing a guard at it. */
export function withConfig(obj) {
  n += 1;
  const file = path.join(TMP, `config-${n}.json`);
  fs.writeFileSync(file, JSON.stringify(obj));
  return { GUARDRAILS_CONFIG: file };
}

// ── Counting ────────────────────────────────────────────────────────────────────────────────────
export function suite(label) {
  let pass = 0;
  let fail = 0;
  return {
    ok(name, cond, detail = '') {
      if (cond) pass += 1;
      else { fail += 1; console.log(`FAIL  ${label}: ${name}${detail ? `\n      ${detail}` : ''}`); }
    },
    done() {
      console.log(`${label}: ${pass} passed, ${fail} failed`);
      try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* temp cleanup is best effort */ }
      process.exit(fail ? 1 : 0);
    },
  };
}
