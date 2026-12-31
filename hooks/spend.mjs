#!/usr/bin/env node
// spend: PreToolUse on Bash, and on connector tools whose name says they buy or create a billed
// resource (buy_*, create_project, create_branch, restore_project).
//
// WHAT IT STOPS: a command that will call a service billed per call, until a person approves the
// spend by typing the spend phrase (config `spendPhrase`, default `$`) as a line of its own.
//
// WHY IT READS CODE AND NOT A LIST OF COMMANDS: a list of "commands that cost money" is wrong the
// day it is written. So the guard follows what the command will actually run: a script file, code
// typed inline (`node -e`, a here-document), the npm script behind a name, a shell script's lines,
// and the relative imports of those files, to a fixed depth and at most about 60 files. It looks in
// that code for a paid call: a paid API host or a paid SDK call. A name alone bills nothing, so an
// address only counts when that file, or another file the command runs, can reach the network.
//
// READING IS NOT RUNNING: a command made only of readers (`cat`, `grep`, `git diff`, `node --check`)
// passes. One other program in it, or a `$( )`, and every script file named is taken as run.
// A test that swaps the paid client for a stand-in is refused too: the guard follows its imports.
//
// CONFIG: `paidPatterns`, extra regular expressions (as strings) for services you pay for; one that
// does not compile is matched letter for letter. `freeHosts`, hosts that look paid but are not (a
// proxy you already pay a flat fee for). A file that names a free host is exempt as a whole, even if
// it also calls a paid one. A `curl` typed straight into the command is not exempt.
//
// WHAT IT CANNOT SEE: a compiled binary, code fetched at run time, a URL or a script path assembled
// from pieces, installed packages, a script file with no extension or a .jsx or .tsx one, a workspace
// picked by name (`npm -w a`, `pnpm --filter a`), and a script written and run by the same command. A
// spending meter on the key itself is the backstop for those. A pasted line that is exactly the
// phrase counts as typed.
//
// FAILS CLOSED on a paid call whose transcript cannot be read; FAILS OPEN on a command it cannot
// parse at all, because a guard that stops every `ls` gets switched off.

import fs from 'node:fs';
import path from 'node:path';
import { isBuiltin } from 'node:module';
import { readInput, readText, typedPhrase, config, regexOf, deny, log, runGuard, projectDir } from './lib/io.mjs';
import { commandsIn, parseShell, stripMessages } from './lib/shell.mjs';

