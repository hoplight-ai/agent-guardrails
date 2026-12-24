// Shared plumbing for every guard: reading the hook input, reading the session transcript, telling a
// typed message from everything else, the config file, the log, and the three ways a hook answers.
// Node built-ins only. Nothing here decides anything; each guard decides.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The hook input the harness hands over on stdin, or null when it cannot be read. */
export function readInput() {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    return raw.trim() ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

/** One parsed record per transcript line. Lines that do not parse are skipped. */
export function records(transcriptText) {
  const out = [];
  for (const line of String(transcriptText ?? '').split('\n')) {
    if (!line.trim()) continue;
    try { const d = JSON.parse(line); if (d && typeof d === 'object') out.push(d); } catch { /* skip */ }
  }
  return out;
}

export function blocksOf(d) {
  const c = d?.message?.content;
  if (typeof c === 'string') return [{ type: 'text', text: c }];
  return Array.isArray(c) ? c.filter((b) => b && typeof b === 'object') : [];
}

export function textOf(d) {
  return blocksOf(d).filter((b) => b.type === 'text').map((b) => String(b.text ?? '')).join('\n');
}

// Text the harness wraps around things nobody typed: reminders, notifications, command echoes,
// messages from other agents.
const WRAPPERS = /<(system-reminder|task-notification|command-message|command-name|command-args|local-command-stdout|local-command-stderr|agent-message|cross-session-message|teammate-message|bash-stdout|bash-stderr|ide_selection)[^>]*>[\s\S]*?<\/\1>/g;

/**
 * Whether a user-role record is a person typing. Tool results, harness notes (isMeta), sidechain
 * records, hook feedback and agent wake-ups are user-role records too, and none of them is a person.
 */
export function isTyped(d) {
  if (!d || d.type !== 'user' || d.isMeta === true || d.isSidechain === true) return false;
  // The summary written when a conversation is compacted, and an accepted plan sent back as a prompt,
  // are the agent's words in a user record. A record that names an origin other than a human is not one.
  if (d.isCompactSummary === true || d.planContent !== undefined) return false;
  if (d.origin?.kind && d.origin.kind !== 'human') return false;
  const bs = blocksOf(d);
  if (!bs.length || bs.every((b) => b.type !== 'text')) return false;
  const t = typedText(d).trim();
  if (!t) return false;
  if (/^(Stop hook feedback|\[SYSTEM NOTIFICATION|Another Claude session sent a message)/.test(t)) return false;
  return true;
}

/** The typed words of a user record, wrappers removed. */
export function typedText(d) {
  return textOf(d).replace(WRAPPERS, ' ');
}

/**
 * The words a person typed in this record, '' when there are none. A message typed while the agent is
 * working is stored as a queued attachment, not a user record, and counts only when it says a human
 * typed it. turnEvents does not read these: a queued message does not start a new turn.
 */
function wordsOf(d) {
  if (isTyped(d)) return typedText(d);
  const a = d.type === 'attachment' && d.isSidechain !== true && d.isMeta !== true ? d.attachment : null;
  if (a?.type !== 'queued_command' || a.commandMode !== 'prompt' || a.isMeta === true || a.origin?.kind !== 'human' || a.mayNotBeTyped === true || d.mayNotBeTyped === true) return '';
  return typedText({ message: { content: a.prompt } }).trim();
}

/** Every message a person typed in this transcript, oldest first. */
export function typedMessages(transcriptText) {
  return records(transcriptText).map(wordsOf).filter(Boolean);
}

// Python's splitlines() set, so a phrase on its own line is found wherever a person could put one.
const LINE_BREAK = new RegExp('\\r\\n|[\\n\\r\\v\\f\\x1c\\x1d\\x1e\\x85' + String.fromCharCode(0x2028, 0x2029) + ']');

/**
 * Whether a person typed `phrase` as a whole message or as a line on its own. A phrase inside a
 * sentence, inside a fenced block, inside a file the agent read or inside the agent's own words does
 * not count. Unfenced pasted text cannot be told from typing, so a pasted line that is exactly the
 * phrase does count.
 */
export function typedPhrase(transcriptText, phrase, { sinceLastTyped = false } = {}) {
  const want = String(phrase ?? '').trim();
  if (!want) return false;
  // A closed code fence is something pasted, not something said.
  let msgs = typedMessages(transcriptText).map((m) => m.replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n(?:[\s\S]*?\n)??[ \t]*\1[ \t]*$/gm, ' '));
  if (sinceLastTyped) msgs = msgs.slice(-1);
  return msgs.some((m) => m.trim() === want || m.split(LINE_BREAK).some((l) => l.trim() === want));
}

/**
 * What happened since the last message a person typed, oldest first:
 * { t: 'text', text } | { t: 'use', name, input, id } | { t: 'result', text, id }.
 */
export function turnEvents(transcriptText) {
  const recs = records(transcriptText);
  const out = [];
  for (let i = recs.length - 1; i >= 0; i--) {
    const d = recs[i];
    if (d.isSidechain === true) continue;
    if (d.type === 'user') {
      if (isTyped(d)) break;
      for (const b of [...blocksOf(d)].reverse()) {
        if (b.type === 'tool_result') {
          const c = b.content;
          const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => x?.text ?? '').join('\n') : '';
          out.unshift({ t: 'result', text, id: b.tool_use_id });
        }
      }
      continue;
    }
    if (d.type === 'assistant') {
      for (const b of [...blocksOf(d)].reverse()) {
        if (b.type === 'text' && String(b.text ?? '').trim()) out.unshift({ t: 'text', text: String(b.text) });
        else if (b.type === 'tool_use') out.unshift({ t: 'use', name: String(b.name ?? ''), input: b.input ?? {}, id: b.id });
      }
    }
  }
  return out;
}

