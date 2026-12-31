#!/usr/bin/env node
// plain-language: Stop.
//
// WHAT IT CATCHES: a reply written for an engineer when the person reading it is not one: file names
// and paths in the sentences, engineering words with a plain equivalent, and em dashes. Fenced
// code blocks, text in backticks and web addresses are not read; a reply may show code, it may not
// talk in it.
//
// WHAT COUNTS AS A PATH: a name with a code file's ending, or a name with a slash that starts at a
// root (/a/b, ./ or ~/), ends in a slash after two parts, or sits in a common code folder (src, lib,
// hooks, scripts, node_modules). "and/or" and "app/website" are words. Code indented by four spaces
// is read like any other line.
//
// WHAT IT DOES: holds a note listing what it found and hands it to the agent at the person's next
// message (hooks/hand-back.mjs). It never sends the turn back: the reply already reached the person,
// and a send-back would make them read it twice.
//
// WHY: "write in plain language" sat in an instruction file and was followed only when the session
// remembered to. The person directing the agents does not read code, and every reply that talked in
// file names and tool mechanics cost them a question.
//
// CONFIG: `plainWords`, an object of word to plain replacement, laid over the default list;
// `plainOffPhrase` (default `TECHNICAL MODE`), typed by the person as a message of its own, switches
// the check off for that session; `noEmDash` (default true).

import { readInput, readText, turnEvents, typedPhrase, config, holdNote, log, runGuard } from './lib/io.mjs';
import { ownLines } from './lib/words.mjs';

export const DEFAULT_WORDS = {
  repo: 'project', repository: 'project', worktree: 'working copy', 'pull request': 'change for review', PR: 'change for review',
  regex: 'pattern', stdout: 'output', stderr: 'error output', refactor: 'rewrite', 'env var': 'setting', 'environment variable': 'setting',
  idempotent: 'safe to run twice', endpoint: 'address', payload: 'data', schema: 'table layout', 'CI': 'automatic checks',
  merge: 'combine', rebase: 'replay the changes', commit: 'saved change', 'stack trace': 'error details', 'null': 'empty',
};
// Forms of a default word that adding s or es does not give.
const FORMS = { repository: 'repositories', merge: 'merged|merging', rebase: 'rebased|rebasing', refactor: 'refactored|refactoring' };
// What a sentence may hold and still be plain: code spans, link targets, web addresses, product names.
const NOT_READ = [/``[^\n]*?``|`[^`]*`/g, /\]\([^()\s]*\)/g, /https?:\/\/[^\s\u2014]+/g,
  /(?<![\w.-])[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|io|dev|app|co)\/[^\s\u2014]*/g, /\b(?:Node|Next|Vue|Nuxt|React|Express|Three|D3|Chart)\.js\b/g];
// A path does not start inside a longer word. An underscore that opens the word (_src/export_) is italics.
const PATH = new RegExp('(?<![A-Za-z0-9./~@-]|[A-Za-z0-9._/~@-]_)(' + [
  String.raw`(?:~|\.{1,2})/[\w./-]*\w/?`, String.raw`/[\w.-]+/[\w./-]*\w/?`, String.raw`(?:src|lib|hooks|node_modules|scripts)/[\w./-]*\w/?`,
  String.raw`(?:[\w.-]+/){2,}(?!\w)`, String.raw`(?:[\w.-]+/)*[\w.-]*\w\.(?:mjs|cjs|js|ts|tsx|jsx|py|go|rs|json|md|sh|yml|yaml|toml|sql|s?css|html)`, String.raw`\.(?:env|gitignore)`,
].join('|') + String.raw`)(?![A-Za-z0-9/-]|\.\w)`, 'g');

export function findings(reply, cfg) {
  const words = { ...DEFAULT_WORDS, ...(cfg.plainWords ?? {}) };
  const lines = ownLines(reply).map((l) => NOT_READ.reduce((text, re) => text.replace(re, ' '), l));
  const text = lines.join('\n');
  const out = [];
  const paths = [...new Set([...text.matchAll(PATH)].map((m) => m[1]))];
  if (paths.length) out.push(`file names or paths in the sentences: ${paths.slice(0, 5).join(', ')}. Say what the thing is or does instead.`);
  const used = (w) => {
    const word = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const forms = Object.hasOwn(FORMS, w) ? `|${FORMS[w]}` : '';
    return new RegExp(`(^|[^\\w])(${word}(s|es)?${forms})(?=$|[^\\w])`, w === w.toUpperCase() ? '' : 'i').test(text);
  };
  const jargon = Object.keys(words).filter(used);
  if (jargon.length) out.push(`engineering words: ${jargon.slice(0, 6).map((w) => `${w} (say "${words[w]}")`).join(', ')}.`);
  if (cfg.noEmDash !== false && text.includes('\u2014')) out.push('em dashes. Use a comma, a colon or a full stop.');
  return out;
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input || !input.transcript_path) return;
  const text = readText(input.transcript_path);
  if (!text) return;
  const cfg = config(input, { plainWords: {}, plainOffPhrase: 'TECHNICAL MODE', noEmDash: true });
  if (cfg.plainOffPhrase && typedPhrase(text, cfg.plainOffPhrase)) return;
  const texts = turnEvents(text).filter((e) => e.t === 'text');
  if (!texts.length) return;
  const found = findings(texts[texts.length - 1].text, cfg);
  if (!found.length) return;
  const note = `Your last reply was written for an engineer. The person reading it is not one. It had:\n${found.map((f) => `  - ${f}`).join('\n')}\nWrite the next reply in plain words.`;
  holdNote(input.session_id, 'plain-language', note);
  log('plain-language', 'note', found.join(' | '), input);
});
