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
// typed in this session, that path is allowed. The folder around it stays shut.
//
// CONFIG: `outsideAllow`, a list of absolute path prefixes that stay reachable (for example a tool's
// own log folder). Matching ignores case, because the default macOS disk does.
//
// WHAT IT DOES NOT SEE: a `cd` followed later by a relative path, or a script that reaches a folder
// on its own. It judges what the agent types.

import os from 'node:os';
import path from 'node:path';
import { readInput, readText, typedMessages, config, deny, log, runGuard, projectDir } from './lib/io.mjs';
import { pathWords } from './lib/paths.mjs';

const PERSONAL = ['downloads', 'desktop', 'documents', 'pictures', 'movies', 'music', 'library'];

function expand(word, home, cwd) {
  let w = word;
  if (/^[a-z][\w+.-]*:\/\//i.test(w)) return null;
  if (w === '~' || w.startsWith('~/')) w = home + w.slice(1);
  else if (/^\$\{?HOME\}?(\/|$)/.test(w)) w = w.replace(/^\$\{?HOME\}?/, home);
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
  if (!rest.length || /[*?[{]/.test(rest[0])) return 'the home folder';
  return PERSONAL.includes(rest[0].toLowerCase()) ? rest[0] : null;
}

export function verdict(input, typed, cfg, home = os.homedir()) {
  const tool = String(input?.tool_name ?? '');
  const ti = input?.tool_input ?? {};
  const project = projectDir(input);
  const cwd = input?.cwd || project;
  let text = '';
  let whole = false;
  if (tool === 'Bash') text = String(ti.command ?? '');
  else if (/^(Read|Write|Edit|MultiEdit)$/.test(tool)) { text = String(ti.file_path ?? ''); whole = true; }
  else if (tool === 'NotebookEdit') { text = String(ti.notebook_path ?? ''); whole = true; }
  else if (tool === 'Grep' || tool === 'Glob') { text = String(ti.path ?? ''); whole = true; }
  else return null;
  if (!text) return null;
  // A path the person typed themselves (an attachment) is cut out before the check.
  for (const m of typed) for (const w of pathWords(m)) if (w.startsWith('/') && w.length > 3 && text.includes(w)) text = text.split(w).join(' ');
  const words = whole ? [text.trim()] : pathWords(text);
  const opts = { home, project, allow: cfg.outsideAllow };
  for (const w of words) {
    const hit = judge(expand(w, home, cwd), opts);
    if (hit) return `Refused: this reaches ${hit === 'the home folder' ? 'the whole home folder' : `the ${hit} folder`}, which is outside the project and was never opened to agents. Work inside the project, or ask the person to attach the one file they mean.`;
  }
  return null;
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input) return;
  const cfg = config(input, { outsideAllow: [] });
  const transcript = input.transcript_path ? readText(input.transcript_path) : '';
  const home = process.env.GUARDRAILS_HOME || os.homedir();
  const reason = verdict(input, typedMessages(transcript || ''), cfg, home);
  if (!reason) return;
  log('outside-folder', 'deny', reason, input);
  deny(reason);
});