/** Every tool call in the transcript, oldest first, main thread only. */
export function allToolUses(transcriptText) {
  const out = [];
  for (const d of records(transcriptText)) {
    if (d.type !== 'assistant' || d.isSidechain === true) continue;
    for (const b of blocksOf(d)) if (b.type === 'tool_use') out.push({ name: String(b.name ?? ''), input: b.input ?? {}, id: b.id });
  }
  return out;
}

/** True when the call comes from a helper agent rather than the main session. */
export function isHelper(input) {
  if (input?.agent_id) return true;
  return /[\\/]subagents[\\/]/.test(String(input?.transcript_path ?? ''));
}

/**
 * The path of a helper's own transcript, which opens with its task prompt. The harness may hand a
 * helper's call the parent session's transcript_path, so the helper's own file is found from
 * agent_transcript_path, from a transcript_path already inside `subagents/`, or beside the parent at
 * `<session>/subagents/agent-<agent_id>.jsonl`. Null when the call is a helper's and none is found.
 */
export function helperTranscriptPath(input) {
  if (input?.agent_transcript_path) return String(input.agent_transcript_path);
  const tp = String(input?.transcript_path ?? '');
  if (/[\\/]subagents[\\/]/.test(tp)) return tp;
  if (input?.agent_id && tp.endsWith('.jsonl')) {
    const derived = path.join(tp.slice(0, -'.jsonl'.length), 'subagents', `agent-${input.agent_id}.jsonl`);
    if (fs.existsSync(derived)) return derived;
  }
  return null;
}

export function projectDir(input) {
  return process.env.CLAUDE_PROJECT_DIR || input?.cwd || process.cwd();
}

/**
 * Settings for every guard, from `.claude/guardrails.json` in the project when it exists, laid over
 * the guard's own defaults. A file that does not parse is ignored and the defaults stand.
 */
