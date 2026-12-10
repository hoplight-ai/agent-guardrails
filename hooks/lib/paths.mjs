// Path helpers shared by the guards that judge where a write lands.

import path from 'node:path';

/** A glob as a regular expression: `**` crosses folders, `*` and `?` do not. */
export function globRe(glob) {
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
  return new RegExp(`^${re}$`);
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

export function matchesAny(rel, globs) {
  return globs.some((g) => globRe(g).test(rel));
}

/** The path-like words in a shell command: quoted strings kept whole, escaped spaces kept. */
export function pathWords(command) {
  const words = [];
  let t = String(command).replace(/\\ /g, '\u0000');
  t = t.replace(/"([^"]*)"|'([^']*)'/g, (_, a, b) => { words.push(a !== undefined ? a : b); return ' '; });
  words.push(...t.split(/[\s;|&<>()`=,]+/));
  return words.map((w) => w.replace(/\u0000/g, ' ').trim()).filter(Boolean);
}
