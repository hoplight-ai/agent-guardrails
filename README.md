# agent-guardrails

Nineteen Claude Code hooks that turn the rules you would write for AI coding agents into checks
that refuse the call, each with its own tests.

I wrote these after watching agents read a rule, agree with it, and break it anyway. Each guard
replaces one of those rules with a check that refuses the call.

Sibling project: [Pandora's Router](https://github.com/hoplight-ai/pandoras-router), which proves
parallel agents' declared file scopes disjoint before they start and verifies their claims after
they finish. This repository holds the guards that run during the work.

## The proof, counted

**What this repository ships** (counted by `npm test` and `npm run test:red`):

- 19 hooks across five points in a session: 12 before a tool call, 1 after, 4 when a turn ends, 1
  at session start, 1 when the person sends a message.
- 19 test files, 2,293 assertions, all passing on Node 22 and 24 on Linux and macOS.
- A red proof: when every guard's answer is removed, all 19 suites fail (1,295 assertions go red).
  A test that still passes with its guard switched off proves nothing, so CI runs this too.
- A proof for the two scripts that do that counting: a test file that reports no count is a
  failure, and a suite that says nothing with its guard muted fails the red proof (8 assertions,
  run by `npm test`).
- No dependencies. Node built-ins only.

**Where it came from.** These are generalised from the guard set of my private workspace, which runs
a dozen standing agent roles. In that workspace (counted on 2026-12-09): 59 guard
files, 72 hook registrations across 7 session events, 42 test files and 1,535 assertions, all
passing.

**Why it exists: the rebuild.** For months the workspace ran on written rules: instruction files,
saved notes, standing instructions. Agents read them, agreed with them, and kept not doing them.

- An earlier count of the saved notes found 187, of which 124 ordered future agents to do or not do
  something, and **none** named anything that made the order true.
- A review of 286 exchanges on December 5 found about 145 where I gave a clear direction and the
  agent did not carry it out or cut a corner.
- A separate count, of replies before July 20, found 407 opening "You're right" against about 5
  real pushbacks.
- Two checks had been built and left switched off for 73 days while I raised the exact
  failures they catch 35 times.

So between December 1 and December 8, 2026 the workspace was torn down and rebuilt around one
principle: **a rule that is not a mechanism is not a rule.** In those eight days 37 commits changed
the guards or their wiring; 18 new checks were added (one reverted the same day); the two forgotten
checks were switched on; a start-of-session check now names any guard that is built but not wired;
the app's own note-writing was switched off so a correction can no longer be answered with a note;
and the list of rules every session loads went from 111 note titles to 14. Every guard in this
repository has a counterpart that came out of that rebuild or the months of failures before it.

## Install

You need Node 22 or newer on the path your agent runs with.

1. Put this repository inside your project, for example as a git submodule:

   ```
   git submodule add https://github.com/hoplight-ai/agent-guardrails agent-guardrails
   ```

   Anyone who clones your project afterwards, or opens it in a new git worktree, gets that folder
   **empty** until they run `git submodule update --init` (or clone with `--recurse-submodules`).
   With the folder empty no guard runs: the harness reports a failed hook and lets the call through.

2. Copy the `hooks` block from [`examples/settings.json`](examples/settings.json) into your
   project's `.claude/settings.json` (`mkdir -p .claude` first if there is no such folder). If that
   file already has a `hooks` block, add these entries inside it: a second `hooks` block replaces the
   first, and a file that is not valid JSON switches every hook off. It wires all 19 guards. Each entry is one line; delete the
   ones you do not want, and list those under `retired` in the config so the start-of-session check
   knows they are off on purpose.

3. Copy [`examples/guardrails.json`](examples/guardrails.json) to `.claude/guardrails.json` and
   choose your phrases. The irreversible-action guard, the rulebook lock and the helper-model guard
   have **no default phrase**: until you set one (`unlockPhrase`, `rulebookPhrase`, `modelPhrase`),
   nothing can unlock them, and they refuse with the reason. Make this copy yourself: once step 2 is
   in place the rulebook lock stops an agent from writing that file.

4. Run `npm test` inside `agent-guardrails` to see it green on your machine.

Each guard reads the JSON the harness passes on stdin and answers in the harness's own format.
Every refusal, ask and held note is logged one line at a time to `.claude/guardrails-log.jsonl` (when
the `.claude` folder exists), so misfires can be counted and tuned. The log holds
recipients and the opening words of messages, so add `.claude/guardrails-log.jsonl` to your
`.gitignore`.

## The guards

**Before a tool call** (they refuse, or hold the call for the person's approval):

| Guard | What it stops |
|---|---|
| `irreversible` | Force pushes, hard resets, history rewrites, discarding uncommitted changes, branch and repository deletes, recursive deletes outside build output, and destructive SQL, until the person types the unlock phrase on a line of its own. |
| `rulebook-lock` | An agent editing the settings, the guards themselves or the instruction files, without the person's typed phrase. A guard an agent can edit is a guard it can switch off. |
| `outside-folder` | Reaching into the person's own folders (Downloads, Desktop, Documents and so on) outside the project. A file the person attached stays reachable; its folder does not. |
| `spend` | Running code that calls a service billed per call. It follows the command into npm scripts, shell scripts and imports to find the paid call, and waits for the person to type `$`. |
| `outward-send` | Email, replies, posts, invites and shares going out on the agent's own judgement. Holds each one in the harness's approval prompt, showing recipient, subject and opening. |
| `readonly-agent` | A helper started as read-only changing anything: no file writes, only reading shell commands, only connector tools whose name says they read, no starting another agent. |
| `agent-model` | Helpers started on a costly model without the person's phrase, and helpers that name no model and would inherit an expensive one. |
| `builder-scope` | A helper that may write starting without a declared file scope, and a helper writing outside the scope it declared. |
| `quote-is-real` | A quotation attributed to the person, written into a file or a helper's prompt, that matches nothing they actually typed. Paraphrase in quotation marks is manufactured authority. |
| `rule-needs-check` | A rule written into an instruction file, rule file, agent definition or memory note that does not name the check that enforces it. Records pass; orders need an `enforced_by:` line naming a file that exists. |
| `review-rounds` | Sending one piece of work to a reviewer more than the cap (default three) of each kind. At the cap the agent reports the open findings and stops. |
| `wake-background` | The main session starting a wait loop in the background. Each one wakes the session when it ends, and each wake re-reads the whole conversation. |

**After a tool call:**

| Guard | What it does |
|---|---|
| `shape-output` | Long command output keeps its head, tail and up to 40 error lines in the conversation; the whole output is saved to a file. The harness does not show this hook a command that exits with an error, so that output is not shortened. A long log read once is otherwise paid for on every later step. |

**When a turn ends:**

| Guard | What it catches |
|---|---|
| `reply-proof` | "It's fixed" or "it's live" after a change with nothing run since that could show it; "You're right" with nothing looked up. Sends the turn back once. |
| `repair-ask` | Asking the person to approve fixing something broken, or work they already approved. Sends the turn back to do it. Money, keys, rules, public wording, people and irreversible acts stay the person's call. |
| `said-once` | A closing message that repeats what the turn already said, or re-asks a question from an earlier turn. |
| `plain-language` | File names, engineering words and em dashes in a reply to a person who does not read code. |

`said-once` and `plain-language` never send a turn back: the person already read the reply, and a
send-back makes them read it twice. They hold a note that `hand-back` gives the agent when the
person sends their next message.

**Session start and each message:**

| Guard | What it does |
|---|---|
| `check-switched-on` | Names any guard that is built but wired in no settings file and not retired with a date and a reason. |
| `hand-back` | Gives the agent the notes the end-of-turn checks held for it, once. |

## What this does not do

- **It is pattern matching, not a sandbox.** The shell guards read the command an agent types. A
  dangerous command hidden inside a script file, SQL sent through a file, or a URL assembled from
  pieces at run time can pass. Use real permissions, scoped credentials and spending limits on the
  keys as the floor; these guards sit above that floor.
- **Only the tools in the settings block are watched.** A shell command sent through another tool, for
  example one that runs a command in the background and reports its lines, is not read.
- **A prompt sent by a program looks typed.** A message another process types into a session, or a
  phrase alone on a line of plain text the person pastes, cannot be told from the person's own words.
  The rulebook lock refuses an agent's own write to the session's record, where those words are
  read from, but only a write it can see: a script that edits that file passes.
- **It cannot read the model's intent or un-send a message.** End-of-turn checks see a reply after
  the person has. That is why the two about wording hold a note for next time instead of sending
  the turn back.
- **The phrases are a confirmation protocol, not secrets.** Their job is to make a person, not an
  agent, say yes. Anyone who can type in the session can type them. Once typed, a phrase holds
  for the rest of that session, not for one command.
- **No model calls.** Every verdict is a fixed rule over text, so it is cheap and repeatable, and it
  will miss things a careful reader would catch. Each guard's header lists what it cannot see.
- **It does not coordinate parallel agents.** Proving two helpers' scopes disjoint before they
  start, and checking their claims after, is [Pandora's Router](https://github.com/hoplight-ai/pandoras-router).
- **Windows is not tested.** CI runs on Linux and macOS.

## Security

See [SECURITY.md](SECURITY.md). Please report vulnerabilities privately through the Security tab.

## License

MIT. See [LICENSE](LICENSE).
