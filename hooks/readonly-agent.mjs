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
//   - a connector tool passes only when the first known verb in its name reads (get, list, search,
//     read...); a name whose first known verb writes (create, update, delete, send...), or with no
//     known verb at all, is refused;
//   - starting another agent is refused, because a read-only helper could hand its writes to one.
//
// WHY: a declaration the model writes about itself is a sentence, and the helper still had a shell.
// This makes the sentence true.
//
// WHOSE PROMPT: the helper's own transcript, which opens with its task prompt. The harness may hand a
// helper's call the parent session's transcript, so the helper's own file is looked for beside it.
//
// FAILS CLOSED: a helper whose own transcript cannot be found or read is refused on every judged
// call, because nothing shows it was not started read-only. Listing read-only agent types in
// `readOnlyAgents` does not depend on the transcript.

import { readInput, readText, records, isTyped, typedText, config, deny, log, runGuard, isHelper, helperTranscriptPath } from './lib/io.mjs';

const READING = new Set(['ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'find', 'stat', 'file', 'pwd', 'echo', 'printf', 'sort', 'uniq', 'cut', 'tr', 'diff', 'cmp', 'jq', 'which', 'whoami', 'date', 'basename', 'dirname', 'realpath', 'du', 'df', 'tree', 'sed', 'awk', 'true', 'test', 'node', 'git']);
const GIT_READ = new Set(['status', 'log', 'show', 'diff', 'blame', 'branch', 'rev-parse', 'ls-files', 'grep', 'describe', 'shortlog', 'remote', 'tag', 'cat-file', 'merge-base']);
const WRITE_VERBS = new Set(['create', 'update', 'delete', 'remove', 'insert', 'upsert', 'put', 'patch', 'post', 'send', 'reply', 'forward', 'publish', 'deploy', 'apply', 'execute', 'run', 'write', 'edit', 'move', 'copy', 'rename', 'upload', 'set', 'add', 'merge', 'archive', 'cancel', 'trash', 'share', 'invite', 'navigate', 'click', 'type', 'fill', 'submit', 'start', 'stop', 'restore', 'pause', 'buy', 'generate']);
const READ_VERBS = new Set(['get', 'list', 'search', 'read', 'find', 'fetch', 'query', 'describe', 'show', 'view', 'count', 'check', 'inspect', 'download', 'lookup', 'resolve', 'screenshot', 'snapshot', 'status', 'logs', 'info']);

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
    if (head === 'git' && !gitReads(words)) return false;
    // sed writes with -i (alone or in a cluster such as -Ei), and its w, W and e commands write or run.
    if (head === 'sed' && (words.some((w) => /^-[a-zA-Z]*i/.test(w) || /^--in-place/.test(w)) || /(^|[\s;{}'"/0-9$])[wWe](\s|$)/.test(c.replace(/^\S+/, '')))) return false;
    if (head === 'find' && words.some((w) => /^-(delete|exec|execdir|ok|okdir|fprint|fls)/.test(w))) return false;
    if (head === 'sort' && words.some((w) => /^-[a-zA-Z]*o|^--output/.test(w))) return false;
    if (head === 'uniq' && words.slice(1).filter((w) => !w.startsWith('-')).length > 1) return false;
    if (head === 'tree' && words.some((w) => /^-o$/.test(w))) return false;
    // node runs any code it is handed, so only a version check reads.
    if (head === 'node' && !(words.length === 2 && (words[1] === '--version' || words[1] === '-v'))) return false;
  }
  // awk's script sits in quotes, which the split above blanks, so its writes are looked for in the raw command.
  // print or printf followed by > or | writes a file or runs a command; system() and getline run one.
  if (/\b[gnm]?awk\b/.test(raw) && /system\s*\(|\bprintf?\b[^;}]*?[>|]|\bgetline\b/.test(raw.replace(/^[^']*'|'[^']*$/g, ''))) return false;
  return true;
}

/** git reads only with a reading subcommand, and branch, tag and remote only when they list. */
function gitReads(words) {
  const at = words.findIndex((w, i) => i > 0 && !w.startsWith('-'));
  const sub = words[at] ?? '';
  if (!GIT_READ.has(sub)) return false;
  const rest = words.slice(at + 1);
  if (rest.some((w) => /^--output\b/.test(w))) return false;
  const args = rest.filter((w) => !w.startsWith('-'));
  const listing = rest.some((w) => /^(-l|--list|--contains|--merged|--no-merged|--points-at)$/.test(w));
  if (sub === 'branch') return !rest.some((w) => /^(-[dDmMcCfu]|--delete|--move|--copy|--force|--set-upstream-to|--unset-upstream|--edit-description)\b/.test(w)) && (!args.length || listing);
  if (sub === 'tag') return !rest.some((w) => /^(-[dfsauvm]|--delete|--force|--sign|--annotate)\b/.test(w)) && (!args.length || listing);
  if (sub === 'remote') return !args.length || ['show', 'get-url'].includes(args[0]);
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
  // A name with no known verb (names such as `key` or `scroll` act on a screen) is treated
  // as a write: a read-only helper loses a little reach rather than gaining a way to act.
  return true;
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
  // The helper's own transcript opens with its task prompt; the parent's would show the person's first message instead.
  const own = isHelper(input) ? helperTranscriptPath(input) : null;
  const transcript = own ? readText(own) : null;
  const reason = verdict(input, transcript, cfg);
  if (!reason) return;
  log('readonly-agent', 'deny', reason, input);
  deny(reason);
});
