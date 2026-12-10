#!/usr/bin/env node
// outward-send: PreToolUse on connector tools that send something to another person or post it in
// public: send, reply, forward, post, publish, invite, share.
//
// WHAT IT DOES: holds the send and shows the person the harness's own approval prompt, with who it
// goes to, the subject and the opening words. The person taps allow or deny. A send never goes out on
// the agent's own judgement, in any permission mode. Drafts, searches and reads pass untouched.
//
// WHY: "stop and ask before any send to a third party that is hard to recall" sat in an instruction
// file for months with no check behind it. An audit found email to any recipient and social posts
// passing every check.
//
// IN A RUN WITH NOBODY PRESENT (a scheduled job) the prompt cannot be answered, so nothing is sent.
// That is intended.
//
// CONFIG: `sendTools`, extra regular expressions (as strings) for tool names to hold;
// `sendToolsAllow`, tool names that never leave the machine (a message between your own agents).

import { readInput, config, ask, log, runGuard } from './lib/io.mjs';

export const SEND = /^mcp__.+__(?:[\w-]*_)?(send|send_message|send_email|reply|reply_all|forward|post|publish|create_post|share|invite|create_invite|create_event|update_event)(?:_[\w-]*)?$/i;
const NOT_SEND = /__(?:[\w-]*_)?(draft|drafts|create_draft|search|list|get|read)(?:_[\w-]*)?$/i;

export function held(tool, cfg) {
  if ((cfg.sendToolsAllow ?? []).includes(tool)) return false;
  if ((cfg.sendTools ?? []).some((s) => new RegExp(s).test(tool))) return true;
  if (NOT_SEND.test(tool)) return false;
  return SEND.test(tool);
}

export function summary(ti) {
  const pick = (...keys) => {
    for (const k of keys) {
      const v = ti?.[k];
      if (Array.isArray(v) && v.length) return v.join(', ');
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return '';
  };
  const clip = (s, n) => (s.length > n ? `${s.slice(0, n).trimEnd()} ...` : s);
  const to = pick('to', 'recipient', 'recipients', 'attendees', 'email', 'channel');
  const subject = pick('subject', 'title', 'summary');
  const body = pick('body', 'text', 'message', 'content', 'description').replace(/\s+/g, ' ');
  return [to && `To: ${clip(to, 160)}`, subject && `Subject: ${clip(subject, 120)}`, body && `Opens: ${clip(body, 200)}`].filter(Boolean).join('\n');
}

runGuard(import.meta.url, () => {
  if (process.env.GUARDRAILS_OUTWARD_SEND === '0') return;
  const input = readInput();
  if (!input) return;
  const tool = String(input.tool_name ?? '');
  const cfg = config(input, { sendTools: [], sendToolsAllow: [] });
  if (!held(tool, cfg)) return;
  const what = summary(input.tool_input ?? {});
  const reason = `This sends something to another person and is hard to recall. Approve only if you mean it to go now.${what ? `\n${what}` : ''}`;
  log('outward-send', 'ask', reason, input);
  ask(reason);
});
