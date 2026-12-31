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
// WHAT COUNTS AS ASKING: a sentence of the agent's own text with an ask phrase ("want me to", "should
// I", "shall I") or a question mark, outside quotation marks, that names a repair or goes on from the
// broken thing named on its line; or, in a turn that asks for one go-ahead on a batch, each list item.
// Fenced code and quoted lines are never read as asks. A question with a real choice in it ("which",
// "how", "or"), a question for facts ("did you"), an ask to wait or leave a thing be, and an ask beside
// words that say the answer is not known ("either", "not sure") are left standing. So is an ask to clean
// up anything but a cache, or to run anything again but a test or a build.
//
// WHAT STAYS THE PERSON'S: an ask that names money, a sign-in or key, the rules and permissions,
// wording or design on a public surface, a real person, new work, or an act that cannot be undone
// is left standing. The two lines before the ask and everything after it are read for those words;
// the whole reply is when the ask points at a list or its line does not say what is broken, and code
// and quotes too when it holds code, a quote or a batch. That list is wider than it needs to be on purpose: a word too many leaves one
// question standing; a word too few would fire a change nobody approved. This check never makes a
// refused action run; the irreversible-action guard still stands in front of those.
//
// NOT SEEN: a danger the word list does not know, a person named only by name, and one named only
// further up from a line that says what is broken, or in an earlier message. The instruction itself says to leave those asks standing.
//
// FAILS OPEN: an unreadable transcript, or a second pass on the same turn, changes nothing.

import { readInput, readText, turnEvents, block, log, runGuard } from './lib/io.mjs';
import { ownLines, bare, sentences } from './lib/words.mjs';

