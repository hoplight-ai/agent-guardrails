#!/usr/bin/env node
// readonly-agent: PreToolUse on Bash, Write, Edit, MultiEdit, NotebookEdit, Agent, Task and every
// connector tool (mcp__.*).
//
// WHAT IT DOES: holds a helper agent that was started as read-only to its word. A helper counts as
// read-only when its task prompt carries the marker line (config `readOnlyMarker`, default
// `READ-ONLY:`) or its agent type is listed in config `readOnlyAgents`. For such a helper:
//   - Write, Edit, MultiEdit and NotebookEdit are refused;
//   - a shell command passes only when every simple command in it is on the reading list, with no
//     output redirected to a file, no command substitution, and no word the shell builds as it runs
//     (a default such as ${X:--delete}, $_, or braces on a command whose options can write);
//   - a connector tool passes only when the first known verb in its name reads (get, list, search,
//     read...); a name whose first known verb writes (create, update, delete, send...), a name that
//     offers a write as well (get_or_create), or one with no known verb at all, is refused;
//   - starting another agent is refused, because a read-only helper could hand its writes to one.
//
// WHY: a declaration the model writes about itself is a sentence, and the helper still had a shell.
// This makes the sentence true.
//
// WHOSE PROMPT: the helper's own transcript, which opens with its task prompt. The harness may hand a
// helper's call the parent session's transcript, so the helper's own file is looked for beside it.
//
// FAILS CLOSED: a helper whose own transcript cannot be found or read, or holds no prompt yet, is refused on every judged
// call, because nothing shows it was not started read-only. Listing read-only agent types in
// `readOnlyAgents` does not depend on the transcript.
//
// WHAT IT DOES NOT SEE: what a script file holds (sed -f, awk -f). A program named in a variable set
// before a reading command (GIT_EXTERNAL_DIFF=...), in the tool's own settings, or by sort
// --compress-program. file -C, which writes a file. A write that comes after a reading word in a
// connector's name (status_update).

import { readInput, readText, records, isTyped, typedText, config, deny, log, runGuard, isHelper, helperTranscriptPath, textOf } from './lib/io.mjs';
import { parseShell, gitVerbAt } from './lib/shell.mjs';

