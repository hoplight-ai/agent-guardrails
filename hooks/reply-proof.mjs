#!/usr/bin/env node
// reply-proof: Stop.
//
// WHAT IT CATCHES: a reply whose words outrun what the turn did. The turn is sent back once when:
//   done-unproven     it changed something (an edit, a push, a migration), says it is fixed, live,
//                     deployed or done, and ran nothing after the last change that could show it
//                     (a test, a fetch of the live page, a query, a reviewer).
//   agreed-unchecked  it opens by agreeing with the person ("You're right", "Good catch") in a turn
//                     that looked nothing up.
//
// WHY: a review of 286 exchanges in the workspace this came from found about 145 where the person
// gave a clear direction and the agent did not carry it out. The two commonest shapes were "done"
// reported before anything showed it, and a reply opening "You're right" with nothing checked: 407
// such openings against about 5 real pushbacks. A helper's close already refused an unproven "done";
// the main session's own reply had no such check.
//
// MEASURED: the check this is generalised from was replayed over 150 past sessions (763 turns)
// before it was switched on. done-unproven fired on 3.3% of turns and agreed-unchecked on none in
// that sample; it stays because the opening it catches was the commonest one before the check.
//
// FAILS OPEN: an unreadable transcript, or a second pass on the same turn (stop_hook_active),
// changes nothing.

import { readInput, readText, turnEvents, block, log, runGuard } from './lib/io.mjs';
import { ownLines, bare } from './lib/words.mjs';

const HOUSEKEEPING = /^(TodoWrite|ToolSearch|ExitPlanMode)$/;
const EDIT_TOOL = /^(Edit|Write|MultiEdit|NotebookEdit)$|apply_migration$|deploy\w*$/;
const PUSH_CMD = /\bgit\s+push\b|\bvercel\b[^\n]*(--prod|deploy)|\bnpm\s+run\s+deploy\b|\bdb\s+push\b|\bkubectl\s+apply\b|\bterraform\s+apply\b/;
const NOT_PROOF_CMD = /^\s*git\s+(add|commit|status|log|diff|show|stash|branch|checkout|switch)\b|^\s*(ls|pwd|echo|cd|mkdir|touch|cp|mv)\b/;
const PROOF_TOOL = /^(Agent|Task|WebFetch|Read|Grep)$|browser|execute_sql|get_\w*logs?|get_\w*status|screenshot/i;

const isChange = (e) => e.t === 'use' && (EDIT_TOOL.test(e.name) || (e.name === 'Bash' && PUSH_CMD.test(String(e.input?.command ?? ''))));
const isProof = (e) => e.t === 'use' && !HOUSEKEEPING.test(e.name) && !isChange(e)
  && (PROOF_TOOL.test(e.name) || (e.name === 'Bash' && !NOT_PROOF_CMD.test(String(e.input?.command ?? ''))));

const CLAIM = /\b(is|are|now|it'?s|they'?re)\s+(now\s+)?(live|fixed|deployed|shipped|done|working|in production)\b|^\W*(fixed|deployed|shipped|done)\b/i;
const NOT_A_CLAIM = /\b(not|nothing|never|isn'?t|aren'?t|unverified|unproven|untested|until|once|when|if|whether|before)\b/i;
const AGREE = /^\W*(you(['’]| a)re\s+(absolutely |completely |totally |quite )?right\b|(good|great|fair|nice) (catch|point|call)\b|(agreed|exactly|fair enough)\b)/i;

export function findings(transcriptText) {
  const ev = turnEvents(transcriptText);
  const texts = ev.filter((e) => e.t === 'text');
  if (!texts.length) return [];
  const out = [];
  const close = texts[texts.length - 1].text;
  const lastChange = ev.map(isChange).lastIndexOf(true);
  if (lastChange >= 0) {
    const proved = ev.slice(lastChange + 1).some(isProof);
    const claim = ownLines(close).find((l) => CLAIM.test(bare(l)) && !NOT_A_CLAIM.test(bare(l)));
    if (!proved && claim) out.push({ kind: 'done-unproven', line: claim });
  }
  const opening = ownLines(texts[0].text)[0] ?? '';
  const lookedUp = ev.some((e) => e.t === 'use' && !HOUSEKEEPING.test(e.name));
  if (AGREE.test(bare(opening)) && !lookedUp) out.push({ kind: 'agreed-unchecked', line: opening });
  return out;
}

const FIX = {
  'done-unproven': 'You changed something and then said it works, but nothing ran after the change that could show it. Run the check that proves it (the test, the live page, the query) and report what it showed, or say plainly that it is not yet proven.',
  'agreed-unchecked': 'You agreed with the person without looking anything up. Check the claim first (read the code, the data or the page) and then say whether they are right and why.',
};

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input || input.stop_hook_active || !input.transcript_path) return;
  const text = readText(input.transcript_path);
  if (!text) return;
  const found = findings(text);
  if (!found.length) return;
  const reason = found.map((f) => `${FIX[f.kind]}\n  Your line: "${f.line.slice(0, 200)}"`).join('\n\n');
  log('reply-proof', 'block', found.map((f) => f.kind).join(','), input);
  block(reason);
});
