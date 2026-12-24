#!/usr/bin/env node
// quote-is-real: PreToolUse on Write, Edit, MultiEdit, Agent and Task.
//
// WHAT IT CHECKS: a quotation attributed to the person, written into a file or a helper's prompt, is
// something the person actually typed in this session. The attribution forms it reads are a label
// from config `quoteLabels` (default `User`, `Asked`, `The user said`), plain, bold or italic,
// optionally followed by a date, then a colon and a quotation in straight or curly double quotes, which
// may run over up to five lines:
//     User, 2026-01-14: "ship the fix tonight"
//     Asked: "make the export faster"
// A quotation of three words or more that matches none of the person's typed messages (case, spacing
// and punctuation ignored; an ellipsis may join pieces, and the last word before one may be cut short)
// is refused. Words typed after a slash command count. In a code or data file a lower-case key such as
// `user: "..."` is not an attribution. An Edit or MultiEdit is also read in place, on the file as it will
// stand: a label already in the file and words put inside its quotation marks make a quotation. One
// the file already held is left alone. A quotation that runs past 4,000 characters on one line is
// refused as too long to check.
//
// WHY: an agent that paraphrases an instruction and then puts quotation marks around the paraphrase
// has manufactured authority. Every later agent reads it as the person's own words. Approvals,
// rulings and briefs all lean on quotes; the quote has to be real.
//
// WHAT IT DOES NOT SEE: a quotation written into a notebook cell; an opening and a closing mark of
// different kinds (a curly one closed by a straight one), single quotation marks, and a date written
// any way but 2026-01-14; words dropped behind an ellipsis,
// even when they change the meaning; a typed answer to a question the agent asked, which is not in the
// transcript as a message, so quoting it is refused.
//
// FAILS CLOSED: an attributed quote with an unreadable transcript is refused.

import { readInput, readText, records, textOf, isTyped, typedMessages, config, deny, log, runGuard } from './lib/io.mjs';

