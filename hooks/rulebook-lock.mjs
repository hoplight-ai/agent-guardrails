#!/usr/bin/env node
// rulebook-lock: PreToolUse on Write, Edit, MultiEdit, NotebookEdit and Bash.
//
// WHAT IT STOPS: an agent changing the files that govern agents: the harness settings, the guards
// themselves, the project instruction files, and this package's config. A guard an agent can edit
// is a guard the agent it stops can switch off in an ordinary commit.
//
// THE UNLOCK: a person types the rulebook phrase (config `rulebookPhrase`) as a message of its own
// in this session. With no phrase configured, the protected files cannot be changed by an agent at
// all; a person edits them by hand.
//
// WHAT IT READS IN A SHELL COMMAND: a protected path, or a folder holding one, named together with
// something that writes: a redirect, tee, cp, mv, install, ln, rm, chmod, truncate, dd, patch, rsync,
// touch, sed -i, perl -i or -e, code handed to node, python or ruby on the command line, in a
// here-document or through a pipe, shell text piped to a shell, curl -o and -O, wget -O, tar -x with -C,
// unzip -d, prettier --write, and the git verbs checkout, restore, apply, am, stash, reset, mv and rm.
// A source copied into a folder is read under its own name there (`cp -r ../x/.claude .`). The command is read where it
// really runs: past sudo, env and xargs, inside `bash -c "..."`, eval, ( ) and backticks, by its full
// path (/bin/rm) and across lines joined with a backslash. Paths are resolved from where the command
// stands, including after a `cd` or `git -C`, with $CLAUDE_PROJECT_DIR, $HOME, $PWD and a leading ~
// expanded and quotes and backslashes inside a name spliced out (`.clau"de"`), and compared without
// regard to letter case. A link is followed to the file it names. A protected path under any folder
// (`/elsewhere/.claude/settings.json`), and its whole folder (`rm -rf ~/.claude`), count too. A
// wildcard given to cp, mv, rm and the like counts when it names a protected file on disk
// (`.claude/settings.js*`, `*.md` beside CLAUDE.md). git's own options before the verb
// (`git -C . checkout`) are read through, and find with -delete or -exec counts as a write. A commit
// or pull-request message is not read, unless the shell would run something inside it.
//
// BROADER THAN EXACT: a command that writes nothing passes, even when it names a protected file (cat,
// head, grep with a quoted pattern such as "->"). Output sent to /dev/null is not a write. A command
// that writes anything while naming a protected path is refused, even when the write lands elsewhere
// (`echo "see CLAUDE.md" > notes.txt`). So is a read whose text looks like a write
// (`awk 'length > 100' CLAUDE.md`, `grep tee CLAUDE.md`). The phrase unlocks it.
//
// NOT SEEN: it reads the command as typed. A program not listed above that writes a file it is given
// (`python3 fix.py CLAUDE.md`, `eslint --fix`, `tar -x` or `wget` without the option named above) passes.
// A script file that writes a protected path, run by name, a path built from pieces at run time, a
// variable other than those above, or a wildcard handed to a redirect, an interpreter or prettier is
// not seen. Nor is another git verb that writes (clone into a protected folder, submodule deinit,
// diff --output, merge-file), a folder that holds a CLAUDE.md further down (`rm -rf docs`), a git command given
// the whole tree (`git checkout .`), `git clean`, or a name written with [ ], { }, a
// wildcard folder (`*/*.md`) or a pattern given to find or git.
//
// The Write and Edit tools are judged by project paths, except CLAUDE.md, which is refused anywhere:
// `~/.claude/settings.json` outside the project is refused to a shell command and not to them.
//
// PROTECTED BY DEFAULT (config `protectedPaths`, globs relative to the project):
//   .claude/settings.json, .claude/settings.local.json, .claude/hooks/**, .claude/guardrails.json,
//   **/CLAUDE.md, and the folder this guard itself runs from.
// ALWAYS PROTECTED: the session's own record (the transcript file the harness names on the call, and
// a helper's own). Every guard reads what the person typed from it, so a line an agent adds to it
// would count as typed. The limits under NOT SEEN hold for it too: a script that writes it, or its
// path written with a wildcard or built from pieces, is not seen.
//
// FAILS CLOSED on a protected write whose transcript cannot be read, and on a writing command that
// names more folders and words than it can read in time.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readInput, readText, typedPhrase, config, deny, log, runGuard, projectDir, helperTranscriptPath } from './lib/io.mjs';
import { relToProject, matchesAny, holdsAny, pathWords, globRe } from './lib/paths.mjs';
import { gitRe, stripMessages, parseShell, commandsIn, programAt, gitVerbAt } from './lib/shell.mjs';

