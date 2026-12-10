#!/usr/bin/env node
// spend: PreToolUse on Bash, and on connector tools whose name says they buy or create a billed
// resource (buy_*, create_project, create_branch, restore_project).
//
// WHAT IT STOPS: a command that will call a service billed per call, until a person approves the
// spend by typing the spend phrase (config `spendPhrase`, default `$`) as a line of its own.
//
// WHY IT READS CODE AND NOT A LIST OF COMMANDS: a list of "commands that cost money" is wrong the
// day it is written. So the guard follows what the command will actually run: a script file, the
// npm script behind a name, a shell script's lines, and the relative imports of those files, to a
// fixed depth. It looks in that code for a paid call: a paid API host or a paid SDK call. A name
// alone bills nothing, so an address only counts in a file that can also reach the network.
//
// CONFIG: `paidPatterns`, extra regular expressions (as strings) for services you pay for;
// `freeHosts`, hosts that look paid but are not (a proxy you already pay a flat fee for).
//
// WHAT IT CANNOT SEE: a compiled binary, code fetched at run time, a URL assembled from pieces, and
// installed packages. A spending meter on the key itself is the backstop for those.
//
// FAILS CLOSED on a paid call whose transcript cannot be read; FAILS OPEN on a command it cannot
// parse at all, because a guard that stops every `ls` gets switched off.

import fs from 'node:fs';
import path from 'node:path';
import { readInput, readText, typedPhrase, config, deny, log, runGuard, projectDir } from './lib/io.mjs';

export const PAID = [
  { label: 'the Anthropic API', kind: 'address', re: /api\.anthropic\.com/ },
  { label: 'the Anthropic SDK', kind: 'call', re: /@anthropic-ai\/sdk|\bmessages\s*\.\s*(create|stream)\s*\(/ },
  { label: 'the OpenAI API', kind: 'address', re: /api\.openai\.com/ },
  { label: 'OpenRouter', kind: 'address', re: /openrouter\.ai\/api/ },
  { label: 'the Gemini API', kind: 'address', re: /generativelanguage\.googleapis\.com/ },
  { label: 'the Perplexity API', kind: 'address', re: /api\.perplexity\.ai/ },
  { label: 'an AI SDK generation', kind: 'call', re: /\b(generateText|streamText|generateObject|streamObject)\s*\(/ },
];
const NETWORK = /\bfetch\s*\(|(?:from|require\s*\(|import)\s*['"](?:node:)?(?:https?|http2|net|tls)['"]|['"](?:axios|undici|node-fetch|got|ky|openai)['"]|\b(?:curl|wget)\b|^\s*(?:import|from)\s+(?:requests|httpx|aiohttp|openai|anthropic)\b/m;
const PAID_TOOL = /__(buy_\w+|create_project|create_branch|restore_project)$/;
const MAX_FILES = 60;
const SCRIPT = /\.(mjs|cjs|js|ts|mts|cts|sh|bash|py)$/;

function readFile(p) { try { return fs.statSync(p).isFile() ? fs.readFileSync(p, 'utf8') : null; } catch { return null; } }

function resolveRel(from, spec) {
  const base = path.resolve(path.dirname(from), spec);
  for (const ext of ['', '.mjs', '.js', '.ts', '.cjs', '/index.mjs', '/index.js', '/index.ts']) {
    if (readFile(base + ext) !== null) return base + ext;
  }
  return null;
}

/** Files a shell command will run, followed through npm scripts, shell scripts and relative imports. */
export function filesRun(command, cwd, seen = new Set(), depth = 0) {
  if (depth > 4 || seen.size > MAX_FILES) return seen;
  for (const seg of String(command).split(/&&|\|\||[;|\n]/)) {
    const words = seg.trim().split(/\s+/).map((w) => w.replace(/^["']|["']$/g, ''));
    const npm = words.findIndex((w) => w === 'npm' || w === 'pnpm' || w === 'yarn');
    if (npm >= 0) {
      const name = words[npm + 1] === 'run' || words[npm + 1] === 'run-script' ? words[npm + 2] : words[npm + 1];
      const pkg = readFile(path.join(cwd, 'package.json'));
      let script = null;
      try { script = pkg && name ? JSON.parse(pkg).scripts?.[name] : null; } catch { script = null; }
      if (script) filesRun(script, cwd, seen, depth + 1);
    }
    for (const w of words) {
      if (!SCRIPT.test(w)) continue;
      const f = path.resolve(cwd, w);
      if (seen.has(f) || readFile(f) === null) continue;
      followFile(f, seen, depth + 1, cwd);
    }
  }
  return seen;
}

function followFile(f, seen, depth, cwd) {
  if (seen.has(f) || seen.size > MAX_FILES || depth > 6) return;
  seen.add(f);
  const text = readFile(f) ?? '';
  if (/\.(sh|bash)$/.test(f)) { filesRun(text, cwd || path.dirname(f), seen, depth + 1); return; }
  for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]+)['"]/g)) {
    const r = resolveRel(f, m[1]);
    if (r) followFile(r, seen, depth + 1, cwd);
  }
}

/** The paid service a set of files can reach, or null. */
export function paidIn(files, cfg) {
  const extra = (cfg.paidPatterns ?? []).map((s) => ({ label: `a configured paid service (${s})`, kind: 'address', re: new RegExp(s) }));
  const free = (cfg.freeHosts ?? []).map((h) => new RegExp(h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const texts = [...files].map((f) => ({ f, text: readFile(f) ?? '' }));
  const anyNetwork = texts.some(({ text }) => NETWORK.test(text));
  for (const { f, text } of texts) {
    if (free.some((re) => re.test(text))) continue;
    for (const p of [...PAID, ...extra]) {
      if (!p.re.test(text)) continue;
      if (p.kind === 'call' || NETWORK.test(text) || anyNetwork) return { label: p.label, file: f };
    }
  }
  return null;
}

export function verdict(input, transcriptText, cfg) {
  const tool = String(input?.tool_name ?? '');
  let found = null;
  if (PAID_TOOL.test(tool)) found = { label: `a billed resource (${tool.split('__').pop()})`, file: null };
  else if (tool === 'Bash') {
    const cmd = String(input?.tool_input?.command ?? '');
    const cwd = input?.cwd || projectDir(input);
    const direct = [...PAID, ...(cfg.paidPatterns ?? []).map((s) => ({ label: 'a configured paid service', kind: 'address', re: new RegExp(s) }))].find((p) => p.re.test(cmd));
    if (direct && /\b(curl|wget|http)\b/.test(cmd)) found = { label: direct.label, file: null };
    else found = paidIn(filesRun(cmd, cwd), cfg);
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
  const cfg = config(input, { spendPhrase: '$', paidPatterns: [], freeHosts: [] });
  const transcript = input.transcript_path ? readText(input.transcript_path) : null;
  const reason = verdict(input, transcript, cfg);
  if (!reason) return;
  log('spend', 'deny', reason, input);
  deny(reason);
});