export const PAID = [
  { label: 'the Anthropic API', kind: 'address', re: /api\.anthropic\.com/ },
  { label: 'the Anthropic SDK', kind: 'call', re: /@anthropic-ai\/sdk|\bmessages\s*\.\s*(?:batches\s*\.\s*)?(create|stream)\s*\(/ },
  { label: 'the OpenAI API', kind: 'address', re: /api\.openai\.com/ },
  { label: 'the OpenAI SDK', kind: 'call', re: /\bchat\s*\.\s*completions\s*\.\s*create\s*\(/ },
  { label: 'the OpenAI SDK', kind: 'call', re: /\bresponses\s*\.\s*create\s*\(/, names: /\bopenai\b/i },
  { label: 'the Gemini SDK', kind: 'call', re: /\bgenerate(?:Content|_content)\s*\(/, names: /@google\/gen|google\.gen|google\s+import\s+genai/ },
  { label: 'OpenRouter', kind: 'address', re: /openrouter\.ai\/api/ },
  { label: 'the Gemini API', kind: 'address', re: /generativelanguage\.googleapis\.com/ },
  { label: 'the Perplexity API', kind: 'address', re: /api\.perplexity\.ai/ },
  { label: 'an AI SDK generation', kind: 'call', re: /\b(generateText|streamText|generateObject|streamObject)\s*\(/ },
];
const JS_NETWORK = /\bfetch\s*\(|(?:from|require\s*\(|import)\s*['"](?:node:)?(?:https?|http2|net|tls)['"]|['"](?:axios|undici|node-fetch|got|ky|openai)['"]/;
const PY_NETWORK = /(?:^|;)[ \t]*(?:import|from)\s+(?:[\w.]+(?:[ \t]+as[ \t]+\w+)?[ \t]*,[ \t]*)*(?:requests|httpx|aiohttp|openai|anthropic|google\.genai|google\.generativeai|google\s+import\s+genai|urllib\.request|urllib\s+import\s+request)\b/m;
// Every import and require: the name when it is written out, nothing when it is worked out as it runs.
const JS_IMPORT = /\b(?:from\s*|import\s*|(?:import|require)\s*\(\s*)['"]([^'"]+)['"]|\b(?:import|require)\s*\(\s*(?!['"\s)])/g;
/** Whether inline JavaScript can hold a paid client: it reaches the network or loads more than Node's own modules. */
const loadsClient = (text) => JS_NETWORK.test(text) || [...text.matchAll(JS_IMPORT)].some((m) => !isBuiltin(m[1] ?? ''));
const FETCHER = /\b(?:curl|wget)\b/;
const reachesNetwork = (text) => JS_NETWORK.test(text) || FETCHER.test(text) || PY_NETWORK.test(text);
const PAID_TOOL = /__(buy_\w+|create_project|create_branch|restore_project)$/;
// The same tool names on servers where they bill nothing.
const FREE_TOOL = /^mcp__[\w-]*(?:github[\w-]*__create_branch|linear[\w-]*__create_project)$/i;
const MAX_FILES = 60;
const MAX_FOLDERS = 8;
const SCRIPT = /\.(mjs|cjs|js|ts|mts|cts|sh|bash|py)$/;

function readFile(p) { try { return fs.statSync(p).isFile() ? fs.readFileSync(p, 'utf8') : null; } catch { return null; } }
function isFolder(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }

function resolveRel(from, spec) {
  const base = path.resolve(path.dirname(from), spec);
  for (const ext of ['', '.mjs', '.js', '.ts', '.cjs', '/index.mjs', '/index.js', '/index.ts']) {
    if (readFile(base + ext) !== null) return base + ext;
  }
  // TypeScript names the compiled file: './model.js' is model.ts on disk.
  const typed = base.replace(/\.([mc]?)js$/, '.$1ts');
  return readFile(typed) === null ? null : typed;
}

// ── Commands that only read ─────────────────────────────────────────────────────────────────────

const READERS = new Set(['cat', 'head', 'tail', 'grep', 'rg', 'wc', 'ls', 'stat', 'diff', 'rm', 'cp', 'mv', 'chmod', 'echo', 'cd']);
const GIT_READERS = new Set(['add', 'diff', 'log', 'show', 'status', 'commit']);
// Python checkers that never load the code they check. mypy and flake8 can load plugins, so they are not here.
const PY_CHECKERS = new Set(['ruff', 'black', 'isort', 'pyright']);
// Options that make a checker or a search load or run the file they name.
const LOADS = /^(?:-[cf]|--(?:config|format|parser|plugin|rulesdir|resolve-plugins-relative-to|pre)(?:=.*)?)$/;

/** Whether one command, as plain words, only reads, moves or checks the files it names. */
function reads([name, ...args]) {
  if (name === 'npx') [name, ...args] = args;
  if (name === 'eslint' || name === 'prettier') return !args.some((a) => LOADS.test(a));
  if (name === 'git') return GIT_READERS.has(args[args[0] === '-C' ? 2 : 0]);
  if (name === 'node') return args[0] === '--check' && !args.slice(1).some((a) => a.startsWith('-'));
  if (/^python[\d.]*$/.test(name)) return args[0] === '-m' && (args[1] === 'py_compile' || PY_CHECKERS.has(args[1]));
  if (PY_CHECKERS.has(name)) return true;
  return READERS.has(name) && !(name === 'rg' && args.some((a) => LOADS.test(a) && a.startsWith('--pre')));
}

/** Whether every command in a text only reads, with nothing run inside a word. A setting in front (`PAGER=… git log`) is not a reader. */
function onlyReads(command) {
  const text = stripMessages(command);
  return !/\$\(|`|[<>]\(/.test(text) && parseShell(text).every((c) => reads(c.words.map((w) => w.text)));
}

// ── Following what runs ─────────────────────────────────────────────────────────────────────────

/** What a command will run: `files` (path to the depth it was reached at), inline `code`, and npm script `lines`. */
export function whatRuns(command, cwd, project = cwd) {
  const run = { files: new Map(), scripts: new Map(), code: [], lines: [], project };
  followCommand(String(command), [cwd], run, 0);
  return run;
}

/** Note `key` as reached at this depth; false when it was already reached at this depth or a shallower one. */
function reach(map, key, depth) {
  if ((map.get(key) ?? Infinity) <= depth) return false;
  map.set(key, depth);
  return true;
}

/**
 * Follow a shell text. `dirs` starts with the folder it runs in and holds the folders `cd` led to
 * before it. It is read twice: every word in the first folder, whatever stands around it, then the
 * commands the shell would really run, in every folder.
 */
function followCommand(command, dirs, run, depth) {
  if (depth > 4 || run.files.size > MAX_FILES) return;
  for (const seg of command.split(/&&|\|\||[;|\n]/)) {
    const words = seg.trim().split(/\s+/).map((w) => w.replace(/^["']|["']$/g, ''));
    const npm = words.findIndex((w) => w === 'npm' || w === 'pnpm' || w === 'yarn');
    if (npm >= 0) followNpm(words[npm + 1] === 'run' || words[npm + 1] === 'run-script' ? words[npm + 2] : words[npm + 1], dirs[0], run, depth);
    followWords(words, dirs.slice(0, 1), run, depth);
  }
  const at = [...dirs];
  const text = command.replace(/\$(?:PWD\b|\{PWD\})/g, () => dirs[0]).replace(/\$(?:CLAUDE_PROJECT_DIR\b|\{CLAUDE_PROJECT_DIR\})/g, () => run.project);
  for (const c of commandsIn(text)) {
    if (c.name === 'cd') {
      const to = c.args.find((a) => !a.startsWith('-'));
      for (const d of to ? [...at] : []) {
        const f = path.resolve(d, to);
        if (at.length < MAX_FOLDERS && !at.includes(f) && isFolder(f)) at.push(f);
      }
      continue;
    }
    const npm = npmCall(c.name, c.args);
    if (npm) for (const d of at) followNpm(npm.script, npm.folder ? path.resolve(d, npm.folder) : d, run, depth, npm.around);
    // This second reading adds refusals, so it leaves out commands that never run the file they name.
    if (!c.name || reads([c.name, ...c.args]) || /^(?:sed|awk|find|git|gh|touch|mkdir|less|sort|tee|test|\[|tar|zip)$/.test(c.name)) continue;
    followWords([c.path, ...c.args, ...c.redirects.filter((r) => r.op === '<' && r.target).map((r) => r.target.text)], at, run, depth);
    followInline(c, at, run, depth);
  }
}

function followWords(words, dirs, run, depth) {
  for (const w of words) if (SCRIPT.test(w)) for (const d of dirs) followFile(path.resolve(d, w), dirs, run, depth + 1);
}

/** The package script a command names: { script, folder, around }, or null. `around`: npm also runs pre<name> and post<name>. */
function npmCall(name, args) {
  if (name === 'node') {
    const k = args.findIndex((a) => /^--run(?:=|$)/.test(a));
    return k < 0 ? null : { script: args[k].slice(6) || args[k + 1] };
  }
  if (!/^(?:npm|pnpm|yarn|bun)$/.test(name)) return null;
  let folder = null;
  const plain = [];
  for (let i = 0; i < args.length && args[i] !== '--'; i += 1) {
    const a = args[i];
    const f = /^(?:-C|--prefix|--cwd|--dir)(?:=(.*))?$/.exec(a);
    if (/^(?:-w|-ws|-r|-F|--filter|--workspaces?|--recursive)(?:=|$)/.test(a)) return null; // another package's script
    if (f) { if (f[1] === undefined) i += 1; folder = f[1] ?? args[i]; } else if (a === '--loglevel') i += 1; else if (!a.startsWith('-')) plain.push(a);
  }
  const byRun = plain[0] === 'run' || plain[0] === 'run-script';
  if (name === 'bun' && !byRun) return null;
  const script = byRun ? plain[1] : plain[0] === 't' ? 'test' : plain[0];
  return { script, folder, around: name === 'npm' && (byRun || /^(?:test|start|stop|restart)$/.test(script)) };
}

function followNpm(script, dir, run, depth, around = false) {
  if (!script || !reach(run.scripts, `${dir}\0${script}\0${around}`, depth)) return;
  let home = dir;
  while (readFile(path.join(home, 'package.json')) === null) {
    if (path.dirname(home) === home) return;
    home = path.dirname(home);
  }
  let scripts = {};
  try { scripts = JSON.parse(readFile(path.join(home, 'package.json'))).scripts ?? {}; } catch { return; }
  for (const name of around ? [`pre${script}`, script, `post${script}`] : [script]) {
    const line = Object.hasOwn(scripts, name) ? scripts[name] : null;
    if (typeof line !== 'string' || onlyReads(line)) continue;
    run.lines.push(line);
    followCommand(line, [home], run, depth + 1);
  }
}

/** Code handed to an interpreter as text: -e, -c, a here-document; and the module `python -m` names. */
function followInline(c, dirs, run, depth) {
  // The interpreter may stand behind a runner (`uv run python -c`, `npx tsx -e`), as a script file may.
  const words = [c.name, ...c.args];
  const at = words.findIndex((w) => /^(?:python[\d.]*|node|bun|tsx)$/.test(path.basename(w)));
  if (at < 0) return;
  const py = /^python/.test(path.basename(words[at]));
  const args = words.slice(at + 1);
  if (py && args.includes('-m')) for (const d of dirs) for (const f of pyFiles(d, args[args.indexOf('-m') + 1] ?? '', '__main__')) followFile(f, dirs, run, depth + 1);
  const flag = args.findIndex((a) => (py ? /^-[a-zA-Z]*c$/ : /^(?:-e|-p|-pe|--eval|--print)$/).test(a));
  const texts = flag >= 0 ? [args[flag + 1] ?? ''] : [];
  const joined = py ? undefined : args.find((a) => a.startsWith('--eval='));
  if (joined) texts.push(joined.slice('--eval='.length));
  // With a script named, what comes in on standard input is that script's data. A lone `-` names
  // standard input as the script, whatever follows it.
  const first = args.find((a) => a === '-' || !a.startsWith('-'));
  if (first === undefined || (first === '-' && flag < 0)) for (const t of [...c.heredocs, ...c.redirects.filter((r) => r.op === '<<<' && r.target).map((r) => r.target.text)]) texts.push(t);
  for (const text of texts) {
    run.code.push({ text, py });
    for (const d of dirs) followImports(text, path.join(d, py ? 'inline.py' : 'inline.mjs'), dirs, run, depth + 1);
  }
}

function followFile(f, dirs, run, depth) {
  if (run.files.size > MAX_FILES || depth > 6) return;
  const text = readFile(f);
  if (text === null || !reach(run.files, f, depth)) return;
  if (/\.(sh|bash)$/.test(f)) {
    // `$(dirname "$0")` is the script's own folder.
    followCommand(text.replace(/\$\(\s*dirname\s+(?:--\s+)?"?\$(?:0|\{?BASH_SOURCE(?:\[0\])?\}?)"?\s*\)/g, () => path.dirname(f)), dirs, run, depth + 1);
  } else followImports(text, f, dirs, run, depth);
}

function followImports(text, f, dirs, run, depth) {
  if (f.endsWith('.py')) {
    for (const m of text.matchAll(/(?:^|;)[ \t]*(?:from[ \t]+(\.{0,5})([\w.]*)[ \t]+import[ \t]+\(?([\w \t,]*)|import[ \t]+([\w., \t]+))/gm)) {
      const first = (list) => list.split(',').map((x) => x.trim().split(/\s/)[0]).filter(Boolean);
      const modules = m[4] ? first(m[4]) : [m[2], ...first(m[3]).map((n) => (m[2] ? `${m[2]}.${n}` : n))].filter(Boolean);
      const folders = m[1] ? [path.resolve(path.dirname(f), '../'.repeat(m[1].length - 1))] : new Set([path.dirname(f), ...dirs]);
      for (const d of folders) for (const mod of modules) for (const r of pyFiles(d, mod, '__init__')) followFile(r, dirs, run, depth + 1);
    }
    return;
  }
  for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g)) {
    const r = resolveRel(f, m[1]);
    if (r) followFile(r, dirs, run, depth + 1);
  }
}

/** Where a dotted Python module can live in a folder: its own file, or the file that opens its package. */
function pyFiles(dir, mod, opener) {
  const p = path.join(dir, ...mod.split('.'));
  return [`${p}.py`, path.join(p, `${opener}.py`)];
}

// ── Judging it ──────────────────────────────────────────────────────────────────────────────────

/** The built-in paid services and the configured ones. */
function paidList(cfg) {
  const own = (cfg.paidPatterns ?? []).map((s) => ({ label: `a configured paid service (${s})`, kind: 'address', re: regexOf(s) ?? regexOf(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }));
  return [...PAID, ...own];
}
const names = (p, text) => p.re.test(text) && (!p.names || p.names.test(text));

/** The paid service that what runs can reach, or null. */
export function paidIn(run, cfg) {
  const list = paidList(cfg);
  const isFree = (text) => (cfg.freeHosts ?? []).some((h) => text.includes(h));
  const files = [...run.files.keys()].map((file) => ({ file, text: readFile(file) ?? '' }));
  const network = files.some(({ text }) => reachesNetwork(text));
  for (const { file, text } of files) {
    const p = !isFree(text) && list.find((x) => names(x, text) && (x.kind === 'call' || network));
    if (p) return { label: p.label, file };
  }
  for (const { text, py } of run.code) {
    // Inline code often only asks which version of a package is installed, or edits a file that holds
    // a paid call as text. So the package name alone does not count, and the code must load a client.
    const code = text.replaceAll('@anthropic-ai/sdk', '');
    const p = !isFree(text) && list.find((x) => names(x, code) && (py ? PY_NETWORK.test(code) : x.kind === 'call' ? loadsClient(text) : JS_NETWORK.test(code)));
    if (p) return { label: p.label, file: null };
  }
  for (const line of run.lines) {
    const p = !isFree(line) && FETCHER.test(line) && list.find((x) => names(x, line));
    if (p) return { label: p.label, file: null };
  }
  return null;
}

export function verdict(input, transcriptText, cfg) {
  const tool = String(input?.tool_name ?? '');
  let found = null;
  if (PAID_TOOL.test(tool) && !FREE_TOOL.test(tool)) found = { label: `a billed resource (${tool.split('__').pop()})`, file: null };
  else if (tool === 'Bash') {
    const cmd = String(input?.tool_input?.command ?? '');
    if (onlyReads(cmd)) return null;
    // A commit or pull-request message is words about a command; what the shell would run inside one is kept.
    const said = stripMessages(cmd);
    const direct = /\b(curl|wget|http)\b/.test(said) && paidList(cfg).find((p) => names(p, said));
    found = direct ? { label: direct.label, file: null } : paidIn(whatRuns(cmd, input?.cwd || projectDir(input), projectDir(input)), cfg);
  }
  if (!found) return null;
  const phrase = cfg.spendPhrase || '$';
  if (transcriptText && typedPhrase(transcriptText, phrase)) return null;
  return `Refused: this run can call ${found.label}${found.file ? ` (from ${path.basename(found.file)})` : ''}, which bills per call. `
    + `Say in your reply what it costs and why, and stop. A person approves by typing ${phrase} on a line of its own. If a free route exists, use it instead and do not ask.`;
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input) return;
  if (typeof input.cwd !== 'string') delete input.cwd; // a folder that is not text would crash the guard
  const cfg = config(input, { spendPhrase: '$', paidPatterns: [], freeHosts: [] });
  const transcript = input.transcript_path ? readText(input.transcript_path) : null;
  const reason = verdict(input, transcript, cfg);
  if (!reason) return;
  log('spend', 'deny', reason, input);
  deny(reason);
});
