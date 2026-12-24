// Path helpers shared by the guards that judge where a write lands.

import path from 'node:path';

const compiled = new Map();

/** A glob as a regular expression: `**` crosses folders, `*` and `?` do not. Each is built once. */
export function globRe(glob, flags = '') {
  const key = `${flags}:${glob}`;
  const known = compiled.get(key);
  if (known) return known;
  let re = '';
  const g = String(glob).replace(/\\/g, '/');
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') {
      i += 1;
      if (g[i + 1] === '/') { i += 1; re += '(?:.*/)?'; } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  const made = new RegExp(`^${re}$`, flags);
  if (compiled.size >= 2000) compiled.clear(); // one command can name any number of patterns
  compiled.set(key, made);
  return made;
}

/** The path relative to the project when it is inside it, else the normalised absolute path. */
export function relToProject(p, project) {
  const s = String(p ?? '').replace(/\\/g, '/');
  if (!s) return '';
  const abs = path.posix.isAbsolute(s) ? path.posix.normalize(s) : path.posix.resolve(String(project).replace(/\\/g, '/'), s);
  const root = path.posix.normalize(String(project).replace(/\\/g, '/'));
  if (abs === root) return '.';
  return abs.startsWith(root + '/') ? abs.slice(root.length + 1) : abs;
}

export function matchesAny(rel, globs, { caseless = false } = {}) {
  return globs.some((g) => globRe(g, caseless ? 'i' : '').test(rel));
}

/** True when `rel` is a folder that holds a path one of the globs names (`.claude` holds `.claude/hooks/**`). */
export function holdsAny(rel, globs, { caseless = false } = {}) {
  const r = caseless ? String(rel).toLowerCase() : String(rel);
  if (!r || r === '.' || r.startsWith('/')) return false;
  return globs.some((g) => {
    const fixed = String(g).split(/[*?]/)[0];
    const lead = caseless ? fixed.toLowerCase() : fixed;
    return lead.length > 0 && lead.startsWith(`${r}/`);
  });
}

/** The path-like words in a shell command: quoted strings kept whole, escaped spaces kept. */
export function pathWords(command) {
  const words = [];
  let t = String(command).replace(/\\ /g, '\u0000');
  t = t.replace(/"([^"]*)"|'([^']*)'/g, (_, a, b) => { words.push(a !== undefined ? a : b); return ' '; });
  // One at a time: a command can hold more words than a single call takes as arguments.
  for (const w of t.split(/[\s;|&<>()`=,]+/)) words.push(w);
  // Paths inside code handed to an interpreter (node -e "fs.writeFileSync('x')") sit inside quotes
  // inside quotes, so the whole command is also split on every quote and bracket.
  for (const w of String(command).split(/[\s;|&<>()`=,'"[\]{}]+/)) words.push(w);
  return [...new Set(words.map((w) => w.replace(/\u0000/g, ' ').trim()).filter(Boolean))];
}
