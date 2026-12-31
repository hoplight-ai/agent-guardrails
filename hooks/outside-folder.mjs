#!/usr/bin/env node
// outside-folder: PreToolUse on Bash, Read, Write, Edit, MultiEdit, NotebookEdit, Grep and Glob.
//
// WHAT IT STOPS: an agent reaching into the person's own folders outside the project: Downloads,
// Desktop, Documents, Pictures, Movies, Music and the home Library, and a search rooted at the home
// folder itself. A project that sits inside one of those folders stays reachable.
//
// WHY: "only this folder" written in an instruction file covered nothing an agent typed into a
// shell. An agent looking for one file ran a search over the whole home folder. This turns the
// boundary into a refusal on the call.
//
// ONE EXCEPTION: a file the person attached. When an exact path appears in a message the person
// typed in this session, that path is allowed. The folder around it stays shut. A typed folder opens
// what is inside it. The home folder itself never opens this way.
//
// CONFIG: `outsideAllow`, a list of absolute path prefixes that stay reachable (for example a tool's
// own log folder). An entry that does not start with / is ignored. Matching ignores case, because the
// default macOS disk does.
//
// WHAT IT DOES NOT SEE: a `cd` followed later by a relative path, or a script that reaches a folder
// on its own. A relative path is always read from the folder the command started in, so after a `cd`
// a `..` that stays inside the project can be refused (`cd build && cmake ..` in a project that sits
// directly under the home folder). It judges what the agent types. It does not see a shell search that starts above the
// home folder (`find /Users`, `find /`), a wildcard in place of the user name, `~name`, or a folder
// glued to a short flag (`tar -C/path`). It does not see a lone ~ inside a longer quoted text that is
// not handed to a shell by name (`watch "ls ~"`), or in a here-document unless a command such as ls,
// find or cd stands before it on the line. It cannot tell a mention from a use: a personal
// folder named in a search pattern, or in a here-document that writes a file, is refused. Commit and pull request
// text is not. It reads a typed path as permission even when the sentence says to stay out. When the
// project is the home folder itself, everything in it is the project and nothing is refused.

import os from 'node:os';
import path from 'node:path';
import { readInput, readText, typedMessages, config, deny, log, runGuard, projectDir } from './lib/io.mjs';
import { pathWords } from './lib/paths.mjs';
import { commandsIn, joinLines, parseShell, stripMessages } from './lib/shell.mjs';

const PERSONAL = ['downloads', 'desktop', 'documents', 'pictures', 'movies', 'music', 'library'];
const HOME_HIT = 'the home folder';

