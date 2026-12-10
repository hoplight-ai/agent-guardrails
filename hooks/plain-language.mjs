#!/usr/bin/env node
// plain-language: Stop.
//
// WHAT IT CATCHES: a reply written for an engineer when the person reading it is not one: file names
// and paths in the sentences, engineering words with a plain equivalent, and em dashes. Code blocks
// and text in backticks are not read; a reply may show code, it may not talk in it.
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
const PATH = /(?:^|[\s(])((?:\.{0,2}\/)?[\w.-]+\/[\w./-]*[\w-]|[\w-]+\.(?:mjs|cjs|js|ts|tsx|jsx|py|json|md|sh|yml|yaml|toml|sql|css|html))(?=$|[\s),.;:])/g;

export function findings(reply, cfg) {
  const words = { ...DEFAULT_WORDS, ...(cfg.plainWords ?? {}) };
  const lines = ownLines(reply).map((l) => l.replace(/`[^`]*`/g, ' ').replace(/https?:\/\/\S+/g, ' '));
  const text = lines.join('\n');
  const out = [];
  const paths = [...new Set([...text.matchAll(PATH)].map((m) => m[1]))];
  if (paths.length) out.push(`file names or paths in the sentences: ${paths.slice(0, 5).join(', ')}. Say what the thing is or does instead.`);
  const jargon = Object.keys(words).filter((w) => new RegExp(`(^|[^\\w])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(s|es)?(?=$|[^\\w])`, w === w.toUpperCase() ? '' : 'i').test(text));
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
