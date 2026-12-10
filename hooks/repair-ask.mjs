#!/usr/bin/env node
// repair-ask: Stop.
//
// WHAT IT CATCHES: a reply that asks the person whether to fix something broken, or whether to go
// ahead with work they already approved. The turn is sent back once with one instruction: do it now,
// then say so in one past-tense line.
//
// WHY: the person kept being handed lists of small faults with "want me to fix these?" when the
// answer was always yes. The instruction "if you find a broken thing, fix it" was written down and
// agents went on asking, because a sentence supplies context and never behaviour.
//
// WHAT COUNTS AS ASKING: a line of the agent's own text with a question mark or an ask phrase
// ("want me to", "should I", "shall I") outside quotation marks, or, in a turn that asks for one
// go-ahead on a batch, each list item. Code blocks and quoted lines are never read.
//
// WHAT STAYS THE PERSON'S: an ask that names money, a sign-in or key, the rules and permissions,
// wording or design on a public surface, a real person, new work, or an act that cannot be undone
// is left standing. That list is wider than it needs to be on purpose: a word too many leaves one
// question standing; a word too few would fire a change nobody approved. This check never makes a
// refused action run; the irreversible-action guard still stands in front of those.
//
// FAILS OPEN: an unreadable transcript, or a second pass on the same turn, changes nothing.

import { readInput, readText, turnEvents, block, log, runGuard } from './lib/io.mjs';
import { ownLines, bare } from './lib/words.mjs';

export const BROKEN = /\b(broken|breaks?|broke|fail(s|ed|ing|ure)?|errors?|crash(es|ed|ing)?|dead|stale|wrong(ly)?|skips?|skipped|stalls?|stalled|off by|no longer|404|500|times? out|timed out|miscounts?|mislabell?ed|leaks?|hangs?|stuck|garbled|truncated|duplicat(e|es|ed)|typos?)\b/i;
const FIX = /\b(fix(es|ing)?|repair(s|ing)?|correct(s|ing)?|restor(e|es|ing)|re-?run(s|ning)?|clean(s|ing)? up)\b/i;
const APPROVED = /\byou (already )?(approved|said yes|okayed)\b|\balready approved\b/i;
const ASK = /\?|\bwant me to\b|\bshould i\b|\bshall i\b|\bdo you want\b|\bok(ay)? to\b|\blet me know if\b/i;
const BATCH = /\bsay ["“'`]?go\b|\bsay the word\b|\bneed your (yes|go|ok(ay)?)\b|\byes or no\b/i;
const LIST_ITEM = /^\s*(\||[-*]\s|\d+[.)]\s)/;

export const THEIRS = [
  /\$\s?\d|\b(spend(s|ing)?|pay(s|ing|ment)?|paid|pric(e|es|ing)|invoices?|subscriptions?|refunds?|purchases?|billing|costs?)\b/i,
  /\b(sign(s|ed|ing)?[- ]?in|log(s|ged|ging)?[- ]?in|passwords?|tokens?|api keys?|keys?|credentials?|oauth|secrets?)\b/i,
  /\b(permissions?|hooks?|guards?|rules?|settings|allow-?lists?|CLAUDE\.md)\b/i,
  /\b(wording|headlines?|copy|colou?rs?|fonts?|logos?|design|publish(es|ed|ing)?|announce(ment)?|post(s|ed|ing)?|send(s|ing)?|emails?)\b/i,
  /\b(customer|client|person|people|user data|personal data)\b/i,
  /\bnew (work|features?|builds?)\b|\bwhile (we|i)('re| are) at it\b/i,
  /\b(delete|drop|purge|wipe|erase|truncate|destroy|revoke|force[- ]?push|reset --hard|rewrite (the )?history|migrations?|schemas?|alter table)\b/i,
];

export function repairAsks(text) {
  const lines = ownLines(text);
  const batch = lines.some((l) => BATCH.test(l));
  return lines.filter((l) => {
    const b = bare(l);
    const asking = ASK.test(b) || (batch && LIST_ITEM.test(l));
    if (!asking) return false;
    if (!(BROKEN.test(b) || FIX.test(b) || APPROVED.test(b))) return false;
    return !THEIRS.some((re) => re.test(l));
  });
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input || input.stop_hook_active || !input.transcript_path) return;
  const text = readText(input.transcript_path);
  if (!text) return;
  const texts = turnEvents(text).filter((e) => e.t === 'text');
  if (!texts.length) return;
  const asks = repairAsks(texts[texts.length - 1].text);
  if (!asks.length) return;
  const reason = `You asked the person to approve a repair, or work they already approved:\n${asks.slice(0, 8).map((l) => `  - ${l.slice(0, 200)}`).join('\n')}\n`
    + 'Do not ask. Make the fix now, check it, and say what you did in one past-tense line. If a fix touches live data, save the rows as they are first so it can be undone.';
  log('repair-ask', 'block', `${asks.length} ask(s)`, input);
  block(reason);
});
