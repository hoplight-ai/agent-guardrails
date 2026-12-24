#!/usr/bin/env node
// review-rounds: PreToolUse on Agent and Task.
//
// WHAT IT DOES: caps how many times one piece of work is sent to a reviewer. A reviewer is a helper
// whose prompt opens with a line of this form:
//     REVIEW job=<job> kind=<code|design|...> round=<n>
// The guard counts the reviewer calls this session already made for the same job and kind, by the main
// agent or by a helper, from the transcripts themselves (not the round number the agent writes), and
// refuses the call once the cap (config `reviewRounds`, default 3) is reached. Letter case and quotes
// around the job and kind do not matter. A call that a guard refused is not a round. At the cap the agent stops and reports the last
// reviewer's open findings word for word, as not done.
//
// WHY: without a cap, a review loop runs until the reviewer runs out of new things to say, and each
// round re-reads the whole session. With a cap, the agent fixes what matters first and hands the
// rest to a person.
//
// WHAT IT DOES NOT SEE: a job sent out again under another name, or a prompt whose first line is not
// a review line. An unreadable transcript counts as no reviews.
//
// The author never grades its own work: the review line is also what a close step looks for to
// prove a reviewer other than the author passed the commit being landed.

import fs from 'node:fs';
import path from 'node:path';
import { readInput, readText, records, blocksOf, config, deny, log, runGuard } from './lib/io.mjs';

export const REVIEW_LINE = /^\s*REVIEW\s+job=(\S+)\s+kind=(\S+)\s+round=(\d+)/;

const name = (s) => s.replace(/^["'`]+/, '').replace(/(?<!["'`,;])["'`,;]+$/, '').toLowerCase();

export function reviewKey(prompt) {
  const m = REVIEW_LINE.exec(String(prompt ?? '').split('\n').find((l) => l.trim()) ?? '');
  return m ? { job: name(m[1]), kind: name(m[2]), round: Number(m[3]) } : null;
}

/** The session's own transcript and those of its helpers, wherever the call came from. */
function transcriptsOf(input) {
  const given = String(input?.transcript_path ?? '');
  if (!given) return [];
  const session = given.replace(/[\\/]subagents[\\/].*$|\.jsonl$/, '');
  const dir = path.join(session, 'subagents');
  let helpers = [];
  try { helpers = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(dir, f)); } catch { /* no helpers */ }
  return [...new Set([given, `${session}.jsonl`, ...helpers].map((f) => path.normalize(f)))].map((f) => readText(f) ?? '');
}

/** The reviewer calls in one transcript that ran, up to the call being judged when it is there. */
function reviewsIn(text, currentId) {
  if (!text.includes('REVIEW')) return [];
  const uses = [];
  const refused = new Set();
  for (const b of records(text).flatMap(blocksOf)) {
    if (b.type === 'tool_use' && (b.name === 'Agent' || b.name === 'Task')) uses.push({ id: b.id, key: reviewKey(b.input?.prompt) });
    else if (b.type === 'tool_result' && b.is_error === true && JSON.stringify(b.content ?? '').includes('Refused:')) refused.add(b.tool_use_id);
  }
  // A call written after this one is a later round, even when both were started together.
  const here = currentId ? uses.findIndex((u) => u.id === currentId) : -1;
  return (here < 0 ? uses : uses.slice(0, here)).filter((u) => u.key && !refused.has(u.id));
}

/** The configured cap, or the default when it is not a number of rounds. */
function capOf(value) {
  const n = typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN;
  return n >= 0 ? n : 3;
}

export function verdict(input, transcripts, cfg) {
  const tool = String(input?.tool_name ?? '');
  if (tool !== 'Agent' && tool !== 'Task') return null;
  const key = reviewKey(input.tool_input?.prompt);
  if (!key) return null;
  const same = transcripts.flatMap((text) => reviewsIn(text, input.tool_use_id)).filter((u) => u.key.job === key.job && u.key.kind === key.kind);
  // One call can be written in two transcripts; its id is the same in both.
  const prior = new Set(same.map((u) => u.id ?? u)).size;
  const cap = capOf(cfg.reviewRounds);
  if (prior < cap) return null;
  return `Refused: job ${key.job} has had ${prior} ${key.kind} reviews in this session, and the cap is ${cap}. `
    + 'Stop here and report the work as not done, with the last reviewer\'s open findings quoted word for word.';
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input) return;
  const cfg = config(input, { reviewRounds: 3 });
  const reason = verdict(input, transcriptsOf(input), cfg);
  if (!reason) return;
  log('review-rounds', 'deny', reason, input);
  deny(reason);
});