const HOOKS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PROTECTED = ['.claude/settings.json', '.claude/settings.local.json', '.claude/hooks/**', '.claude/guardrails.json', '**/CLAUDE.md', 'CLAUDE.md'];

const WRITES = new RegExp([
  /(^|[^<>&\d])>>?(?!&)/.source,
  /\btee\b/.source,
  /(^|[\s;&|(])(cp|mv|install|ln|rm|rmdir|chmod|chown|truncate|unlink|dd|patch|rsync|touch)\s/.source,
  gitRe(String.raw`(checkout|restore|apply|am|stash(?!\s+(?:list|show)\b)|reset|mv|rm)\b`).source,
].join('|'));

// Programs that write only with an option: the program, the option after it, and where the command ends.
const LINE = /[|;&\n]/;
const SED_IN_PLACE = [/\bsed\b/, /\s-[a-zA-Z]*i|--in-place/, LINE];
const WITH_OPTION = [
  SED_IN_PLACE,
  [/\bperl\b/, /\s-[a-zA-Z]*[ie]/, LINE],
  [/\b(node|deno|bun)\b/, /\s(-e|-p|--eval|--print)\b/, LINE],
  [/\b(python3?|ruby)\b/, /\s-[ce]\b/, LINE],
  [/\b(python3?|ruby|node|perl|deno|bun|bash|sh|zsh)\b/, /<<|\s-(?=\s|$)/, LINE],
  [/\bfind\b/, /\s-(delete|exec|execdir|ok|okdir|fprint|fls)\b/, /[|;&]/],
];
const optionAfter = (cmd, [program, option, ends]) => cmd.split(ends).some((part) => {
  const at = part.search(program);
  return at >= 0 && option.test(part.slice(at));
});
const writes = (cmd) => WRITES.test(cmd) || WITH_OPTION.some((w) => optionAfter(cmd, w));

const CASELESS = { caseless: true };
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const under = (p, dir) => p.toLowerCase().startsWith(dir.toLowerCase() + path.sep);

/** The path with every link in it followed. A part that does not exist yet stays as written. */
function followed(abs) {
  let rest = '';
  for (let p = abs; ; p = path.dirname(p)) {
    try { return path.join(fs.realpathSync(p), rest); } catch { /* not there: try the folder above */ }
    if (p === path.dirname(p)) return abs;
    rest = path.join(path.basename(p), rest);
  }
}

// Paths are compared without regard to letter case: on a default macOS or Windows disk,
// `.claude/Settings.json` is the same file as `.claude/settings.json`.
function isProtected(p, base, project, globs) {
  if (!p) return false;
  const abs = path.resolve(base, String(p));
  const rel = relToProject(abs, project);
  if (!rel) return false;
  return matchesAny(rel, globs, CASELESS) || same(abs, HOOKS_DIR) || under(abs, HOOKS_DIR);
}

/** The same question for one file the Write and Edit tools name, asked of the path as written and of where its links lead. */
function fileProtected(p, base, project, globs) {
  if (!p) return false;
  return isProtected(p, base, project, globs) || isProtected(followed(path.resolve(base, String(p))), base, followed(project), globs);
}

/** The command with the variables an agent names a project by expanded, and empty quotes (`.clau""de`) spliced out. */
function expand(cmd, project, cwd) {
  const home = process.env.HOME || '';
  return cmd
    .replace(/\$\{?CLAUDE_PROJECT_DIR\}?/g, project)
    .replace(/\$\{?PWD\}?/g, cwd)
    .replace(/\$\{?HOME\}?/g, home)
    .replace(/(^|[\s=:'"(])~(?=\/|\s|$)/g, `$1${home}`)
    // The run is matched once and the next letter looked at after: tried from every pair, a long run takes seconds.
    .replace(/(?:""|'')+/g, (m, at, s) => (/[\w./-]/.test(s[at + m.length] ?? '') ? '' : m));
}

// The writers that take their targets as arguments, where a wildcard can name a protected file.
const MOVES = /(^|[\s;&|(])(cp|mv|install|ln|rm|rmdir|chmod|chown|truncate|unlink|rsync|touch|tee)\s/;

/**
 * True when a wildcard path (`.claude/settings.js*`, `*.md` beside CLAUDE.md) names a protected file.
 * A wildcard in the last part is matched against what is on disk in that folder, so `rm -rf dist/*`
 * passes unless dist holds a protected file. A folder that does not exist, or a wildcard in a folder
 * part, is matched against the protected paths as written.
 */
function wildcardReaches(abs, project, globs) {
  const dir = path.dirname(abs);
  const base = path.basename(abs);
  if (!/[*?[]/.test(dir)) {
    let entries = null;
    try { entries = fs.readdirSync(dir); } catch { entries = null; }
    if (entries) {
      const re = globRe(base, 'i');
      return entries.some((e) => {
        if (!re.test(e)) return false;
        const rel = relToProject(path.join(dir, e), project);
        return matchesAny(rel, globs, CASELESS) || holdsAny(rel, globs, CASELESS) || isProtected(e, dir, project, globs);
      });
    }
  }
  const word = globRe(relToProject(abs, project), 'i');
  return globs.some((gl) => !/[*?]/.test(gl) && word.test(gl));
}

/** Every folder a shell command may be standing in when it writes: where it started, and each `cd` or `pushd` target. */
function standingIn(cmd, start) {
  const dirs = [start];
  let here = start;
  for (const seg of String(cmd).split(/&&|\|\||[;|\n]/)) {
    const m = seg.trim().match(/^(?:cd|pushd)\s+("[^"]*"|'[^']*'|\S+)/);
    if (!m) continue;
    here = path.resolve(here, m[1].replace(/^["']|["']$/g, '').replace(/^~(?=\/|$)/, process.env.HOME || '~'));
    dirs.push(here);
  }
  return dirs;
}

// ── What each command really writes ─────────────────────────────────────────────────────────────
// The raw text above is read broadly. These read the parsed command, so they can name its targets.

const ALL_ARGS = /^(rm|rmdir|unlink|mv|chmod|chown|truncate|touch|tee|patch)$/;
const LAST_ARG = /^(cp|install|ln|rsync)$/;
const FED_BY_XARGS = /^(rm|rmdir|unlink|mv|chmod|chown|truncate|touch)$/;
const REPLACES_LINK = /^(rm|rmdir|unlink|mv|ln|git)$/;
const INTERPRETER = /^(python[\d.]*|node|deno|bun|ruby|perl)$/;
const SHELL = /^(sh|bash|zsh|dash|ksh)$/;
const CODE_FLAG = /^(-[a-zA-Z]*[cepi][a-zA-Z]*|--eval|--print)$/;
const IN_PLACE = /^(-[a-zA-Z]*i|--in-place)/;

const plain = (args) => args.filter((a) => !a.startsWith('-'));
/** Add every item, one at a time: a command can hold more words than a single call takes as arguments. */
const add = (to, items) => { for (const x of items) to.push(x); };

/** The values of an option: short, alone or closing a cluster (`-o F`, `-oF`, `-sLo F`), or long (`--output F`, `--output=F`). */
function valuesOf(args, letter, long) {
  const cluster = new RegExp(`^-[a-zA-Z#]*?${letter}(.*)$`);
  return args.flatMap((a, i) => {
    if (a === long) return [args[i + 1]];
    if (a.startsWith(`${long}=`)) return [a.slice(long.length + 1)];
    const m = a.startsWith('--') ? null : cluster.exec(a);
    return m ? [m[1] || args[i + 1]] : [];
  });
}

/** The files a download, an unpacker or prettier is told to write. */
function filled(name, args) {
  if (name === 'curl') {
    const to = valuesOf(args, 'o', '--output');
    if (args.some((a) => /^(-[fsSLkgivIjNRJ#0-9]*O|--remote-name)/.test(a))) add(to, args.map((a) => a.split(/[?#]/)[0]).filter((a) => /[^/]\/[^/]+$/.test(a)).map((a) => path.posix.basename(a)));
    const dir = valuesOf(args, '(?!)', '--output-dir').at(-1);
    return dir ? to.filter(Boolean).map((f) => path.isAbsolute(f) ? f : path.join(dir, f)) : to;
  }
  if (name === 'wget') return valuesOf(args, 'O', '--output-document');
  if (name === 'tar') return /^-?[a-eg-zA-Z]*x/.test(args[0] ?? '') || args.some((a) => /^(-[a-eg-zA-Z]*x|--extract$|--get$)/.test(a)) ? valuesOf(args, 'C', '--directory') : [];
  if (name === 'unzip') return args.some((a) => /^-[a-ce-zA-Z]*[lptvzZ]/.test(a)) ? [] : valuesOf(args, 'd', '--d');
  const words = [name, ...args];
  const at = /^(prettier|npx|bunx|pnpm|yarn|npm|bun)$/.test(name) ? words.findIndex((w) => /^prettier(@|$)/.test(path.basename(w))) : -1;
  return at >= 0 && words.some((w) => /^(-w|--write)$/.test(w)) ? plain(words.slice(at + 1)) : [];
}

/** The words one command writes to, when its name and options say so. */
function writtenBy({ name, args, redirects }) {
  const to = redirects.filter((r) => r.target && r.op.includes('>') && !(r.op === '>&' && /^(\d+-?|-)$/.test(r.target.text))).map((r) => r.target.text);
  if (ALL_ARGS.test(name)) add(to, plain(args));
  if (LAST_ARG.test(name) || name === 'mv') {
    const t = name === 'rsync' ? -1 : args.indexOf('-t');
    const long = args.find((a) => a.startsWith('--target-directory='));
    const into = t >= 0 ? args[t + 1] : long ? long.slice(long.indexOf('=') + 1) : plain(args).at(-1);
    to.push(into);
    // Copied into a folder, a source keeps its name: `cp -r ../x/.claude .` writes ./.claude.
    if (into) for (const from of plain(args)) if (from !== into && !/[*?[\]{}$`]/.test(from) && !(name === 'rsync' && from.endsWith('/'))) to.push(path.join(into, path.basename(from)));
  }
  add(to, filled(name, args));
  if (name === 'dd') add(to, args.filter((a) => a.startsWith('of=')).map((a) => a.slice(3)));
  if (/^(sed|perl|ruby)$/.test(name) && args.some((a) => IN_PLACE.test(a))) add(to, plain(args));
  if (name === 'git') {
    const [verb, ...rest] = args.slice(Math.max(gitVerbAt(args), 0));
    const unstage = verb === 'restore' && rest.some((a) => /^(-S|--staged)$/.test(a)) && !rest.some((a) => /^(-W|--worktree)$/.test(a));
    // The word after these names a branch or is a message, not a file.
    const label = { checkout: /^(-b|-B|--orphan)$/, stash: /^(-m|--message)$/ }[verb];
    const files = rest.filter((a, k) => !label?.test(rest[k - 1] ?? ''));
    if (/^(checkout|restore|stash|mv|rm)$/.test(verb) && !unstage && !(verb === 'stash' && /^(list|show)$/.test(rest[0]))) add(to, plain(files));
  }
  return to.filter(Boolean);
}

/** The words that may be written: code handed to an interpreter, and what a pipe feeds to one or to `xargs rm`. */
function maybeWritten(commands, i) {
  const { name, args, piped } = commands[i];
  if (name === 'node' && args.some((a) => /^(-c|--check|-v|--version)$/.test(a))) return []; // these run no code
  const runs = INTERPRETER.test(name);
  const code = runs && args.some((a) => CODE_FLAG.test(a));
  const words = code ? pathWords(args.join(' ')) : [];
  // A shell fed by a pipe runs the text it is fed, like an interpreter.
  if (piped && (FED_BY_XARGS.test(name) || ((runs || SHELL.test(name)) && !code && !plain(args).length))) {
    let k = i;
    do { k -= 1; if (k >= 0) add(words, pathWords([...commands[k].args, ...commands[k].heredocs].join(' ').replace(/\\[nrt]/g, ' '))); } while (k >= 0 && commands[k].piped);
  }
  return words;
}

/** Whether a path is a folder holding this guard's own: below the project, or when the guards live elsewhere, the folder they sit in. */
function holdsGuards(abs, project) {
  const hooks = followed(HOOKS_DIR);
  if (!under(hooks, abs) || same(abs, project) || under(project, abs)) return false;
  return under(abs, project) || same(abs, path.dirname(hooks));
}

/** Whether a path a command writes to is protected, holds something protected, or is a protected folder of another project. */
function writeReaches(abs, project, globs) {
  const rel = relToProject(abs, project);
  if (isProtected(abs, project, project, globs) || holdsAny(rel, globs, CASELESS) || holdsGuards(abs, project)) return true;
  const slashed = `/${rel}`.toLowerCase();
  return globs.some((gl) => {
    const folder = gl.startsWith('**') || !gl.includes('/') ? '' : path.posix.dirname(gl).toLowerCase();
    return matchesAny(rel, [`**/${gl}`], CASELESS) || (folder && !/[*?]/.test(folder) && slashed.endsWith(`/${folder}`));
  });
}

/** The first protected path the parsed commands write to, or null. */
function parsedHit(commands, cwd, project, globs, open) {
  const real = followed(project);
  const reaches = (abs, name) => writeReaches(abs, project, globs)
    || writeReaches(REPLACES_LINK.test(name) ? path.join(followed(path.dirname(abs)), path.basename(abs)) : followed(abs), real, globs);
  const dirs = new Set([cwd]);
  let here = cwd;
  for (const [i, c] of commands.entries()) {
    if (c.name === 'cd' || c.name === 'pushd') {
      const to = c.args.find((a, k) => a !== '--' && (!a.startsWith('-') || c.args[k - 1] === '--'));
      if (to) here = path.resolve(here, open(to));
      if (to && fs.existsSync(here)) dirs.add(here); // nothing under a folder that is not there is protected
      continue;
    }
    let stands = [...dirs];
    if (c.name === 'git') for (let k = 0; k < gitVerbAt(c.args); k += 1) if (c.args[k] === '-C') stands = stands.map((d) => path.resolve(d, open(c.args[k + 1])));
    const wild = ALL_ARGS.test(c.name) || LAST_ARG.test(c.name);
    for (const typed of writtenBy(c)) {
      for (const d of stands) {
        const w = expand(typed, project, d); // $PWD is the folder the command stands in
        if (/^\.\/?$/.test(w)) break; // the whole folder it stands in: see NOT SEEN
        const abs = path.resolve(d, w);
        if (reaches(abs, c.name)) return w;
        if (wild && /[*?]/.test(w) && (wildcardReaches(abs, project, globs) || onDisk(abs).some((e) => holdsGuards(followed(e), real)))) return w;
      }
    }
    for (const w of maybeWritten(commands, i)) if (stands.some((d) => named(expand(w, project, d), d, project, globs))) return open(w);
  }
  return null;
}

/** The files a wildcard in the last part of a path names. */
function onDisk(abs) {
  const dir = path.dirname(abs);
  const re = globRe(path.basename(abs), 'i');
  try { return fs.readdirSync(dir).filter((e) => re.test(e)).map((e) => path.join(dir, e)); } catch { return []; }
}

/** Whether a word, read from a folder, names a protected path or a folder holding one. */
function named(w, dir, project, globs) {
  if (w.includes('/') && globs.some((gl) => globRe(gl.startsWith('**/') ? gl : `**/${gl}`, 'i').test(w.replace(/\\/g, '/')))) return true;
  return isProtected(w, dir, project, globs) || holdsAny(relToProject(path.resolve(dir, w), project), globs, CASELESS);
}

/**
 * The command as the raw write test reads it: output sent to /dev/null and the quoted arguments of
 * grep and rg removed. They stay when a shell in the same command might run what grep prints.
 */
function quiet(cmd) {
  const commands = parseShell(cmd).map((c) => {
    const at = programAt(c.words.map((w) => w.text));
    return { name: at < 0 ? '' : path.basename(c.words[at].text), words: c.words.slice(at + 1) };
  });
  let text = cmd;
  if (!commands.some((c) => /^(sh|bash|zsh|dash|ksh|eval|source|\.)$/.test(c.name))) {
    const spans = commands.filter((c) => /^(grep|rg)$/.test(c.name)).flatMap((c) => c.words).filter((w) => w.quoted && !w.live);
    for (const w of spans.sort((a, b) => b.start - a.start)) text = `${text.slice(0, w.start)}_${text.slice(w.end)}`;
  }
  return text.replace(/(?:\d|&)?>>?\|?\s*\/dev\/null(?=[\s;&|)"'`]|$)/g, ' ');
}

/**
 * Whether a plain word read from this folder could name something it does not name from the starting
 * folder: the folder is on disk, or lies on the way to a protected path. Without this, a command with
 * hundreds of `cd`s takes minutes to read.
 */
function mayMatter(dir, project, globs) {
  if (fs.existsSync(dir)) return true;
  const rel = `${relToProject(dir, project)}/`.toLowerCase();
  return globs.some((gl) => {
    const fixed = gl.split(/[*?]/)[0].toLowerCase();
    const folder = fixed.slice(0, fixed.lastIndexOf('/') + 1);
    return folder ? folder.startsWith(rel) || rel.startsWith(folder) : gl.replace(/^\*\*\//, '').includes('/');
  });
}

const READ_LIMIT = 4_000_000;

/** The first protected path the raw text names beside something that writes, or null. */
function rawHit(cmd, cwd, project, globs) {
  if (!writes(quiet(cmd))) return null;
  const dirs = [...new Set(standingIn(cmd, cwd))];
  const near = dirs.filter((d) => d === cwd || mayMatter(d, project, globs));
  // The folder a `cd` names is where the command stands, not what it writes.
  const acted = cmd.replace(/(^|&&|\|\||[;|\n])\s*(?:cd|pushd)\s+("[^"]*"|'[^']*'|\S+)/g, '$1');
  // To the shell, .clau"de, .clau'de' and .clau\de all name .claude: read the words with every quote
  // and backslash removed too.
  const words = new Set([...pathWords(acted), ...pathWords(acted.replace(/["'\\]/g, ''))]);
  const moves = MOVES.test(cmd) || optionAfter(cmd, SED_IN_PLACE);
  const from = (w) => (path.isAbsolute(w) ? [cwd] : w.includes('..') ? dirs : near);
  // Every word is read from every folder it may stand in. Past this much text the reading outlasts the
  // time a hook is given, and a hook that does not answer lets the call through: refuse unread.
  const length = (list) => list.reduce((n, d) => n + d.length, 0);
  const size = new Map([[dirs, length(dirs)], [near, length(near)]]);
  let load = 0;
  for (const w of words) { const list = from(w); load += (size.get(list) ?? cwd.length) + list.length * w.length; }
  if (load > READ_LIMIT) return `a command naming ${dirs.length} folders and ${words.size} words, more than this guard reads; one of them may be a file that`;
  for (const w of words) {
    for (const d of from(w)) {
      if (named(w, d, project, globs)) return w;
      if (moves && /[*?[]/.test(w) && wildcardReaches(path.resolve(d, w), project, globs)) return w;
    }
  }
  // Standing inside a protected folder (`cd .claude/hooks`), any write may land on a protected file.
  const inside = dirs.find((d) => d !== cwd && (matchesAny(`${relToProject(d, project)}/x`, globs, CASELESS) || isProtected('x', d, project, globs)));
  return inside ? relToProject(inside, project) : null;
}

export function target(input, project, list) {
  const globs = list.map((gl) => gl.replace(/^(\.\/)+/, ''));
  const tool = String(input?.tool_name ?? '');
  const ti = input?.tool_input ?? {};
  const cwd = input?.cwd || project;
  if (/^(Write|Edit|MultiEdit)$/.test(tool)) return fileProtected(ti.file_path, cwd, project, globs) ? String(ti.file_path) : null;
  if (tool === 'NotebookEdit') return fileProtected(ti.notebook_path, cwd, project, globs) ? String(ti.notebook_path) : null;
  if (tool === 'Bash') {
    // A commit or pull-request message describes; it does not write.
    const cmd = stripMessages(String(ti.command ?? ''));
    const open = (text) => expand(text, project, cwd);
    // A space, not nothing: a backslash at the end of a comment line does not hide the next line.
    return rawHit(open(cmd).replace(/\\\r?\n/g, ' '), cwd, project, globs) ?? parsedHit(commandsIn(cmd), cwd, project, globs, open);
  }
  return null;
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input) return;
  if (typeof input.cwd !== 'string') delete input.cwd; // a crash here would let the call through
  const cfg = config(input, { rulebookPhrase: '', protectedPaths: DEFAULT_PROTECTED });
  // The session's own record is where every guard reads what the person typed: a line an agent adds to
  // it reads as typed. So it is protected for this call, under both of the names a path in it can take.
  const project = projectDir(input);
  const real = (f) => { try { return fs.realpathSync(f); } catch { return f; } };
  const record = [input.transcript_path, input.agent_transcript_path, input.agent_id ? helperTranscriptPath(input) : null].filter((f) => typeof f === 'string' && f)
    .flatMap((f) => [f, real(f)]).flatMap((f) => { const abs = path.resolve(f); return [abs, relToProject(abs, project)]; });
  const hit = target(input, project, [...cfg.protectedPaths, ...record]);
  if (!hit) return;
  const phrase = process.env.GUARDRAILS_RULEBOOK_PHRASE || cfg.rulebookPhrase;
  const transcript = typeof input.transcript_path === 'string' && input.transcript_path ? readText(input.transcript_path) : null;
  if (phrase && transcript && typedPhrase(transcript, phrase)) return;
  const reason = phrase
    ? `Refused: ${hit} governs how agents behave, and changing it needs "${phrase}" typed by a person as a message of its own in this session. Describe the change in your reply and stop.`
    : `Refused: ${hit} governs how agents behave, and no rulebook phrase is configured, so an agent cannot change it. Describe the change in your reply; a person makes it.`;
  log('rulebook-lock', 'deny', reason, input);
  deny(reason);
});
