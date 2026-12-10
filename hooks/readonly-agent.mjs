#!/usr/bin/env node
// readonly-agent: PreToolUse on Bash, Write, Edit, MultiEdit, NotebookEdit, Agent, Task and every
// connector tool (mcp__.*).
//
// WHAT IT DOES: holds a helper agent that was started as read-only to its word. A helper counts as
// read-only when its task prompt carries the marker line (config `readOnlyMarker`, default
// `READ-ONLY:`) or its agent type is listed in config `readOnlyAgents`. For such a helper:
//   - Write, Edit, MultiEdit and NotebookEdit are refused;
//   - a shell command passes only when every simple command in it is on the reading list, with no
//     output redirected to a file and no command substitution;
//   - a connector tool passes when the first verb in its name reads (get, list, search, read...);
//     a first verb that writes (create, update, delete, send...) is refused;
//   - starting another agent is refused, because a read-only helper could hand its writes to one.
//
// WHY: a declaration the model writes about itself is a sentence, and the helper still had a shell.
// This makes the sentence true.
//
// FAILS CLOSED: a declared helper whose transcript cannot be read is refused on every judged call.

import { readInput, readText, records, isTyped, typedText, config, deny, log, runGuard, isHelper } from './lib/io.mjs';

const READING = new Set(['ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'find', 'stat', 'file', 'pwd', 'echo', 'printf', 'sort', 'uniq', 'cut', 'tr', 'diff', 'cmp', 'jq', 'which', 'whoami', 'date', 'basename', 'dirname', 'realpath', 'du', 'df', 'tree', 'sed', 'awk', 'true', 'test', 'node', 'git']);
const GIT_READ = new Set(['status', 'log', 'show', 'diff', 'blame', 'branch', 'rev-parse', 'ls-files', 'grep', 'describe', 'shortlog', 'remote', 'tag', 'cat-file', 'merge-base']);
const WRITE_VERBS = new Set(['create', 'update', 'delete', 'remove', 'insert', 'upsert', 'put', 'patch', 'post', 'send', 'reply', 'forward', 'publish', 'deploy', 'apply', 'execute', 'run', 'write', 'edit', 'move', 'copy', 'rename', 'upload', 'set', 'add', 'merge', 'archive', 'cancel', 'trash', 'share', 'invite', 'navigate', 'click', 'type', 'fill', 'submit', 'start', 'stop', 'restore', 'pause', 'buy', 'generate']);
const READ_VERBS = new Set(['get', 'list', 'search', 'read', 'find', 'fetch', 'query', 'describe', 'show', 'view', 'count', 'check', 'inspect', 'download', 'lookup', 'resolve']);

/** The marker line or agent type that declares this helper read-only. Null when it is not declared. */
export function declared(input, transcriptText, cfg) {
  if (input?.agent_type && (cfg.readOnlyAgents ?? []).includes(input.agent_type)) return true;
  if (!isHelper(input)) return false;
  if (transcriptText === null) return null;
  const first = records(transcriptText).find((d) => d.type === 'user' && (isTyped(d) || d.isSidechain === true));
  const text = first ? typedText(first) : '';
  return new RegExp(`^\\s*${cfg.readOnlyMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'm').test(text);
}

function simpleCommands(cmd) {
  const s = String(cmd).replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, (m) => m.replace(/[;&|<>`$()]/g, ' '));
  return s.split(/&&|\|\||[;|&\n()]/).map((c) => c.trim()).filter(Boolean);
}

export function shellReads(cmd) {
  const raw = String(cmd);
  const unquoted = raw.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, '""');
  if (/\$\(|`/.test(unquoted)) return false;
  if (/(^|[^<>&\d])>>?\s*(?!&|\/dev\/null)\S/.test(unquoted)) return false;
  for (const c of simpleCommands(raw)) {
    const words = c.split(/\s+/).filter((w) => !/^\w+=/.test(w));
    const head = (words[0] ?? '').split('/').pop();
    if (!READING.has(head)) return false;
    if (head === 'git' && !GIT_READ.has(words.find((w, i) => i > 0 && !w.startsWith('-')) ?? '')) return false;
    if (head === 'sed' && words.some((w) => /^-i/.test(w) || /^--in-place/.test(w))) return false;
    if (head === 'find' && words.some((w) => /^-(delete|exec|execdir|ok|fprint)/.test(w))) return false;
    // node runs any code it is handed, so only a version check reads.
    if (head === 'node' && !(words.length === 2 && (words[1] === '--version' || words[1] === '-v'))) return false;
    if (head === 'awk' && /system\(|>\s*"/.test(c)) return false;
  }
  return true;
}

export function connectorWrites(tool) {
  const part = tool.split('__').slice(2).join('__') || '';
  if (!part) return true;
  const words = part.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().split(/[_\-.]+/);
  for (const w of words) {
    if (READ_VERBS.has(w)) return false;
    if (WRITE_VERBS.has(w)) return true;
  }
  return false;
}

export function verdict(input, transcriptText, cfg) {
  const tool = String(input?.tool_name ?? '');
  const judged = /^(Bash|Write|Edit|MultiEdit|NotebookEdit|Agent|Task)$/.test(tool) || tool.startsWith('mcp__');
  if (!judged) return null;
  const d = declared(input, transcriptText, cfg);
  if (d === false) return null;
  if (d === null) return 'Refused: this helper may be read-only, and its task prompt could not be read to check.';
  const why = 'Refused: this helper was started read-only.';
  if (/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(tool)) return `${why} It cannot change files. Report what should change instead.`;
  if (tool === 'Agent' || tool === 'Task') return `${why} It cannot start another agent.`;
  if (tool === 'Bash') return shellReads(input.tool_input?.command) ? null : `${why} Only reading commands run here, with no output written to a file. Report the command that should run instead.`;
  return connectorWrites(tool) ? `${why} ${tool.split('__').pop()} changes something outside this machine.` : null;
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input) return;
  const cfg = config(input, { readOnlyMarker: 'READ-ONLY:', readOnlyAgents: [] });
  const transcript = input.transcript_path ? readText(input.transcript_path) : null;
  const reason = verdict(input, transcript, cfg);
  if (!reason) return;
  log('readonly-agent', 'deny', reason, input);
  deny(reason);
});
