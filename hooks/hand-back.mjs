#!/usr/bin/env node
// hand-back: UserPromptSubmit.
//
// WHAT IT DOES: hands the agent, once, the notes the end-of-turn checks held for it (said-once,
// plain-language), at the moment the person sends their next message. Nothing is shown to the person.
// A prompt the harness writes itself (a finished background task, another agent's message) leaves the
// notes held.
//
// WHY THIS SHAPE: a check that runs when a turn ends cannot un-send the reply, and sending the turn
// back to be rewritten makes the person read a second copy. Handing the finding to the agent before
// it writes its next reply is the one moment that changes what the person reads next.

import { readInput, isTyped, takeNotes, note, runGuard } from './lib/io.mjs';

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input) return;
  const { prompt } = input;
  if (typeof prompt === 'string' && prompt.trim() && !isTyped({ type: 'user', message: { content: prompt } })) return;
  const notes = takeNotes(input.session_id);
  if (!notes.length) return;
  note('UserPromptSubmit', notes.map((n) => `[${n.hook}] ${n.text}`).join('\n\n'));
});
