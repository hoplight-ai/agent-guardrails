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
// running it. Text passed to git commit, tag, notes, merge or revert, or to gh, as a message, title
// or body is removed before the scan, and only there: `bash -c "git push --force"` is still caught.
// A double-quoted message holding $( , ${ or a backtick is kept, because the shell runs what is inside,
// unless all it holds is a quoted here-document. Words about a command anywhere else (echo, grep, a
// file being written) are refused like the command.
//
// KNOWN LIMITS, all of which pass: `git checkout file` with neither `--` nor HEAD in front (it
// reads like a branch name), a rebase or an amended commit, `find -delete`, `gh api -X DELETE`, a
// script or program that does the damage inside itself, SQL in a file (`psql -f`), and database
// programs other than psql, mysql, sqlite3 and supabase. A phrase alone on a line of text pasted as
// plain words cannot be told from a typed one.
//
// FAILS OPEN on input it cannot parse, and says so in the log.

import { readInput, readText, typedPhrase, config, deny, log, runGuard } from './lib/io.mjs';
import { END, commandsIn, gitRe, joinLines, short, stripMessages } from './lib/shell.mjs';

// Build output, wherever it sits; `*` may stand for a folder on the way there.
const BUILD_OUTPUT = /^(?:\.\/)?(?:[\w.*-]+\/)*(?:node_modules|dist|build|out|coverage|\.next|\.turbo|\.cache|\.parcel-cache|target|tmp|__pycache__)\/?$/;
// Something inside it. `build`, `out` and `target` also name source folders, so those only count at the top.
const INSIDE_BUILD_OUTPUT = /^(?:\.\/)?(?:(?:[\w.*-]+\/)*(?:node_modules|dist|coverage|\.next|\.turbo|\.cache|\.parcel-cache|__pycache__)|build|out|target)(?:\/(?!\.[.*])[\w.*@+-]+)+\/?$/;

const g = (rest) => gitRe(rest);
// A long option, or a shortening of it down to `min` letters: git and rm take any that names one option (`--har`).
const long = (name, min = 1) => String.raw`\s--${name.slice(0, min)}${[...name.slice(min)].reduceRight((rest, ch) => `(?:${ch}${rest})?`, '')}(?![\w-])`;

// Options of a command-line tool between its words, each with a value when it takes one.
const NOUN = 'env|domains?|dns|certs?|alias(?:es)?|secrets?|teams|blob|git|integrations?|cache|routes?|deploy';
const OPTS = String.raw`(?:\s+-[^\s;&|]*(?:\s+(?!(?:${NOUN})\s)[^\s;&|-][^\s;&|]*)?){0,20}`;
const SUPABASE = String.raw`supabase(?:@[^\s;&|]+)?`;
const VERCEL = String.raw`vercel(?:@[^\s;&|]+)?`;
const cli = (...words) => new RegExp(String.raw`\b${words.join(String.raw`${OPTS}\s+`)}\b`);

