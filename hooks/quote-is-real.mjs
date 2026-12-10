#!/usr/bin/env node
// quote-is-real: PreToolUse on Write, Edit, MultiEdit, Agent and Task.
//
// WHAT IT CHECKS: a quotation attributed to the person, written into a file or a helper's prompt, is
// something the person actually typed in this session. The attribution forms it reads are a label
// from config `quoteLabels` (default `User`, `Asked`, `The user said`), optionally followed by a date,
// then a colon and a quotation in straight or curly double quotes:
//     User, 2026-01-14: "ship the fix tonight"
//     Asked: "make the export faster"
// A quotation of three words or more that matches none of the person's typed messages (case, spacing
// and punctuation ignored; an ellipsis may join pieces) is refused.
//
// WHY: an agent that paraphrases an instruction and then puts quotation marks around the paraphrase
// has manufactured authority. Every later agent reads it as the person's own words. Approvals,
// rulings and briefs all lean on quotes; the quote has to be real.
//
// FAILS CLOSED: an attributed quote with an unreadable transcript is refused.

import { readInput, readText, typedMessages, config, deny, log, runGuard } from './lib/io.mjs';

const norm = (s) => String(s).toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9'\s]/g, ' ').replace(/\s+/g, ' ').trim();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function attributedQuotes(text, labels) {
  const out = [];
  const re = new RegExp(`(?:^|[\\s(\\[])(?:${labels.map(esc).join('|')})(?:,?\\s*\\d{4}-\\d{2}-\\d{2})?\\s*:\\s*(?:"([^"\\n]+)"|“([^”\\n]+)”)`, 'gi');
  for (const m of String(text ?? '').matchAll(re)) out.push(m[1] ?? m[2]);
  return out;
}

export function isTypedQuote(quote, typed) {
  const pieces = String(quote).split(/\.\.\.|…/).map(norm).filter(Boolean);
  if (!pieces.length) return true;
  if (pieces.join(' ').split(' ').length < 3) return true;
  const hay = typed.map(norm);
  return hay.some((h) => {
    let at = 0;
    for (const p of pieces) { const i = h.indexOf(p, at); if (i < 0) return false; at = i + p.length; }
    return true;
  });
}

function textsOf(input) {
  const ti = input?.tool_input ?? {};
  const tool = String(input?.tool_name ?? '');
  if (tool === 'Write') return [ti.content];
  if (tool === 'Edit') return [ti.new_string];
  if (tool === 'MultiEdit') return (ti.edits ?? []).map((e) => e?.new_string);
  if (tool === 'Agent' || tool === 'Task') return [ti.prompt];
  return [];
}

export function verdict(input, transcriptText, cfg) {
  const quotes = textsOf(input).flatMap((t) => attributedQuotes(t, cfg.quoteLabels));
  if (!quotes.length) return null;
  if (transcriptText === null) return 'Refused: this attributes a quotation to the person, and the session transcript could not be read to check it.';
  const typed = typedMessages(transcriptText);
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
