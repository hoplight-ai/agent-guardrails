#!/usr/bin/env node
// review-rounds: PreToolUse on Agent and Task.
//
// WHAT IT DOES: caps how many times one piece of work is sent to a reviewer. A reviewer is a helper
// whose prompt opens with a line of this form:
//     REVIEW job=<job> kind=<code|design|...> round=<n>
// The guard counts the reviewer calls this session already made for the same job and kind, from the
// transcript itself (not the round number the agent writes), and refuses the call once the cap
// (config `reviewRounds`, default 3) is reached. At the cap the agent stops and reports the last
// reviewer's open findings word for word, as not done.
//
// WHY: without a cap, a review loop runs until the reviewer runs out of new things to say, and each
// round re-reads the whole session. With a cap, the agent fixes what matters first and hands the
// rest to a person.
//
// The author never grades its own work: the review line is also what a close step looks for to
// prove a reviewer other than the author passed the commit being landed.

import { readInput, readText, allToolUses, config, deny, log, runGuard } from './lib/io.mjs';

export const REVIEW_LINE = /^\s*REVIEW\s+job=(\S+)\s+kind=(\S+)\s+round=(\d+)/;

export function reviewKey(prompt) {
  const m = REVIEW_LINE.exec(String(prompt ?? '').split('\n').find((l) => l.trim()) ?? '');
  return m ? { job: m[1], kind: m[2], round: Number(m[3]) } : null;
}

export function verdict(input, transcriptText, cfg) {
  const tool = String(input?.tool_name ?? '');
  if (tool !== 'Agent' && tool !== 'Task') return null;
  const key = reviewKey(input.tool_input?.prompt);
  if (!key) return null;
  const prior = allToolUses(transcriptText ?? '').filter((u) => (u.name === 'Agent' || u.name === 'Task') && u.id !== input.tool_use_id)
    .map((u) => reviewKey(u.input?.prompt)).filter((k) => k && k.job === key.job && k.kind === key.kind).length;
  if (prior < cfg.reviewRounds) return null;
  return `Refused: job ${key.job} has had ${prior} ${key.kind} reviews in this session, and the cap is ${cfg.reviewRounds}. `
    + 'Stop here and report the work as not done, with the last reviewer\'s open findings quoted word for word.';
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input) return;
  const cfg = config(input, { reviewRounds: 3 });
  const reason = verdict(input, input.transcript_path ? readText(input.transcript_path) : '', cfg);
  if (!reason) return;
  log('review-rounds', 'deny', reason, input);
  deny(reason);
});
