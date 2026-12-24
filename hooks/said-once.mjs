#!/usr/bin/env node
// said-once: Stop.
//
// WHAT IT CATCHES: a reply that tells the person something twice.
//   - Within a turn: the closing message restates a line the agent already sent earlier in the
//     same turn (a progress line repeated as a summary).
//   - Across turns: the closing message puts a question to the person that the agent already asked
//     in one of the three turns before. It cannot tell whether the person answered in between.
//
// WHAT IT DOES: holds a note naming the repeated lines, and hands it to the agent at the person's
// next message (hooks/hand-back.mjs). It never sends the turn back: no check can un-send a message
// the person already read, and a send-back makes them read a second copy, which is the failure this
// exists to stop.
//
// HOW A REPEAT IS MEASURED: content words (small words dropped, endings trimmed). A line of eight
// content words or more counts as restated when 60% of them turn up again. No model call.
//
// WHAT IT DOES NOT SEE: a repeat put in other words, a repeat in a language other than English (its
// word lists are English), and a question asked more than three turns back. In a long closing message
// the words of an earlier line can turn up again scattered over several lines, and that counts.

import path from 'node:path';
import { readInput, readText, records, turnEvents, isTyped, textOf, holdNote, stateDir, log, runGuard } from './lib/io.mjs';
import { restated, ownLines, bare, contentWords, sentences } from './lib/words.mjs';

const isQuestion = (l) => /\?[\s*_)]*$/.test(bare(l)) && contentWords(l).length >= 5;
const questionsIn = (text) => ownLines(text).flatMap(sentences).filter(isQuestion);

/** Questions the agent asked in earlier turns, newest turn first, up to `turns` turns back. */
function earlierQuestions(transcriptText, turns = 3) {
  const recs = records(transcriptText);
  const out = [];
  let seenTyped = 0;
  for (let i = recs.length - 1; i >= 0 && seenTyped <= turns; i--) {
    const d = recs[i];
    if (d.isSidechain === true) continue;
    if (d.type === 'user' && isTyped(d)) { seenTyped += 1; continue; }
    if (seenTyped >= 1 && d.type === 'assistant') out.push(...questionsIn(textOf(d)));
  }
  return out;
}

export function findings(transcriptText) {
  const texts = turnEvents(transcriptText).filter((e) => e.t === 'text').map((e) => e.text);
  if (!texts.length) return [];
  const close = texts[texts.length - 1];
  const earlierLines = texts.slice(0, -1).flatMap(ownLines);
  const within = restated(earlierLines, close);
  const closeQuestions = questionsIn(close);
  const across = closeQuestions.length ? restated(earlierQuestions(transcriptText), closeQuestions.join('\n'), { minWords: 5, share: 0.7 }) : [];
  return [...new Set(within)].map((line) => ({ kind: 'within', line })).concat([...new Set(across)].map((line) => ({ kind: 'across', line })));
}

/** Whether this note is already waiting: a turn sent back by another guard stops twice. */
function alreadyHeld(session, note) {
  const file = path.join(stateDir() ?? '', `notes-${String(session || 'none').replace(/[^\w-]/g, '_')}.jsonl`);
  return records(readText(file)).some((n) => n.hook === 'said-once' && n.text === note);
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input || !input.transcript_path) return;
  const text = readText(input.transcript_path);
  if (!text) return;
  const found = findings(text);
  if (!found.length) return;
  const lines = found.slice(0, 6).map((f) => `  ${f.kind === 'across' ? '(asked in an earlier turn) ' : ''}"${f.line.slice(0, 200)}"`).join('\n');
  const note = `Your last reply repeated what you had already told the person:\n${lines}\nThey read it twice. From now on each line is said once: a closing message carries only what is new, and a question already asked is not asked again until they answer it.`;
  if (alreadyHeld(input.session_id, note)) return;
  holdNote(input.session_id, 'said-once', note);
  log('said-once', 'note', note, input);
});