export const BROKEN = /\b(broken|breaks?|broke|fail(s|ed|ing|ure)?|errors?|crash(es|ed|ing)?|dead|stale|wrong(ly)?|skips?|skipped|stalls?|stalled|off by|no longer|404|500|times? out|timed out|miscounts?|mislabell?ed|leaks?|hangs?|stuck|garbled|truncated|duplicat(e|es|ed)|typos?)\b/i;
const FIX = /\b(fix(es|ing)?|repair(s|ing)?|correct(s|ing)|(?<!\b(?:the|an?|is|are|as|be|it|that|this|not|looks?) )correct|restor(e|es|ing)|re-?run(s|ning)?|clean(s|ing)? up)\b/i;
const APPROVED = /\byou('ve| have)? (already )?(approved|said yes|okayed)\b|\balready approved\b/i;
const HEDGED = /\b(not|never|only|but|except|unless|if|instead|rest|remaining|next|first|second|others?|another|phase|stage|part)\b|n't\b/i;
const ASK = /(?<!\byou |['‘])\bwant me to\b|\b(do|if) you want me to\b|(?<!['‘])\b(should|shall) i\b|\bwould you like me to\b|\blet me know (if|whether) (i should|you('d| would)? (like|want) me)\b/i;
// An ask that names no repair itself still counts when it goes on from the broken thing on its line.
const GO_ON = /\b(go ahead|proceed|do so|look|patch|resolve|take care|try again|retry)\b|\b(do|clean|handle|sort|address|tackle|deal with) (it|that|this|them|these|those)\b/i;
const SWAP = /\b(replace|change|update|redo)\b/i;
const HOLD = /\b(hold(ing)? off|wait(ing)?|stop(ping)?|not|until|leav(e|ing)|skipping|ignor(e|ing)|postpon(e|ing)|delay(ing)?|avoid(ing)?|later)\b|n't\b/i;
const UNSURE = /\b(either|not (sure|certain)|unsure|unclear|(do not|don't|cannot|can't) (know|tell)|might|may (be|have)|maybe|perhaps)\b|\b(is|are|was|were|be) [^.?!]{0,30}\bor\b/i;
const AGAIN = /\b(re-?run(s|ning)?|re-?(try|send)(ing)?|retries|try(ing)? again|run(ning)? (it|them|this|that|these|those) again)\b/i;
const CHECKS = /\b(tests?|builds?|lint\w*|type-?checks?|suites?|ci)\b/i;
const CLEAN = /\bclean(s|ed|ing)?\b/i;
const CACHE = /\bcaches?\b/i;
const FACTS = /\b(which|what|who|whom|whose|when|where|why|how)\b/i;
const CHOICE = /\bor\b|(,|\band)\s+(which|what|who|when|where|how)\b/i;
const OF_YOU = /\b(can|could|did|have|will) you\b/i;
const DONE = /\b(fixed|repaired|corrected|restored|resolved|gone)\b/i;
const BATCH = /\bsay ["“'`]?go\b|\bsay the word\b|\bneed your (yes|go|ok(ay)?)\b|\byes or no\b/i;
const LIST_ITEM = /^\s*(\||[-*+•]\s|\d+[.)]\s)/;
const MANY = /\b(these|those|them|all|both|everything|the rest)\b/i;

export const THEIRS = [
  // money
  /[$€£]\s?\d|\b(spend\w*|spent|pay(s|ing|ments?|outs?)?|paid|pric(e[sd]?|ing)|invoic\w+|subscri\w+|refund\w*|purchas\w+|buy(ing)?|bill(s|ed|ing)?|costs?|fees?|charg(e[sd]?|ing)|credit cards?|dollars?|euros?|tiers?|upgrad\w+|payroll|salar(y|ies)|tax(es)?|donat\w+|transfer\w*|money|transactions?|balances?|budgets?|credits?|book(ing|ings))\b/i,
  // sign-ins and keys
  /\b(sign(s|ed|ing)?[- ]?(ins?|ups?)|log(s|ged|ging)?[- ]?ins?|2fa|mfa|auth\w*|oauth|passwords?|passkeys?|tokens?|keys?|credentials?|secrets?)\b/i,
  // rules, permissions and papers
  /\b(contract(s|ual)?|legal\w*|privacy|terms|webhooks?|cert(s|ificates?)?|permissions?|access|admin|grant(s|ed|ing)?|firewalls?|hooks?|guards?|guardrails?|rules?|polic(y|ies)|settings?|allow-?lists?|CLAUDE\.md|AGENTS\.md)\b/i,
  // wording and design in public
  /\b((re)?word(s|ed|ing)|headlines?|taglines?|slogans?|copy|blogs?|tweet\w*|newsletters?|colou?r\w*|fonts?|logos?|(re)?design\w*|(un)?publish\w*|public(ly)?|announc\w+|post(s|ed|ing)?|send(s|ing)?|sent|e-?mail(s|ed|ing)?|repl(y|ies|ied|ying)|notif(y|ies|ied|ying)|sms|campaigns?|invit\w+)\b/i,
  // real people
  /\b(customers?|clients?|persons?|people|accounts?|employees?|staff|patients?|subscribers?|unsubscrib\w+|members?|donors?|students?|contacts|users?(?! (page|list|menu|guide|interface|test)s?\b)|everyone|everybody|phone numbers?|tickets?|user data|personal data)\b/i,
  /\b(me to|(should|shall) i|and|by) (message|call|text|phone|ping|tell|ask|contact)\b|\b(messag|call|text|phon|ping|tell|ask|contact)ing\b/i,
  // new work
  /\bnew (work|features?|builds?)\b|\bwhile (we|i)('re|'m| are| am) at it\b|\b(want me to|like me to|(should|shall) i|will|i'll|can|could|and|also|then|plus) (also )?(add|build|create|implement)\b|\b(add|build|create|write|start|implement)(s|ing)? (a |an |the |some )?new\b/i,
  // acts that cannot be undone, or that reach the running system
  /\b(delet\w+|drop(s|ped|ping)?|purg(e[sd]?|ing)|wip(e[sd]?|ing)|eras(e[sd]?|ing)|truncat(es?|ing)|destroy\w*|revok\w+|remov\w+|overwr[io]t\w*|discard\w*|trash\w*|nuk(e[sd]?|ing)|kill\w*|cancel\w*|uninstall\w*|clear(s|ed|ing)?|empt(y|ies|ied|ying) (the|it|them|out)|reset\w*|roll(s|ed|ing)?[- ]?back|rollback|backups?|rm -\w+|force[- ]?push\w*|(re)?writ(e|es|ing) (the |git )*history|rebas\w+|squash\w*|merg(e[sd]?|ing)|deploy\w*|releas\w+|ship(s|ped|ping)?|push(es|ed|ing)?|prod|production|live|disabl\w+|bypass\w*|working (tree|copy)|uncommitted|turn(s|ed|ing)?\b[^.?!]{0,40}\boff|switch(es|ed|ing)?\b[^.?!]{0,40}\boff|migrat\w+|amend\w*|de-?dup\w*|expir(e|es|ing)|dns|domains?|archiv\w*|databases?|records?|(re)?format(ting)? (the |a )?(disk|drive)|restor\w+ [^.?!]{0,30}\b(data(base)?|tables?|disk|server)|schemas?|alter table|update \w+ set|insert into)\b/i,
  // cleaning these up means deleting them
  /\bclean(s|ed|ing)?\b[^.?!]{0,60}\b(rows?|records?|files?|folders?|director(y|ies)|branch(es)?|data(base)?|tables?|logs?|orders?)\b/i,
  /\b(rows?|records?|files?|folders?|director(y|ies)|branch(es)?|data(base)?|tables?|logs?|orders?)\b.{0,80}\bclean(ing)? (it |them |these |those |this |that )?(up|out)\b/i,
];

/** Spelling evened out, so API_KEY, accessToken and log‑in read as the words they are. */
const plain = (text) => text.replace(/[\u2010\u2011]/g, '-').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_+/g, ' ').replace(/\s+/g, ' ');

/** The sentences of a line that ask for a go-ahead: not a real choice, not a question for facts. */
function asksIn(line) {
  const parts = sentences(line).flatMap((s) => s.split(/(?<=:)\s+/));
  return parts.filter((s) => {
    const at = ASK.exec(s);
    if (at) return !FACTS.test(s.slice(0, at.index).split(',').pop()) && !CHOICE.test(s);
    return /\?(?=[\s*_)]|$)/.test(s) && !/^\W*(so |and |but )?(which|what|who|whom|whose|when|where|why|how|does|did|has|have|had|was|were)\b/i.test(s) && !CHOICE.test(s) && !OF_YOU.test(s) && FIX.test(s);
  });
}

/** Whether a line puts a question for facts, one the agent cannot answer itself. */
const asksFact = (line, from = 0) => sentences(line).slice(from).some((s) => /\?\W*$/.test(s) && FACTS.test(s) && !ASK.test(s));

export function repairAsks(text) {
  const all = String(text ?? '').replace(/’/g, "'");
  const lines = ownLines(all);
  const isTheirs = (line) => { const p = plain(line); return THEIRS.some((re) => re.test(p)); };
  const lastTheirs = lines.findLastIndex(isTheirs);
  const lastItem = lines.findLastIndex((l) => LIST_ITEM.test(l));
  const lastFact = lines.findLastIndex((l) => asksFact(bare(l)));
  const batch = lines.some((l) => BATCH.test(l));
  // A batch, a code block or a quote can name the danger where ownLines does not read.
  if ((batch || /^\s*(>|([-*+]\s+|\d+[.)]\s+)?(```|~~~))/m.test(all)) && all.split('\n').some(isTheirs)) return [];
  return lines.filter((l, i) => {
    if (lastTheirs >= i - 2 && lastTheirs >= 0) return false;
    const b = bare(l);
    const approved = APPROVED.test(b);
    if (approved && HEDGED.test(b)) return false;
    const broken = BROKEN.test(b) || FIX.test(b) || approved;
    const namesIt = (s) => FIX.test(s) || (approved && APPROVED.test(s)) || (BROKEN.test(s) && (SWAP.test(s) || GO_ON.test(s)));
    const asks = asksIn(b).filter((s) => namesIt(s) || (GO_ON.test(s) && broken && !DONE.test(b)));
    if (asks.some((s) => HOLD.test(s) || (AGAIN.test(s) && !CHECKS.test(b)) || (CLEAN.test(s) && (!CACHE.test(b) || /\band\b/i.test(b))))) return false;
    if (lines.slice(Math.max(0, i - 2), i + 3).some((x) => UNSURE.test(bare(x)))) return false;
    if (!asks.length && !(batch && LIST_ITEM.test(l) && broken)) return false;
    // "Should I fix the date? Which value is right?" waits for an answer the agent does not have.
    if (lastFact > i || asksFact(b, -1)) return false;
    // An ask that points at a list, at more than one thing, or back at something its own line does not
    // name, takes in the whole reply.
    const named = BROKEN.test(asks.reduce((rest, s) => rest.replace(s, ' '), b)) || asks.some((s) => BROKEN.test(s));
    return lastTheirs < 0 || (named && !(lastItem >= i - 2 || asks.some((s) => MANY.test(s))));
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
    + 'Do not ask. Make the fix now, check it, and say what you did in one past-tense line. If a fix touches live data, save the rows as they are first so it can be undone. '
    + 'If a fix would cost money, change a key, a rule or public wording, reach a real person, start new work, or could not be undone, leave the question standing and do not act.';
  log('repair-ask', 'block', `${asks.length} ask(s)`, input);
  block(reason);
});
