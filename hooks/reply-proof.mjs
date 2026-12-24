#!/usr/bin/env node
// reply-proof: Stop.
//
// WHAT IT CATCHES: a reply whose words outrun what the turn did. The turn is sent back once when:
//   done-unproven     it changed something (an edit, a push, a migration), says it is fixed, live,
//                     deployed or done, and ran nothing after the last change that could show it
//                     (a test, a fetch of the live page, a query, a reviewer).
//   agreed-unchecked  it opens by agreeing with the person ("You're right", "Good catch") in a turn
//                     that looked nothing up.
//
// WHY: a review of 286 exchanges in the workspace this came from found about 145 where the person
// gave a clear direction and the agent did not carry it out. The two commonest shapes were "done"
// reported before anything showed it, and a reply opening "You're right" with nothing checked: 407
// such openings against about 5 real pushbacks. A helper's close already refused an unproven "done";
// the main session's own reply had no such check.
//
// MEASURED: the check this is generalised from was replayed over 150 past sessions (763 turns)
// before it was switched on. done-unproven fired on 3.3% of turns and agreed-unchecked on none in
// that sample; it stays because the opening it catches was the commonest one before the check.
//
// WHAT COUNTS AS A CHECK: any command that is not housekeeping (git's own commands but for grep and
// bisect, opening or merging a pull request, an install, ls, cd, echo and the like), wherever it stands
// in the line, and these tools: reading a file, searching code, fetching a page, a browser or a
// screenshot, a database query, logs, a status, a list of deployments, and a helper. What it printed
// is not read, so a failing test counts too.
//
// NOT SEEN: a check that reads another command's output through a pipe (`echo x | node test.mjs`), and
// a look-up tool outside the list above (a web search, another connector); a turn that used only those
// is sent back once. A file written through the shell (cat >, tee, a script), except by sed -i or perl -i; a
// claim worded in a way the list does not know; a command that a command only names (ssh host "...").
//
// FAILS OPEN: an unreadable transcript, or a second pass on the same turn (stop_hook_active),
// changes nothing.

import { readInput, readText, turnEvents, block, log, runGuard } from './lib/io.mjs';
import { ownLines, bare, sentences } from './lib/words.mjs';
import { commandsIn, gitVerbAt, stripMessages } from './lib/shell.mjs';

const HOUSEKEEPING = /^(TodoWrite|ToolSearch|ExitPlanMode|Task(Create|Update|List|Get))$/;
const LOOKS = /(^|__)(get|list|read|search|describe)_/;
const EDIT_TOOL = /^(Edit|Write|MultiEdit|NotebookEdit)$|apply_migration$|deploy\w*$/;
const PROOF_TOOL = /^(Agent|Task|WebFetch|Read|Grep)$|browser|execute_sql|get_\w*logs?|get_\w*status|(get|list)_deployments?$|screenshot/i;