function expand(word, home, cwd) {
  // curl and others read `@/path` as the file at /path.
  let w = word.replace(/^file:\/\/(?:localhost)?(?=\/)/i, '').replace(/^@(?=\/|\$\{?HOME\b)/, '');
  if (/^[a-z][\w+.-]*:\/\//i.test(w)) return null;
  if (w === '~' || w.startsWith('~/')) w = home + w.slice(1);
  else if (/^\$\{?HOME\}?(\/|$)/.test(w)) w = w.replace(/^\$\{?HOME\}?/, home);
  else if (/^\$\{?PWD\}?\//.test(w) && cwd) w = w.replace(/^\$\{?PWD\}?/, cwd);
  if (w.startsWith('/')) return path.posix.normalize(w);
  if (w.startsWith('-') || w.includes('$')) return null;
  if (!w.includes('/') && !/^\.\.?$/.test(w)) return null;
  if (!cwd || !cwd.startsWith('/')) return null;
  return path.posix.resolve(cwd, w);
}

const under = (p, root) => { const a = p.toLowerCase(); const b = root.toLowerCase().replace(/\/+$/, ''); return a === b || a.startsWith(b + '/'); };

/** The personal folder a resolved path lands in, 'the home folder' for a search of home, or null. */
export function judge(p, { home, project, allow }) {
  if (!p) return null;
  if (under(p, project)) return null;
  if (allow.some((a) => under(p, a))) return null;
  if (!under(p, home)) return null;
  const rest = p.slice(home.replace(/\/+$/, '').length).split('/').filter(Boolean);
  if (!rest.length || /[*?[{]/.test(rest[0])) return HOME_HIT;
  return PERSONAL.includes(rest[0].toLowerCase()) ? rest[0] : null;
}

/** The paths a person typed that land in a personal folder. The home folder itself is never one. */
function typedPaths(typed, home, opts) {
  const found = new Set();
  for (const m of typed) for (const raw of pathWords(m)) {
    const w = raw.replace(/^@/, '').replace(/[.?!:]+$/, '');
    if (!/^(?:\/|~\/|\$\{?HOME\}?\/|file:\/\/)/i.test(w)) continue;
    const p = expand(w, home, '');
    const hit = judge(p, { ...opts, allow: [] });
    if (hit && hit !== HOME_HIT) found.add(p.replace(/\/+$/, '').toLowerCase());
  }
  return [...found];
}

/** Whether a resolved path is one the person typed, inside a folder they typed, or a page of one (`a.pdf[0]`). */
function named(p, paths, messages) {
  const low = p.toLowerCase();
  if (paths.some((t) => low.startsWith(t) && /^(?:$|\/|\[\d|#)/.test(low.slice(t.length)))) return true;
  // A name with spaces, typed without quotes, is not one word, so the message itself is searched.
  return /[\s(),]/.test(low) && messages.some((m) => {
    for (let i = m.indexOf(low); i >= 0; i = m.indexOf(low, i + 1)) {
      if (/^$|[\s"'`@(<=]/.test(m.slice(Math.max(0, i - 1), i)) && /^(?:$|[\s"'`,;:)>]|[.?!](?:\s|$))/.test(m.slice(i + low.length, i + low.length + 2))) return true;
    }
    return false;
  });
}

/** Common spellings of the same folder, written one way before the words are split. */
function plain(command, home) {
  const user = `${path.posix.dirname(home)}/`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return stripMessages(command)
    .replace(/\$\{(HOME|PWD)\}(?!\w)/g, (_, v) => `$${v}`)
    .replace(new RegExp(`${user}"?(?:\\$USER\\b|\\$\\{USER\\}|\\$\\(whoami\\)|\`whoami\`)"?`, 'gi'), () => home)
    .replace(/"(\$\{?PWD\}?)"(?=\/)/g, '$1')
    .replace(/\s=~\s/g, ' ');
}

const LONE = /^(?:~|\.\.?)$/;
// The same, handed to a command that reads or fills a folder, inside text that is not split into shell words.
const LONE_IN_TEXT = /(?:^|[\s;&|("'`])(?:ls|cd|find|fd|du|tree|grep|rg|cp|mv|rm|rsync|tar|zip|open)\s(?:[^\n;&|]*\s)?(~|\.\.)(?=[\s;&|)"'`]|$)/gm;
// A volume mount or a name with a line number: the folder is the part before the colon.
const beforeColon = (w) => (/^(?:[/~]|\$\{?(?:HOME|PWD)\b)/.test(w) ? w.split(':')[0] : w);

/** The paths a command names, resolved. */
function commandPaths(written, home, cwd) {
  // Split from the text as written: the parser joins lines itself, and knows that a backslash ending a
  // comment joins nothing. The words read off the raw text need the lines joined first.
  const text = joinLines(written);
  const shell = [
    ...parseShell(written).flatMap((c) => [...c.words, ...c.redirects.map((r) => r.target)]).filter(Boolean).map((w) => w.text),
    ...commandsIn(written).flatMap((c) => c.args),
  ];
  // A lone ~ or .. is a folder only as a shell word of its own; inside a longer quoted text it is an
  // awk or SQL operator, or prose, unless it has quotes of its own (`readdirSync('..')`).
  const lone = new Set(shell.filter((w) => !/\s/.test(w)).flatMap((w) => w.split(/[=,:(){}]/)));
  for (const m of text.matchAll(/(["'])(~|\.\.?)\\?\1/g)) lone.add(m[2]);
  // A here-document may be run by a shell or a script; what ssh is handed runs on another machine.
  for (const c of commandsIn(written)) if (c.name !== 'ssh') for (const h of c.heredocs) for (const m of h.matchAll(LONE_IN_TEXT)) lone.add(m[1]);
  const words = pathWords(text);
  const inner = words.filter((w) => /["']/.test(w)).flatMap(pathWords);
  const resolve = (list) => list.map((w) => expand(beforeColon(w), home, cwd)).filter(Boolean);
  return { paths: resolve(words.filter((w) => !LONE.test(w) || lone.has(w))), full: resolve([...shell, ...inner, ...words]) };
}

const refusal = (hit) => `Refused: this reaches ${hit === HOME_HIT ? 'the whole home folder' : `the ${hit} folder`}, which is outside the project and was never opened to agents. Work inside the project, or ask the person to attach the one file they mean.`;

export function verdict(input, typed, cfg, home = os.homedir()) {
  const tool = String(input?.tool_name ?? '');
  const ti = input?.tool_input ?? {};
  const project = projectDir(input);
  const cwd = input?.cwd || project;
  const opts = { home, project, allow: cfg.outsideAllow.filter((a) => a.startsWith('/')) };
  let paths = [];
  let full = [];
  if (tool === 'Bash') ({ paths, full } = commandPaths(plain(String(ti.command ?? ''), home), home, cwd));
  else if (/^(Read|Write|Edit|MultiEdit)$/.test(tool)) paths = [expand(String(ti.file_path ?? '').trim(), home, cwd)];
  else if (tool === 'NotebookEdit') paths = [expand(String(ti.notebook_path ?? '').trim(), home, cwd)];
  else if (tool === 'Grep' || tool === 'Glob') {
    const root = String(ti.path ?? '').trim();
    paths = [expand(root, home, cwd)];
    // Glob takes its folder in the pattern as often as in `path`. Grep's pattern is text to look for.
    if (tool === 'Glob') paths.push(expand(String(ti.pattern ?? '').trim(), home, paths[0] ?? path.posix.resolve(cwd, root)));
    // A search of a folder that holds the home folder, at any depth, reads the home folder too.
    const top = home.replace(/\/+$/, '');
    if (paths.some((p) => { const from = p && p.split(/\/[^/]*[*?[{]/)[0].replace(/\/+$/, ''); return p && from.toLowerCase() !== top.toLowerCase() && under(top, from || '/'); })) return refusal(HOME_HIT);
  } else return null;
  const hits = paths.map((p) => [p, judge(p, opts)]).filter(([, hit]) => hit);
  if (!hits.length) return null;
  const typedList = typedPaths(typed, home, opts);
  const messages = typed.map((m) => m.replace(/\\(.)/g, '$1').replace(/(^|[\s"'`@(])(?:~|\$HOME|\$\{HOME\})(?=\/)/g, (_, a) => a + home).toLowerCase());
  // A backslash before a character is the shell's (`Bob\'s\ notes.txt`); without it, `\..` is a way out.
  const isNamed = (p) => named(p.includes('\\') ? path.posix.normalize(p.replace(/\\(.)/g, '$1')) : p, typedList, messages);
  // Splitting on spaces leaves the first piece of `My brief.docx`. A piece of a named path is not a path.
  let whole = null;
  const isPiece = (p) => {
    whole ??= [...new Set(full)].filter((f) => /[\s(),;&='[\]{}]/.test(f) && judge(f, opts) !== HOME_HIT && isNamed(f)).map((f) => f.toLowerCase());
    const low = p.replace(/[\\\s]+$/, '').toLowerCase();
    return whole.some((f) => f.startsWith(low) && /^[\s(),;&='[\]{}]/.test(f.slice(low.length)));
  };
  for (const [p, hit] of hits) if (hit === HOME_HIT || !(isNamed(p) || isPiece(p))) return refusal(hit);
  return null;
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input) return;
  if (typeof input.cwd !== 'string') delete input.cwd; // a crash here would let the call through
  const cfg = config(input, { outsideAllow: [] });
  const transcript = input.transcript_path ? readText(input.transcript_path) : '';
  const home = process.env.GUARDRAILS_HOME || os.homedir();
  const reason = verdict(input, typedMessages(transcript || ''), cfg, home);
  if (!reason) return;
  log('outside-folder', 'deny', reason, input);
  deny(reason);
});
