#!/usr/bin/env node
// outward-send: PreToolUse on connector tools that send something to another person or post it in
// public: send, reply, forward, post, publish, invite, share.
//
// WHAT IT DOES: holds the send and shows the person the harness's own approval prompt, with who it
// goes to (copies included), the subject and the opening words. The person taps allow or deny. A send
// it holds never goes out on the agent's own judgement. Drafts, searches and reads pass untouched.
//
// WHY: "stop and ask before any send to a third party that is hard to recall" sat in an instruction
// file for months with no check behind it. An audit found email to any recipient and social posts
// passing every check.
//
// IN A RUN WITH NOBODY PRESENT (a scheduled job) the prompt cannot be answered, so nothing is sent.
// That is intended.
//
// WHAT IT DOES NOT SEE: it matches the verbs above, plus creating or updating a calendar event, in the
// tool's name, whether written send_email, send-email or sendEmail. A connector that sends under
// another verb (add_comment, create_tweet, schedule_message, resend) passes until `sendTools` names it.
// A name that ends in draft, such as send_message_draft, is read as making a draft. A name that ends
// in list, such as send_bulk_list, is read as a list.
//
// CONFIG: `sendTools`, extra regular expressions (as strings) for tool names to hold;
// `sendToolsAllow`, tool names that never leave the machine (a message between your own agents).

import { readInput, config, ask, log, regexOf, runGuard } from './lib/io.mjs';

const SEND = /(?:^|_)(send|reply|forward|post|publish|share|invite|(?:create|update)_(?:calendar_)?events?)(?=_|$)/;
const READ = /^(?:list|get|search|read|fetch|find|query|count|view|check|export|download|lookup|preview)$/;
const READ_LAST = /_(?:list|get|search|read)$/;
// The draft is what goes out, or the name says it sends as well.
const SENDS_ANYWAY = /(?:^|_)(?:(?:send|publish)_drafts?|drafts?_(?:send|publish)|and_(?:send|reply|forward|post|publish|share))(?:_|$)/;

/** A tool name as lower-case words joined by _, whether written send-email, sendEmail or SENDEmail. */
const wordsOf = (name) => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join('_');

function sends(name) {
  const m = SEND.exec(name);
  if (!m) return false;
  if (SENDS_ANYWAY.test(name)) return true;
  if (/(?:^|_)drafts?(?:_|$)/.test(name)) return false;
  // A reading word counts before the verb (fetch_post), not after it (send_export). view_publish puts a view up.
  if (name.slice(0, m.index).split('_').some((w) => READ.test(w) && !(w === 'view' && m[1] === 'publish'))) return false;
  return !READ_LAST.test(name) || name.includes('_to_', m.index);
}

export function held(tool, cfg) {
  if (cfg.sendToolsAllow.includes(tool)) return false;
  if (cfg.sendTools.some((s) => regexOf(s)?.test(tool))) return true;
  // The server's name says nothing about the tool. When the name has more than one `__` the server may
  // end at any of them, so a last part that reads settles it.
  const [, ...parts] = /^mcp__/.test(tool) ? tool.slice(5).split('__') : [];
  const last = wordsOf(parts.at(-1) ?? '');
  return sends(last) || (parts.length > 1 && !READ.test(last.split('_')[0]) && sends(wordsOf(parts.join('_'))));
}

const PERSON = ['email', 'address', 'emailAddress', 'name', 'id'];

/** A value as display text: a string, a number, or the first of `keys` an object holds. Nothing real nests deeper than a few levels. */
function show(v, keys, depth = 0) {
  if (typeof v === 'string' || typeof v === 'number') return String(v).replace(/\s+/g, ' ').trim();
  if (depth > 20) return '';
  if (Array.isArray(v)) return v.map((x) => show(x, keys, depth + 1)).filter(Boolean).join(', ');
  if (!v || typeof v !== 'object') return '';
  for (const k of keys) { const s = Array.isArray(v[k]) ? '' : show(v[k], keys, depth + 1); if (s) return s; }
  return '';
}

export function summary(ti) {
  const first = (keys, inside) => {
    for (const k of keys) { const text = show(ti?.[k], inside); if (text) return { text, value: ti[k] }; }
    return { text: '' };
  };
  const clip = (s, n) => (s.length > n ? `${s.slice(0, n).trimEnd()} ...` : s);
  const people = (label, ...keys) => {
    const { text, value } = first(keys, PERSON);
    const n = Array.isArray(value) ? value.length : text.split('@').length - 1;
    return text && `${label}: ${clip(text, 160)}${text.length > 160 && n > 1 ? ` (${n} in all)` : ''}`;
  };
  const subject = first(['subject', 'title', 'summary'], []).text;
  const body = first(['body', 'text', 'message', 'content', 'description'], ['content', 'text']).text;
  return [
    people('To', 'to', 'recipient', 'recipients', 'toRecipients', 'attendees', 'email', 'emails', 'emailAddress', 'channel', 'channel_id', 'channelId', 'user_id', 'userId', 'phone', 'chat_id'),
    people('Cc', 'cc', 'ccRecipients'),
    people('Bcc', 'bcc', 'bccRecipients'),
    subject && `Subject: ${clip(subject, 120)}`,
    body && `Opens: ${clip(body, 200)}`,
  ].filter(Boolean).join('\n');
}

runGuard(import.meta.url, () => {
  if (process.env.GUARDRAILS_OUTWARD_SEND === '0') return;
  const input = readInput();
  if (!input) return;
  const tool = String(input.tool_name ?? '');
  const cfg = config(input, { sendTools: [], sendToolsAllow: [] });
  if (!held(tool, cfg)) return;
  // The send is held whatever the summary can show: a summary that breaks must not let it out.
  let what = '';
  try { what = summary(input.tool_input ?? {}); } catch { what = ''; }
  const reason = `This sends something to another person and is hard to recall. Approve only if you mean it to go now.${what ? `\n${what}` : ''}`;
  log('outward-send', 'ask', reason, input);
  ask(reason);
});
