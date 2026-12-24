#!/usr/bin/env node
// agent-model: PreToolUse on Agent and Task.
//
// WHAT IT CHECKS: every helper agent a session starts.
//   - A helper on a costly model (config `costlyModels`, matched as a word inside the model name or
//     id) starts only after a person has typed the model phrase (config `modelPhrase`) as a message
//     of its own in this session.
//   - A call that names no model passes only when the agent's own definition file pins one that is
//     not costly. `inherit`, or no definition at all, is refused: a helper that inherits a costly
//     parent's model is the case this exists for. A definition that replaces a built-in helper counts.
//     `inherit` named on the call itself is refused the same way, until the phrase is typed.
//   - Agent types listed in config `allowUnnamed` skip that second check: they may start with no
//     model named, and their definition is not read.
//   - `costlyModels` entries are read as patterns. An entry that is not a valid one is matched as
//     plain text.
//
// WHY: an instruction that helpers run on a cheaper model lived in one sentence. One session started
// six helpers on the top model and spent the whole limit mid-run. The default is now a check, and
// the costly model is a request the person answers, not a ban.
//
// AGENT DEFINITIONS are read from `.claude/agents/<name>.md` in the project and the home folder,
// one folder deep, looking for a `model:` line in the frontmatter. The file is found by its name, so
// the file name must equal the agent's name.
//
// WHAT IT DOES NOT SEE: a costly model that is not on the `costlyModels` list. The default list names
// only `opus`.
//
// FAILS CLOSED: a costly model with an unreadable transcript is refused.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readInput, readText, typedPhrase, config, regexOf, deny, log, runGuard, projectDir } from './lib/io.mjs';

export function costly(model, list) {
  const m = String(model ?? '').toLowerCase();
  return list.map((c) => c.trim()).some((c) => {
    const entry = regexOf(c) ? c : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // `opusplan` plans on the costly model, so a name with `plan` on its end still counts.
    return new RegExp(`(^|[^a-z])(?:${entry})(?:plan)?([^a-z]|$)`, 'i').test(m);
  });
}

/** The `model:` an agent definition pins, '' when the file has none, null when no file is found. */
export function pinnedModel(name, roots) {
  for (const root of roots) {
    const dir = path.join(root, '.claude', 'agents');
    const candidates = [path.join(dir, `${name}.md`)];
    try { for (const sub of fs.readdirSync(dir, { withFileTypes: true })) if (sub.isDirectory()) candidates.push(path.join(dir, sub.name, `${name}.md`)); } catch { /* no folder */ }
    for (const f of candidates) {
      let text;
      try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
      const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
      const m = fm && /^model:[ \t]*["']?([^"'\s#]+)/m.exec(fm[1]);
      return m ? m[1].toLowerCase() : '';
    }
  }
  return null;
}

export function verdict(input, transcriptText, cfg, roots) {
  const ti = input?.tool_input ?? {};
  const type = String(ti.subagent_type ?? 'general-purpose');
  const phrase = cfg.modelPhrase;
  const unlocked = () => Boolean(phrase && transcriptText && typedPhrase(transcriptText, phrase));
  // A model that is blank or not text names none. `inherit` on the call is the parent's model, whatever the definition pins.
  const named = typeof ti.model === 'string' ? ti.model.trim() : '';
  const inherits = named.toLowerCase() === 'inherit';
  if (named && !inherits) {
    if (!costly(named, cfg.costlyModels)) return null;
    if (unlocked()) return null;
    return `Refused: "${named}" is a costly model for a helper. Start it on a cheaper model, or say in your reply why this one needs it; ${phrase ? `a person approves by typing "${phrase}" as a message of its own.` : 'no model phrase is configured, so only a person can change this.'}`;
  }
  if (cfg.allowUnnamed?.includes(type)) return null;
  if (inherits) return unlocked() ? null : `Refused: the "${type}" helper is told to inherit this session's model. Name a model on the call (for example a mid-tier one).`;
  const pinned = pinnedModel(type, roots);
  if (pinned && pinned !== 'inherit' && !costly(pinned, cfg.costlyModels)) return null;
  if (pinned && costly(pinned, cfg.costlyModels) && unlocked()) return null;
  const why = pinned === null ? 'no definition of it pins a model, so it would inherit this session\'s'
    : pinned === '' || pinned === 'inherit' ? 'its definition inherits this session\'s model'
      : `its definition pins "${pinned}", a costly model`;
  return `Refused: the "${type}" helper names no model and ${why}. Name a model on the call (for example a mid-tier one).`;
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input) return;
  const cfg = config(input, { costlyModels: ['opus'], modelPhrase: '', allowUnnamed: [] });
  const transcript = input.transcript_path ? readText(input.transcript_path) : null;
  const roots = [projectDir(input), process.env.GUARDRAILS_HOME || os.homedir()];
  const reason = verdict(input, transcript, cfg, roots);
  if (!reason) return;
  log('agent-model', 'deny', reason, input);
  deny(reason);
});