const SHELL_RULES = [
  ['a forced push', g(String.raw`push\b[^\n;&|]*(?:\s--force(?:-with-lease|-if-includes)?\b|${long('mirror')}|${short('f')}|\s\+\S)`)],
  ['a remote branch delete', g(String.raw`push\b[^\n;&|]*(?:${long('delete', 2)}|${short('d')}|\s:\S)`)],
  ['a hard reset', g(String.raw`reset\b[^\n;&|]*${long('hard')}`)],
  ['a branch delete', g(String.raw`branch\b[^\n;&|]*(?:${short('[dD]')}|${long('delete')})`)],
  ['removing untracked files', g(String.raw`clean\b(?![^\n;&|]*(?:\s--dry-run\b|${short('n')}))[^\n;&|]*(?:${short('f')}|${long('force')})`)],
  ['discarding uncommitted changes', g(String.raw`(?:checkout|switch)\b[^\n;&|]*(?:\s--\s|\s\.${END}|\s\.{1,2}/|\s:/|${short('f')}|${long('force')}|\s--force-|${long('discard-changes', 2)})`)],
  // restore throws away working-tree edits unless it only unstages (--staged without --worktree).
  ['discarding uncommitted changes', g(String.raw`restore\b(?:(?![^\n;&|]*\s(?:--staged|-S)\b)|(?=[^\n;&|]*(?:${long('worktree')}|\s-W\b)))`)],
  ['a history rewrite', g(String.raw`(?:filter-branch|filter-repo)\b`)],
  ['a history rewrite', g(String.raw`(?:reflog\s+expire|update-ref\s+-d)\b`)],
  ['dropping stashed work', g(String.raw`stash\s+(?:drop|clear)\b`)],
  ['a forced worktree removal', g(String.raw`worktree\s+remove\b[^\n;&|]*(?:${long('force')}|${short('f')})`)],
  ['deleting a repository or release', cli('gh', '(?:repo|release)', 'delete')],
  ['resetting or deleting a hosted database', cli(SUPABASE, 'db', 'reset')],
  ['resetting or deleting a hosted database', cli(SUPABASE, '(?:projects|branches)', 'delete')],
  ['removing a deployment or project', cli(VERCEL, '(?:rm|remove)')],
  ['removing a deployment or project', cli(VERCEL, 'projects?', '(?:rm|remove)')],
];

// `git checkout HEAD file` puts the file back as it was. Judged on split words only, where a redirect is not a word.
const CHECKOUT_FROM = g(String.raw`checkout(?:\s+-(?![bB]\b)\S+)*\s+(?:HEAD|@)(?:[~^@]\S*)?(?:\s+-(?![bB]\b)\S+)*\s+[^\s-]`);

