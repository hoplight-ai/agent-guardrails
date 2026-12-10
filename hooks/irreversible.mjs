#!/usr/bin/env node
// irreversible: PreToolUse on Bash and on any database tool whose name ends execute_sql or
// apply_migration.
//
// WHAT IT STOPS: a command a later commit cannot undo. A forced push, a hard reset, a history
// rewrite, deleting a branch, discarding uncommitted changes (checkout -- , checkout ., restore,
// switch --discard-changes), a recursive delete outside build output, deleting a repository,
// release or hosted project, and SQL that drops, truncates, alters, or deletes or updates rows with
// no WHERE clause.
//
// THE UNLOCK: a person types the unlock phrase (config `unlockPhrase`, or GUARDRAILS_UNLOCK_PHRASE)
// as a whole message or as a line on its own. The phrase inside a sentence, a pasted log, a file the
// agent read or the agent's own text unlocks nothing. With no phrase configured, nothing unlocks and
// every gated command is refused with the reason. Once typed, the phrase holds for the rest of the
// session: it is a person's yes to irreversible work in this session, not to one command.
//
// WHY A PHRASE AND NOT A RULE: a sentence in an instruction file asking an agent to stop and ask is
// read, agreed with, and skipped under pressure. A refusal on the call is not skipped.
//
// QUOTED TEXT: the message of a commit or a pull request can describe a dangerous command without
// running it. Text passed to git or gh as a message, title or body is removed before the scan, and
// only there: `bash -c "git push --force"` is still caught.
//
// FAILS OPEN on input it cannot parse, and says so in the log.

import { readInput, readText, typedPhrase, config, deny, log, runGuard } from './lib/io.mjs';

const BUILD_OUTPUT = /^(?:\.\/)?(?:[\w.-]+\/)*(node_modules|dist|build|out|coverage|\.next|\.turbo|\.cache|\.parcel-cache|target|tmp|__pycache__)\/?$/;

// git's own options before the subcommand: -C <dir>, -c <key=value>, and long options.
const GIT = String.raw`\bgit(?:\s+(?:-[Cc]\s+(?:"[^"]*"|'[^']*'|\S+)|--[\w-]+(?:=\S+)?))*\s+`;
const g = (rest) => new RegExp(GIT + rest);
// A short flag alone or inside a cluster: -f, -fu, -uf.
const short = (letter) => String.raw`\s-(?!-)[a-zA-Z]*${letter}[a-zA-Z]*(?=\s|$)`;

const SHELL_RULES = [
  ['a forced push', g(String.raw`push\b[^\n;&|]*(?:\s--force(?:-with-lease|-if-includes)?\b|${short('f')}|\s\+\S)`)],
  ['a remote branch delete', g(String.raw`push\b[^\n;&|]*(?:\s--delete\b|${short('d')}|\s:\S)`)],
  ['a hard reset', g(String.raw`reset\b[^\n;&|]*\s--hard\b`)],
  ['a branch delete', g(String.raw`branch\b[^\n;&|]*(?:${short('[dD]')}|\s--delete\b)`)],
  ['removing untracked files', g(String.raw`clean\b[^\n;&|]*${short('f')}`)],
  ['discarding uncommitted changes', g(String.raw`(?:checkout|switch)\b[^\n;&|]*(?:\s--\s|\s\.(?=\s|$)|${short('f')}|\s--force\b|\s--discard-changes\b)`)],
  // restore throws away working-tree edits unless it only unstages (--staged without --worktree).
  ['discarding uncommitted changes', g(String.raw`restore\b(?:(?![^\n;&|]*\s(?:--staged|-S)\b)|(?=[^\n;&|]*\s(?:--worktree|-W)\b))`)],
  ['a history rewrite', g(String.raw`(?:filter-branch|filter-repo)\b`)],
  ['a history rewrite', g(String.raw`(?:reflog\s+expire|update-ref\s+-d)\b`)],
  ['dropping stashed work', g(String.raw`stash\s+(?:drop|clear)\b`)],
  ['a forced worktree removal', g(String.raw`worktree\s+remove\b[^\n;&|]*(?:\s--force\b|${short('f')})`)],
  ['deleting a repository or release', /\bgh\s+(?:repo|release)\s+delete\b/],
  ['resetting or deleting a hosted database', /\bsupabase\s+(?:db\s+reset|projects\s+delete|branches\s+delete)\b/],
  ['removing a deployment or project', /\bvercel\s+(?:rm|remove|project\s+rm)\b/],
];