export function config(input, defaults = {}) {
  const file = process.env.GUARDRAILS_CONFIG || path.join(projectDir(input), '.claude', 'guardrails.json');
  let mine = {};
  try { mine = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { mine = {}; }
  // A value of the wrong type would crash the guard that reads it, and a crashed guard lets the call
  // through. A lone string stands for a list of one; anything else that does not fit is the default.
  const out = { ...defaults, ...(typeof mine === 'object' && !Array.isArray(mine) ? mine : {}) };
  for (const [k, d] of Object.entries(defaults)) {
    const v = out[k];
    if (Array.isArray(d) && k !== 'retired') {
      const list = (typeof v === 'string' ? [v] : Array.isArray(v) ? v : []).filter((x) => typeof x === 'string' && x.trim());
      out[k] = list.length || (Array.isArray(v) && !v.length) ? list : d;
    } else if (typeof d === 'string' && typeof v !== 'string') out[k] = d;
    else if (d && typeof d === 'object' && !Array.isArray(d) && (!v || typeof v !== 'object' || Array.isArray(v))) out[k] = d;
    else if (v === null) out[k] = d;
  }
  return out;
}

/** A regular expression from config, or null when it does not compile. */
export function regexOf(source, flags = '') {
  try { return new RegExp(source, flags); } catch { return null; }
}

/** One line per refusal or note, never on a pass, so misfires can be counted and tuned. */
export function log(hook, verdict, reason, input) {
  const file = process.env.GUARDRAILS_LOG || path.join(projectDir(input), '.claude', 'guardrails-log.jsonl');
  try {
    if (!fs.existsSync(path.dirname(file))) return;
    const line = { ts: new Date().toISOString(), hook, verdict, reason: String(reason).slice(0, 160), session: String(input?.session_id ?? '') };
    fs.appendFileSync(file, JSON.stringify(line) + '\n');
  } catch { /* logging never changes a verdict */ }
}

// ── The answers ─────────────────────────────────────────────────────────────────────────────────

export function deny(reason) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
}

/** Hold the call and show the person the harness's own approval prompt. */
export function ask(reason) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: reason } }));
}

/** Send a finished turn back to the agent with one instruction. */
export function block(reason) {
  process.stdout.write(JSON.stringify({ decision: 'block', reason }));
}

/** Add context the agent reads, without refusing anything. */
export function note(hookEventName, text) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext: text } }));
}

// ── Notes held for the next typed message ───────────────────────────────────────────────────────
// A check that runs when a turn ends cannot un-send what the person already read, and sending the
// turn back makes them read a second copy. So some findings are held and handed to the agent at the
// person's next message instead (hooks/hand-back.mjs).

/**
 * The folder held notes and saved output live in, created when missing. The default sits in the shared
 * temp folder, so it is named for this user, closed to others, and null when someone else made it:
 * whatever it holds is read back to the agent.
 */
export function stateDir() {
  const own = process.env.GUARDRAILS_STATE;
  const uid = process.getuid?.();
  const dir = own || path.join(os.tmpdir(), `agent-guardrails${uid === undefined ? '' : `-${uid}`}`);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (own || uid === undefined) return dir;
    const st = fs.lstatSync(dir);
    return st.isDirectory() && st.uid === uid && (st.mode & 0o022) === 0 ? dir : null;
  } catch { return null; }
}

function notesFile(session) {
  const dir = stateDir();
  return dir && path.join(dir, `notes-${String(session || 'none').replace(/[^\w-]/g, '_')}.jsonl`);
}

export function holdNote(session, hook, text) {
  try {
    const f = notesFile(session);
    // A turn another guard sent back stops twice; the same note is held once.
    if (f && !records(readText(f)).some((n) => n.hook === hook && n.text === text)) fs.appendFileSync(f, JSON.stringify({ hook, text }) + '\n', { mode: 0o600 });
  } catch { /* a note that cannot be held is dropped */ }
}

export function takeNotes(session) {
  const f = notesFile(session);
  const text = f && readText(f);
  if (!text) return [];
  try { fs.unlinkSync(f); } catch { /* already gone */ }
  return records(text);
}

/**
 * When the file at `metaUrl` is the one being run (not imported), run `main` and exit 0 whatever
 * happens: a guard that crashes must never change a call by accident.
 */
export function runGuard(metaUrl, main) {
  let entry = false;
  try { entry = fs.realpathSync(fileURLToPath(metaUrl)) === fs.realpathSync(process.argv[1] || ''); } catch { entry = false; }
  if (!entry) return;
  try { main(); } catch { /* fail open unless the guard chose otherwise inside main */ }
  process.exit(0);
}