const MARKER = 'READ-ONLY:';
const READING = new Set(['cd', 'ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'find', 'stat', 'file', 'pwd', 'echo', 'printf', 'sort', 'uniq', 'cut', 'tr', 'diff', 'cmp', 'jq', 'which', 'whoami', 'date', 'basename', 'dirname', 'realpath', 'du', 'df', 'tree', 'sed', 'awk', 'true', 'test', 'node', 'git']);
const GIT_READ = new Set(['status', 'log', 'show', 'diff', 'blame', 'branch', 'rev-parse', 'ls-files', 'grep', 'describe', 'shortlog', 'remote', 'tag', 'cat-file', 'merge-base']);
const WRITE_VERBS = new Set(['create', 'update', 'delete', 'remove', 'insert', 'upsert', 'put', 'patch', 'post', 'send', 'reply', 'forward', 'publish', 'deploy', 'apply', 'execute', 'run', 'write', 'edit', 'move', 'copy', 'rename', 'upload', 'set', 'add', 'merge', 'archive', 'cancel', 'trash', 'share', 'invite', 'navigate', 'click', 'type', 'fill', 'submit', 'start', 'stop', 'restore', 'pause', 'buy', 'generate']);
const READ_VERBS = new Set(['get', 'list', 'search', 'read', 'find', 'fetch', 'query', 'describe', 'show', 'view', 'count', 'check', 'inspect', 'download', 'lookup', 'screenshot', 'snapshot', 'status', 'logs', 'info']);
// These write when they open the name; later in it they describe what is read (app_change_get).
const FIRST_WRITE_VERBS = new Set(['replace', 'change', 'enable', 'disable', 'rerequest']);

/** The marker line or agent type that declares this helper read-only. Null when it is not declared. */
export function declared(input, transcriptText, cfg) {
  if (input?.agent_type && (cfg.readOnlyAgents ?? []).includes(input.agent_type)) return true;
  if (!isHelper(input)) return false;
  if (transcriptText === null) return null;
  const prompts = records(transcriptText).filter((d) => d.type === 'user' && d.isMeta !== true && textOf(d).trim());
  if (!prompts.length) return null;
  const first = prompts.find((d) => (isTyped(d) || d.isSidechain === true) && typedText(d).trim());
  const marker = cfg.readOnlyMarker.trim() ? cfg.readOnlyMarker : MARKER;
  return new RegExp(`^\\s*${marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'm').test(first ? typedText(first) : '');
}

/** Whether the shell would run a command to build this word. */
const substitutes = (w) => w.subs.length > 0 || (w.live && /\$\(|`|[<>]\(/.test(w.text));

/**
 * A word the shell builds as it runs, so the flag it becomes is not the text a reader sees: a default,
 * a cut or a swap (${X:--delete}), or a word of the command line itself ($_, $BASH_COMMAND).
 */
const BUILT = /\$\{(?!(?:[A-Za-z]\w*|_\w+)\})|\$\{?(?:_|BASH_COMMAND|BASH_EXECUTION_STRING|ZSH_EXECUTION_STRING)(?!\w)/;
const built = (w) => w.live && BUILT.test(w.text);
/** A word the shell multiplies into several: -{delete,print}, in.txt{,.out}. */
const braced = (w) => /\{[^{}]*(?:,|\.\.)[^{}]*\}/.test(w.bare ?? '');

/** A redirect that writes no file: input, another descriptor (2>&1), or /dev/null. */
function harmless({ op, target }) {
  if (!target || op === '<>') return false;
  return op.startsWith('<') || target.text === '/dev/null' || (op === '>&' && /^(\d+-?|-)$/.test(target.text));
}

/** True when every command in the text is known to read. Anything not understood, or that breaks the reader, is refused. */
export function shellReads(cmd) {
  try { return allRead(String(cmd)); } catch { return false; }
}

function allRead(src) {
  return parseShell(src).every((c) => {
    if ([...c.words, ...c.redirects.map((r) => r.target).filter(Boolean)].some((w) => substitutes(w) || built(w))) return false;
    if (c.heredocs.some((h) => !h.quoted && (/\$\(|`/.test(src.slice(h.start, h.end)) || BUILT.test(src.slice(h.start, h.end))))) return false;
    if (!c.redirects.every(harmless)) return false;
    // A variable set before the command; one whose value holds a space is refused, since it may be a command.
    const at = c.words.findIndex((w) => !/^\w+=\S*$/.test(w.text));
    // A path counts only in the system's own program folders: ./scripts/test is not test.
    const name = /^(?:(?:\/usr(?:\/local)?|\/opt\/homebrew)?\/bin\/)?([^/]+)$/.exec(c.words[at]?.text ?? '')?.[1];
    if (!READING.has(name)) return false;
    const words = c.words.slice(at + 1);
    const args = words.map((w) => w.text);
    // Braces matter where an option can write: `ls src/{a,b}` reads, `sort {-o,out.txt}` does not.
    if ((Object.hasOwn(WRITES, name) || name === 'sed') && words.some(braced)) return false;
    if (name === 'sed') return !sedWrites(words.map((w) => expanded(w, src)));
    return !Object.hasOwn(WRITES, name) || !WRITES[name](args);
  });
}

const some = (re) => (args) => args.some((a) => re.test(a));

// The ways a reading command writes a file or runs a program.
const WRITES = {
  git: (args) => !gitReads(args),
  awk: (args) => args.some((a) => /^(-i|--i)/.test(a) || awkWrites(a)),
  find: some(/^(;$|-(delete|exec|execdir|ok|okdir|fprint|fls))/),
  sort: some(/^(-[a-zA-Z]*o|--o)/),
  uniq: (args) => args.filter((a) => !a.startsWith('-')).length > 1,
  tree: some(/^-[a-zA-Z]*o/),
  date: some(/^(-[uR]*s|--s)/),
  rg: some(/^--pre(=|$)/),
  // printf -v sets a variable, which a later command can use as a flag.
  printf: (args) => /^-v/.test(args[0] ?? ''),
  // node runs any code it is handed, so only a version check reads.
  node: (args) => !(args.length === 1 && /^(--version|-v)$/.test(args[0])),
};

/** A word with its shell variables as a line number, since a variable is not a sed command. */
function expanded(w, src) {
  return src.slice(w.start, w.end).includes("'") ? w.text : w.text.replace(/\$(?:\{[^}]*\}|[A-Za-z_]\w*)/g, '1');
}

/** sed writes with -i (alone or in a cluster such as -Ei; -I on a Mac) or with a script that does. */
function sedWrites(args) {
  if (args.some((a) => /^(-[a-zA-Z]*[iI]|--i)/.test(a))) return true;
  const scripts = [];
  const plain = [];
  let fromFile = false;
  for (let k = 0; k < args.length; k += 1) {
    if (!args[k].startsWith('-')) { plain.push(args[k]); continue; }
    // -e SCRIPT, -f FILE and their long forms take a value, joined or as the next word.
    const m = /^(?:-[a-zA-Z]*?|--(?=e|fi))([ef])([\s\S]*)$/.exec(args[k]);
    if (!m) { if (/^(-[a-zA-Z]*l|--l[a-z-]*)$/.test(args[k]) && /^\d+$/.test(args[k + 1] ?? '')) k += 1; continue; }
    const joined = args[k].startsWith('--') ? /=([\s\S]*)/.exec(m[2])?.[1] : m[2] || undefined;
    const value = joined ?? args[k += 1] ?? '';
    if (m[1] === 'e') scripts.push(value);
    else fromFile = true;
  }
  if (!scripts.length && !fromFile) scripts.push(plain[0] ?? '');
  return sedScriptWrites(scripts.join('\n'));
}

/** Whether a sed script holds a w, W or e command, or an s with a w or e flag. True when it cannot be followed. */
function sedScriptWrites(script) {
  let i = 0;
  const lastClose = script.lastIndexOf(']');
  const BRACKET = /\[\^?\]?(?:\[:\w+:\]|[^\]])*\]/y;
  const past = (delimiter, isPattern) => {
    for (; i < script.length && script[i] !== delimiter; i += 1) {
      if (script[i] === '\\') i += 1;
      else if (isPattern && script[i] === '[' && i < lastClose) {
        BRACKET.lastIndex = i;
        if (BRACKET.test(script)) i = BRACKET.lastIndex - 1;
      }
    }
    i += 1;
  };
  const skip = (re) => { re.lastIndex = i; const text = re.exec(script)?.[0] ?? ''; i += text.length; return text; };
  while (i < script.length) {
    skip(/[\s;{}!,~+$\d]*/y);
    if (i >= script.length) return false;
    const c = script[i];
    i += 1;
    if (c === '/' || c === '\\') {
      if (c === '\\') i += 1;
      past(c === '/' ? c : script[i - 1], true);
      if (i > script.length) return true;
      skip(/[IM]*/y);
    } else if (c === 's' || c === 'y') {
      const delimiter = script[i];
      i += 1;
      past(delimiter, c === 's');
      past(delimiter, false);
      if (i > script.length || /[we]/.test(skip(/\w*/y))) return true;
    } else if ('aicrR#'.includes(c)) past('\n', false);
    else if (':btT'.includes(c)) skip(/[ \t]*[^\s;}]*/y);
    else if (!'dDgGhHxpPnNlLqQzF='.includes(c)) return true;
  }
  return false;
}

/**
 * Whether awk text writes: print or printf followed by > or |, system() or getline. Text in awk's own
 * quotes and patterns does not count.
 */
function awkWrites(text) {
  // A quote or pattern that never closes is kept as it stands, and so is a comment, so what follows is still judged.
  const code = text.replace(/"(?:\\[\s\S]|[^"\\\n])*("?)|#[^\n]*|(^|[(,{}!~&|;\n][ \t]*)\/(?:\\.|\[[^\]\n]{0,99}\]|[^/\\\n])*(\/?)/g,
    (m, quote, lead, slash) => (quote || slash ? `${lead ?? ''}""` : m));
  if (/\bsystem\s*\(|\bgetline\b/.test(code)) return true;
  return code.split(/[;}]/).some((part) => { const at = part.search(/\bprintf?\b/); return at >= 0 && /[>|]/.test(part.slice(at)); });
}

/** git reads only with a reading subcommand, and branch, tag and remote only when they list. */
function gitReads(words) {
  const at = gitVerbAt(words);
  // A setting given on the command line can name a program to run.
  if (words.slice(0, Math.max(at, 0)).some((w) => /^(-c|--config-env)/.test(w))) return false;
  const sub = words[at] ?? '';
  if (!GIT_READ.has(sub)) return false;
  const rest = words.slice(at + 1);
  if (sub === 'grep' && rest.some((w) => /^(-[^-efABCm]*O|--op)/.test(w))) return false;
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
  if (FIRST_WRITE_VERBS.has(words[0])) return true;
  if (words.some((w, i) => /^(or|and)$/.test(words[i - 1] ?? '') && (WRITE_VERBS.has(w) || FIRST_WRITE_VERBS.has(w)))) return true;
  for (const [i, w] of words.entries()) {
    // Resolving a comment closes it; resolving a library or project looks up its id.
    if (w === 'resolve') return !/^(library|project)$/.test(words[i + 1] ?? '');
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
  if (typeof input.cwd !== 'string') delete input.cwd; // a crash here would let the call through
  const cfg = config(input, { readOnlyMarker: MARKER, readOnlyAgents: [] });
  // The helper's own transcript opens with its task prompt; the parent's would show the person's first message instead.
  const own = isHelper(input) ? helperTranscriptPath(input) : null;
  const transcript = own ? readText(own) : null;
  const reason = verdict(input, transcript, cfg);
  if (!reason) return;
  log('readonly-agent', 'deny', reason, input);
  deny(reason);
});