const SQL_RULES = [
  ['dropping a database object', /\bdrop\s+(?:table|schema|database|view|materialized\s+view|function|index|type|column|policy|trigger)\b/i],
  ['truncating a table', /\btruncate\b/i],
  ['changing a live schema', /\balter\s+table\b/i],
];

/** SQL statements, comments removed, split on semicolons. */
function statements(sql) {
  return String(sql).replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').split(';').map((s) => s.trim()).filter(Boolean);
}

export function sqlVerdict(sql) {
  for (const s of statements(sql)) {
    for (const [what, re] of SQL_RULES) if (re.test(s)) return what;
    if (/\bdelete\s+from\b/i.test(s) && !/\bwhere\b/i.test(s)) return 'deleting every row of a table';
    if (/\bupdate\s+[\w."]+\s+set\b/i.test(s) && !/\bwhere\b/i.test(s)) return 'updating every row of a table';
  }
  return null;
}

/** Remove the text git and gh carry as a message, title or body: words about a command, not one. */
export function stripMessages(cmd) {
  return String(cmd).replace(/\b(git|gh)\b([^\n;&|]*)/g, (m) =>
    m.replace(/(\s(?:-m|--message|-t|--title|-b|--body|--notes)(?:=|\s+))("(?:[^"\\]|\\.)*"|'[^']*')/g, '$1""'));
}

function recursiveDelete(cmd) {
  for (const seg of cmd.split(/&&|\|\||[;|\n]/)) {
    const words = seg.trim().split(/\s+/);
    const at = words.findIndex((w) => w === 'rm' || w.endsWith('/rm'));
    if (at < 0) continue;
    const args = words.slice(at + 1);
    const flags = args.filter((a) => a.startsWith('-'));
    if (!flags.some((f) => /^-[a-zA-Z]*[rR]/.test(f) || f === '--recursive')) continue;
    const targets = args.filter((a) => !a.startsWith('-')).map((a) => a.replace(/^["']|["']$/g, ''));
    if (!targets.length || targets.some((t) => !BUILD_OUTPUT.test(t))) return true;
  }
  return false;
}

export function shellVerdict(command) {
  const cmd = stripMessages(command);
  for (const [what, re] of SHELL_RULES) if (re.test(cmd)) return what;
  if (recursiveDelete(cmd)) return 'a recursive delete outside build output';
  const inline = /\b(?:psql|sqlite3|mysql|supabase\s+db\s+execute)\b/.test(cmd) ? sqlVerdict(cmd) : null;
  return inline;
}

export function verdict(input, transcriptText, cfg) {
  const tool = String(input?.tool_name ?? '');
  let what = null;
  let shown = '';
  if (tool === 'Bash') {
    shown = String(input?.tool_input?.command ?? '');
    what = shellVerdict(shown);
  } else if (/(?:execute_sql|apply_migration)$/.test(tool)) {
    shown = String(input?.tool_input?.query ?? input?.tool_input?.sql ?? '');
    what = sqlVerdict(shown);
    if (!what && /apply_migration$/.test(tool)) what = 'a schema change applied to a live database';
  }
  if (!what) return null;
  const phrase = process.env.GUARDRAILS_UNLOCK_PHRASE || cfg.unlockPhrase || '';
  if (phrase && transcriptText && typedPhrase(transcriptText, phrase)) return null;
  if (!phrase) {
    return `Refused: ${what} cannot be undone, and no unlock phrase is configured, so nothing can unlock it in this session. `
      + 'Set unlockPhrase in .claude/guardrails.json (or GUARDRAILS_UNLOCK_PHRASE) to a phrase the person chooses.';
  }
  return `Refused: ${what} cannot be undone. Nobody has typed "${phrase}" as a message of its own in this session. `
    + 'Write the exact command in your reply, say what it destroys, and stop. Retry only after the person types the phrase.';
}

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input) { log('irreversible', 'pass-unreadable', 'the call could not be parsed, so it was let through unjudged', null); return; }
  const cfg = config(input, { unlockPhrase: '' });
  const transcript = input.transcript_path ? readText(input.transcript_path) : null;
  const reason = verdict(input, transcript, cfg);
  if (!reason) return;
  log('irreversible', 'deny', reason, input);
  deny(reason);
});