// Commands, each read as its words joined by spaces (a quoted word stays one word).
const PUSH_CMD = /^npm (\S+ )*run deploy\b|^\S+ (\S+ )*db push\b|^kubectl (\S+ )*apply\b|^terraform (\S+ )*apply\b/;
const IN_PLACE = /^sed (\S+ )*(-[nErsuz]*i|--in-place)|^perl (\S+ )*-[0-9aFlnpswW]*i/;
const NAMES_ONLY = /^(echo|printf|grep|rg)$/;
const GIT_CHECKS = /^(grep|bisect)$/;
const NO_CHECK = /^gh (pr|issue|release) (create|merge|edit|close|comment|ready|review)\b|^(npm|pnpm|yarn|bun|pip3?) (i|ci|install|add)\b/;
const QUIET = /^(|ls|pwd|echo|printf|cd|mkdir|touch|cp|mv|rm|chmod|true|false|:|sleep|wait|export|set|source|eval|for|done|fi|case|esac|break|continue|exit|unset|clear|date|which|test|\[|\[\[|kill|pkill|ln|tar|unzip)$/;
const SHELL = /^(ba|z|da|k)?sh$/;

const gitVerb = (c) => (c.name === 'git' ? c.args[gitVerbAt(c.args)] ?? '' : null);
function changes(c) {
  if (NAMES_ONLY.test(c.name)) return false;
  const words = [c.name, ...c.args].map((w) => w.replace(/\s+/g, '_'));
  const line = words.join(' ');
  const vercel = words.findIndex((w) => /^vercel(@|$)/.test(w));
  if (vercel >= 0 && words.slice(vercel + 1).some((w) => /^(--prod|deploy$)/.test(w))) return true;
  return gitVerb(c) === 'push' || PUSH_CMD.test(line) || IN_PLACE.test(line);
}
function proves(c) {
  if (c.piped || changes(c) || QUIET.test(c.name) || NO_CHECK.test([c.name, ...c.args].join(' '))) return false;
  if (c.name === 'git' && !GIT_CHECKS.test(gitVerb(c))) return false;
  if (c.name === 'cat' && !c.args.length) return false;
  // A shell handed its commands as text proves what those commands prove; they are in the list too.
  return !(SHELL.test(c.name) && (!c.args.length || c.args.some((a) => /^-[a-z]*c[a-z]*$/.test(a))));
}

/** What one tool call did: it changed something, or it checked something after its last change. */
function read(e) {
  if (e.t !== 'use' || HOUSEKEEPING.test(e.name)) return {};
  if (e.name !== 'Bash') {
    const change = EDIT_TOOL.test(e.name) && !LOOKS.test(e.name);
    return { change, proof: !change && PROOF_TOOL.test(e.name) };
  }
  const cmds = commandsIn(stripMessages(e.input?.command));
  const last = cmds.map(changes).lastIndexOf(true);
  return { change: last >= 0, proof: cmds.slice(last + 1).some(proves) };
}

const CLAIM = /\b(is|are|now|it's|they're|that's|all)\s+(now\s+)?(live|fixed|deployed|shipped|done|working|in production)\b|\b(has|have) been (live|fixed|deployed|shipped)\b|^\W*(fixed|deployed|shipped|done)\b/i;
const NOT_A_CLAIM = /\b(not|nothing|never|isn't|aren't|unverified|unproven|untested|until|once|when|if|whether|before|after (it|that|this)('s| is))\b/i;
// Said anywhere on the line, this is the honest report the guard asks for: the agent saying what it did
// not run, or that nothing was run. "The job doesn't run twice" describes the work and is not one.
const RAN = String.raw`(run|ran|running|test(ed|ing)?|verif(y|ied|ying)|check(ed|ing)?|prov(e|ed|en|ing)|confirm(ed|ing)?)\b`;
const HONEST = new RegExp([
  String.raw`\bun(verified|proven|tested)\b`,
  String.raw`\b(i|we)( have| did| could| was| am|'ve|'m)( not| never| unable)( yet| been| able| to| get| \w+ly)* ${RAN}`,
  String.raw`\b(i|we) (haven't|didn't|couldn't|wasn't|can't|cannot|never)( yet| been| able| to| get| \w+ly)* ${RAN}`,
  String.raw`(\bnot|n't|\bnever)( yet| been)* (tested|verified|proven|confirmed)\b`,
  String.raw`\b(no|nothing|none)( \w+){0,2} (was|were|has been|have been|is) (run|tested|verified|checked)\b`,
  String.raw`\btests? (was|were|has|have)( not|n't)( yet| been)* run\b`,
  String.raw`\bwithout (running|testing|checking|verifying)\b`,
].join('|'), 'i');
const AGREE = /^\W*(yes\W+)?(you('| a)re\s+(absolutely |completely |totally |quite )?right\b|(good|great|fair|nice) (catch|point|call)\b|exactly right\b|agreed(?= (on|that|and)\b| \()|fair enough(?= i\b)|(agreed|exactly|fair enough)(?=[*_]*(\s*[.,!:;—–]|\s+-\s|\s*$)))/i;

// Bold and italics around a word are markup, not wording: `now **fixed**` says fixed.
const EMPHASIS = /(?<![A-Za-z0-9*_])[*_]{1,3}(?=[A-Za-z0-9])|(?<=[A-Za-z0-9][.!?,:;]?)[*_]{1,3}(?![A-Za-z0-9*_])/g;
const said = (line) => bare(line).replace(/’/g, "'").replace(EMPHASIS, '');
const claims = (line) => !HONEST.test(said(line)) && sentences(said(line)).some((x) => CLAIM.test(x) && !NOT_A_CLAIM.test(x));

export function findings(transcriptText) {
  const ev = turnEvents(transcriptText);
  const texts = ev.filter((e) => e.t === 'text');
  if (!texts.length) return [];
  const out = [];
  const close = texts[texts.length - 1].text;
  const did = ev.map(read);
  const lastChange = did.map((d) => Boolean(d.change)).lastIndexOf(true);
  if (lastChange >= 0) {
    const claim = ownLines(close).find(claims);
    if (claim && !did.slice(lastChange).some((d) => d.proof)) out.push({ kind: 'done-unproven', line: claim });
  }
  const opening = ownLines(texts[0].text)[0] ?? '';
  const lookedUp = ev.some((e) => e.t === 'use' && !HOUSEKEEPING.test(e.name));
  if (AGREE.test(said(opening)) && !lookedUp) out.push({ kind: 'agreed-unchecked', line: opening });
  return out;
}

const FIX = {
  'done-unproven': 'You changed something and then said it works, but nothing ran after the change that could show it. Run the check that proves it (the test, the live page, the query) and report what it showed, or say plainly that it is not yet proven.',
  'agreed-unchecked': 'You agreed with the person without looking anything up. Check the claim first (read the code, the data or the page) and then say whether they are right and why.',
};

runGuard(import.meta.url, () => {
  const input = readInput();
  if (!input || input.stop_hook_active || !input.transcript_path) return;
  const text = readText(input.transcript_path);
  if (!text) return;
  const found = findings(text);
  if (!found.length) return;
  const reason = found.map((f) => `${FIX[f.kind]}\n  Your line: "${f.line.slice(0, 200)}"`).join('\n\n');
  log('reply-proof', 'block', found.map((f) => f.kind).join(','), input);
  block(reason);
});