const CODE_FILE = /\.(?:json[c5l]?|ya?ml|toml|ini|env|[cm]?[jt]sx?|py|rb|go|rs|java|kt|swift|php|cs|c|h|cpp|sql|sh|tf)$/i;
// Scripts written without spaces: each character stands alone, and two of them count as one word.
const NOSPACE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/gu;
const norm = (s) => String(s).normalize('NFC').toLowerCase().replace(/['’‘]/g, '').replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
  .replace(NOSPACE, ' $& ').replace(/\s+/g, ' ').trim();
const wordCount = (s) => s.replace(NOSPACE, ' ').split(' ').filter(Boolean).length + (s.match(NOSPACE)?.length ?? 0) / 2;
// The most one line of a quotation may hold, and the most blank space around the colon: without a
// bound, text with many labels and no closing mark takes time that grows with the square of its length.
const LINE_MAX = 4000;
const GAP_MAX = 200;
export const TOO_LONG = '(a quotation that runs past 4,000 characters on one line: too long to check)';
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The quotations in a text that carry one of the labels. `code` is true for a code or data file. */
export function attributedQuotes(text, labels, code = false) {
  const out = [];
  if (!labels.length) return out;
  const date = String.raw`(?:,?\s*\(?\d{4}-\d{2}-\d{2}\)?)?`;
  // A quote over several lines opens and closes on a word and has no blank line in it. Anything looser
  // reads the code between two strings as a quote.
  const body = (close) => String.raw`([^${close}\n]{1,${LINE_MAX}}|${code ? '[\\p{L}\\p{N}]' : '[^\\s' + close + ']'}[^${close}\n]{0,${LINE_MAX}}(?:\n(?![ \t>]*\n)[^${close}\n]{0,${LINE_MAX}}){1,4}${code ? '[\\p{L}\\p{N}.!?]' : '[^\\s' + close + ']'})${close}`;
  const head = String.raw`(?<=^|[\s(\[>|])[*_]{0,3}(${labels.map(esc).join('|')})[*_]{0,3}${date}[*_]{0,3}\s{0,${GAP_MAX}}:[*_]{0,3}\s{0,${GAP_MAX}}`;
  const re = new RegExp(String.raw`${head}(?:"${body('"')}|“${body('”')})`, 'giu');
  // A quotation left open across more than a line's worth of text cannot be checked, so it is not waved through.
  const open = (close) => String.raw`(?:[^${close}\n]{0,${LINE_MAX}}\n){0,4}[^${close}\n]{${LINE_MAX + 1}}`;
  const tooLong = new RegExp(String.raw`${head}(?:"${open('"')}|“${open('”')})`, 'iu');
  const s = String(text ?? '');
  if (tooLong.test(s)) out.push(TOO_LONG);
  for (const m of s.matchAll(re)) {
    const isKey = code && /^[a-z]+$/.test(m[1]) && /(?:^|[\n{,])[ \t]*$/.test(s.slice(Math.max(0, m.index - 200), m.index));
    if (!isKey) out.push(m[2] ?? m[3]);
  }
  return out;
}

/** Whether a quote is in one of the typed messages, which come normalised with a space at each end. */
export function isTypedQuote(quote, typed) {
  const cut = String(quote).split(/\.\.\.|…/).map(norm);
  // Whole words only, except that a longer piece may stop inside a word where an ellipsis follows it.
  const pieces = cut.map((p, i) => (p.includes(' ') && i < cut.length - 1 ? ` ${p}` : ` ${p} `)).filter((p) => p.trim());
  if (wordCount(pieces.join('')) < 3) return true;
  return typed.some((h) => {
    let at = 0;
    for (const p of pieces) { const i = h.indexOf(p, at); if (i < 0) return false; at = i + p.trimEnd().length; }
    return true;
  });
}

/** What a person typed with a slash command: the harness stores it as a tag, not as plain text. */
function slashCommands(transcriptText) {
  return records(transcriptText).map((d) => {
    const text = textOf(d);
    if (!/^\s*<command-(?:name|message)>/.test(text)) return '';
    const part = (tag) => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text)?.[1] ?? '';
    const typed = `${part('command-name')} ${part('command-args')}`;
    return isTyped({ ...d, message: { content: typed } }) ? typed : '';
  }).filter(Boolean);
}

function textsOf(input) {
  const ti = input?.tool_input ?? {};
  const tool = String(input?.tool_name ?? '');
  if (tool === 'Write') return [ti.content];
  if (tool === 'Edit') return [ti.new_string];
  if (tool === 'MultiEdit') return [ti.edits].flat().map((e) => e?.new_string);
  if (tool === 'Agent' || tool === 'Task') return [ti.prompt];
  return [];
}

/** The file before and after an Edit or MultiEdit, null when the file or one of the old strings is not there. */
function editedFile(input) {
  const ti = input?.tool_input ?? {};
  const tool = String(input?.tool_name ?? '');
  if (tool !== 'Edit' && tool !== 'MultiEdit') return null;
  const lf = (t) => String(t ?? '').replace(/\r\n/g, '\n');
  const read = readText(String(ti.file_path ?? ''));
  const before = lf(read);
  let after = before;
  for (const e of tool === 'Edit' ? [ti] : [ti.edits].flat()) {
    const old = lf(e?.old_string);
    const neu = lf(e?.new_string);
    if (!old && read === null && after === '') { after = neu; continue; } // an edit that makes the file
    if (!old || !after.includes(old)) return null;
    after = e.replace_all ? after.split(old).join(neu) : after.replace(old, () => neu);
  }
  return { before, after };
}

export function verdict(input, transcriptText, cfg) {
  const code = CODE_FILE.test(String(input?.tool_input?.file_path ?? ''));
  const quotes = textsOf(input).flatMap((t) => attributedQuotes(t, cfg.quoteLabels, code));
  // An edit is also read in place: a label in the file and words put inside its quotation marks make a
  // quotation that neither holds alone. Quotations the file already held are not this call's.
  const file = editedFile(input);
  if (file) {
    const had = new Set(attributedQuotes(file.before, cfg.quoteLabels, code).map(norm));
    for (const q of attributedQuotes(file.after, cfg.quoteLabels, code)) if (!had.has(norm(q)) && !quotes.includes(q)) quotes.push(q);
  }
  if (!quotes.length) return null;
  if (transcriptText === null) return 'Refused: this attributes a quotation to the person, and the session transcript could not be read to check it.';
  const typed = [...typedMessages(transcriptText), ...slashCommands(transcriptText)].map((m) => ` ${norm(m)} `);
  const fake = quotes.filter((q) => !isTypedQuote(q, typed));
  if (!fake.length) return null;
  return `Refused: ${fake.length === 1 ? 'this quotation is' : 'these quotations are'} attributed to the person but match nothing they typed in this session:\n${fake.slice(0, 5).map((q) => `  "${q}"`).join('\n')}\nQuote their exact words, or drop the quotation marks and say it is your summary.`;
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input) return;
  const cfg = config(input, { quoteLabels: ['User', 'Asked', 'The user said'] });
  const reason = verdict(input, input.transcript_path ? readText(input.transcript_path) : null, cfg);
  if (!reason) return;
  log('quote-is-real', 'deny', reason, input);
  deny(reason);
});