const SQL_RULES = [
  ['dropping a database object', /\bdrop\s+(?:(?:temporary|temp|unique|foreign|materialized)\s+)?(?:table|schema|database|view|function|index|type|column|policy|trigger|role|user|sequence|extension|procedure|routine|domain|publication|subscription|aggregate|server|tablespace|owned)\b/i],
  // truncate( is a function that rounds a number.
  ['truncating a table', /\btruncate\b(?!\s*\()/i],
  ['changing a live schema', /\balter\s+(?:materialized\s+)?(?:table|type|role|user|policy|database|schema|function|view)\b/i],
];
const PART = String.raw`(?:"[^"]*"|${'`[^`]*`'}|\[[^\]]*\]|[\w$]+)`;
const NAME = String.raw`${PART}(?:\s*\.\s*${PART})*`;
const TABLE = String.raw`(?!(?:set|on)\b)${NAME}(?:\s*\*)?(?:\s+(?:as\s+)?(?!set\b)${NAME})?`;
const ROW_CHANGES = [
  ['deleting every row of a table', /\bdelete\s+from\b/gi],
  ['updating every row of a table', new RegExp(String.raw`\bupdate\s+(?:only\s+)?${TABLE}(?:\s*,\s*${TABLE})*\s+set\b`, 'gi')],
];

/** A delete or update in one statement whose own brackets hold no WHERE after it. */
function everyRow(statement) {
  const marks = [...statement.matchAll(/[()]|\bwhere\b/gi)].map((m) => ({ at: m.index, mark: m[0].toLowerCase() }));
  for (const [what, re] of ROW_CHANGES) for (const m of statement.matchAll(re)) marks.push({ at: m.index, what });
  const waiting = []; // row changes with no WHERE yet, innermost last
  let depth = 0;
  for (const { mark, what } of marks.sort((a, b) => a.at - b.at)) {
    const last = waiting[waiting.length - 1];
    if (mark === '(') depth += 1;
    else if (mark === ')') { depth -= 1; if (last && last.depth > depth) return last.what; } else if (mark === 'where') { if (last?.depth === depth) waiting.pop(); } else { if (last?.depth === depth) return last.what; waiting.push({ what, depth }); }
  }
  return waiting[0]?.what ?? null;
}

/** The same question of text that is not known to be SQL: a WHERE anywhere after the last one will do. */
function everyRowLoose(text) {
  for (const [what, re] of ROW_CHANGES) {
    const m = [...text.matchAll(re)].pop();
    if (m && !/\bwhere\b/i.test(text.slice(m.index))) return what;
  }
  return null;
}

function judge(text) {
  for (const [what, re] of SQL_RULES) if (re.test(text)) return what;
  return null;
}

/** Statements of a query as { text, bare }: comments removed, and in `bare` the words inside quotes too. */
function statements(sql, backslash) {
  const out = [{ text: '', bare: '' }];
  const string = backslash ? String.raw`'(?:[^'\\]|\\[\s\S])*'?` : String.raw`'[^']*'?`;
  const token = new RegExp(String.raw`--[^\n]*|/\*[\s\S]*?\*/|\b[eE]'(?:[^'\\]|\\[\s\S])*'?|${string}|"[^"]*"?|\$(\w*)\$[\s\S]*?\$\1\$|;|[^-/'";$eE]+|[\s\S]`, 'g');
  for (const [piece, tag] of sql.matchAll(token)) {
    const now = out[out.length - 1];
    if (piece === ';') out.push({ text: '', bare: '' });
    else if (tag !== undefined) {
      // $$ text $$: the body of a DO block or a function is SQL that runs; anywhere else it is a value.
      if (/^\s*(?:do|create)\b/i.test(now.bare)) now.body = true;
      const mark = tag.length + 2;
      const inner = statements(piece.slice(mark, -mark), backslash);
      now.text += inner.map((x) => x.text).join(';');
      if (now.body) now.inner = [...(now.inner ?? []), ...inner.map((x) => x.bare)];
      now.bare += "''";
    } else if (piece.startsWith('--') || piece.startsWith('/*')) { now.text += ' '; now.bare += ' '; } else {
      now.text += piece;
      now.bare += /^[eE]?'/.test(piece) ? "''" : piece[0] === '"' ? '""' : piece;
    }
  }
  return out;
}

/** Without the strings a WHERE compares against: `WHERE q ILIKE '%delete from%'` looks for words. */
function searched(text) {
  const at = text.search(/\bwhere\b/i);
  return at < 0 ? text : text.slice(0, at) + text.slice(at).replace(/(?:\bi?like|<>|(?<!:)=|~\*?)\s*[eE]?'[^']*'|\bin\s*\([^()]*\)/gi, ' ');
}

export function sqlVerdict(query) {
  const sql = String(query);
  // Some databases read \' as a quote inside a string and some do not: refuse on either reading.
  for (const backslash of sql.includes("\\'") ? [false, true] : [false]) {
    for (const { text, bare, body, inner = [] } of statements(sql, backslash)) {
      const what = judge(text) ?? everyRow(bare) ?? inner.map(everyRow).find(Boolean);
      if (what) return what;
      // SQL held in a string can still be run (`EXECUTE '…'`), so with none outside, the string is judged.
      if (!ROW_CHANGES.some(([, re]) => bare.search(re) >= 0)) for (const s of (body ? text : searched(text)).split(';')) { const w = everyRowLoose(s); if (w) return w; }
    }
  }
  return null;
}

const DATABASE = /(?:^|\/)(?:psql|sqlite3|mysql|supabase(?:@.*)?)$/;
const RUNNER = /^(?:npx|npm|pnpm|yarn|bunx?|docker)$/;

/** SQL inside a command: the whole text read loosely, then each word and here-document handed to a database program read exactly. */
function inlineSql(cmd, commands) {
  if (/\b(?:psql|sqlite3|mysql|supabase\s+db\s+execute)\b/.test(cmd)) {
    // `--dbname` is a flag, so only `--` before a space, or starting a line, opens a comment here.
    for (const s of cmd.replace(/(?:^[ \t]*--|--(?=\s|$))[^\n]*/gm, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').split(';')) {
      const what = judge(s) ?? everyRowLoose(searched(s));
      if (what) return what;
    }
  }
  for (const c of commands) {
    // `supabase` is also the usual name of a folder, so as an argument it counts only after a runner.
    if (!DATABASE.test(c.name) && !c.args.some((w) => DATABASE.test(w) && (w !== 'supabase' || RUNNER.test(c.name)))) continue;
    for (const s of [...c.args, ...c.heredocs, ...c.redirects.filter((r) => r.op === '<<<').map((r) => r.target?.text ?? '')]) {
      const what = sqlVerdict(s.replace(/^--?[\w-]+=/, ''));
      if (what) return what;
    }
  }
  return null;
}

export { stripMessages };

/** Whether `rm` with these arguments deletes a folder that is not build output. */
function deletesWork(args) {
  if (!args.some((f) => /^-[a-zA-Z]*[rR]/.test(f) || (f.length > 2 && '--recursive'.startsWith(f)))) return false;
  const targets = args.filter((a) => !a.startsWith('-'));
  return !targets.length || targets.some((t) => !BUILD_OUTPUT.test(t) && !INSIDE_BUILD_OUTPUT.test(t));
}

function recursiveDelete(cmd) {
  // Redirects are not targets: `rm -rf dist 2>/dev/null`.
  for (const seg of cmd.replace(/(?:\d+|&)?>{1,2}(?:&\d+|&?[ \t]*[^\s;&|()<>"'`]+)/g, ' ').split(/[;&|\n]/)) {
    // Split on quotes, brackets and backticks too, so `"$(rm -rf src)"` still shows rm as a word.
    const words = seg.trim().split(/[\s"'`()]+/).filter(Boolean);
    const at = words.findIndex((w) => w === 'rm' || w.endsWith('/rm'));
    if (at < 0) continue;
    const args = words.slice(at + 1);
    // `git rm --cached` leaves the files on disk.
    if (words.slice(0, at).includes('git') && args.includes('--cached') && !args.includes('rm')) continue;
    if (deletesWork(args)) return true;
  }
  return false;
}

export function shellVerdict(command) {
  const text = stripMessages(command);
  const cmd = joinLines(text);
  // Split from the text as written: the parser joins lines itself, and knows that a backslash ending
  // a comment or a line of a quoted here-document joins nothing.
  const commands = commandsIn(text);
  // The text is judged as written, then again as the words the shell would split it into, one command
  // at a time: `git push "+main"`, `\rm -rf src`.
  const split = commands.map((c) => [c.name, ...c.args.map((a) => a.replace(/[\s;&|]+/g, '_') || "''")].join(' '));
  for (const text of [cmd, ...split]) for (const [what, re] of SHELL_RULES) if (re.test(text)) return what;
  if (split.some((s) => CHECKOUT_FROM.test(s))) return 'discarding uncommitted changes';
  if (recursiveDelete(cmd) || commands.some((c) => c.name === 'rm' && deletesWork(c.args))) return 'a recursive delete outside build output';
  return inlineSql(cmd, commands);
}

export function verdict(input, transcriptText, cfg) {
  const tool = String(input?.tool_name ?? '');
  let what = null;
  let shown = '';
  if (tool === 'Bash') {
    shown = String(input?.tool_input?.command ?? '');
    what = shellVerdict(shown);
  } else if (/(?:execute_sql|apply_migration)$/.test(tool)) {
    // Both names a tool may carry its SQL under are read. One that is not text cannot be read, so it is refused.
    const given = [input?.tool_input?.query, input?.tool_input?.sql].filter((q) => q !== undefined && q !== null);
    const queries = given.filter((q) => typeof q === 'string');
    shown = queries.join('\n');
    what = queries.map(sqlVerdict).find(Boolean) ?? (given.length > queries.length ? 'SQL that is not given as text, so it cannot be read, and' : null);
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
