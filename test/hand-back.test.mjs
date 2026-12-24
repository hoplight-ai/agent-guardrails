import { suite, run, passed, reasonOf } from './helpers.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { TMP, ROOT } from './helpers.mjs';

const t = suite('hand-back');
const dir = path.join(TMP, 'state');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'notes-abc.jsonl'), `${JSON.stringify({ hook: 'said-once', text: 'first note' })}\n${JSON.stringify({ hook: 'plain-language', text: 'second note' })}\n`);

const r = run('hand-back', { session_id: 'abc', prompt: 'next' });
t.ok('hands back every held note', /first note/.test(reasonOf(r)) && /second note/.test(reasonOf(r)));
t.ok('names the check each came from', /\[said-once\]/.test(reasonOf(r)) && /\[plain-language\]/.test(reasonOf(r)));
t.ok('is a UserPromptSubmit answer', r.out?.hookSpecificOutput?.hookEventName === 'UserPromptSubmit');
t.ok('clears them once handed back', passed(run('hand-back', { session_id: 'abc', prompt: 'again' })));
t.ok('another session gets nothing', passed(run('hand-back', { session_id: 'other', prompt: 'x' })));
t.ok('a session id cannot climb out of the state folder', passed(run('hand-back', { session_id: '../../etc/passwd', prompt: 'x' })));

// A note waits for the person: a prompt the harness wrote leaves it held.
const hold = (folder, session) => {
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, `notes-${session}.jsonl`), `${JSON.stringify({ hook: 'said-once', text: 'held note' })}\n`);
};
for (const prompt of ['<task-notification>\n<task-id>1</task-id>\n</task-notification>', 'Another Claude session sent a message: hi']) {
  hold(dir, 'wait');
  t.ok(`a prompt nobody typed gets no note: ${prompt.slice(0, 20)}`, passed(run('hand-back', { session_id: 'wait', prompt })));
  t.ok(`the note is still there for the person after: ${prompt.slice(0, 20)}`, /held note/.test(reasonOf(run('hand-back', { session_id: 'wait', prompt: 'next' }))));
}
for (const prompt of ['/review 12', '', undefined, 'look at this: <task-notification>a</task-notification>']) {
  hold(dir, 'typed');
  t.ok(`a typed prompt gets the note: ${JSON.stringify(prompt)}`, /held note/.test(reasonOf(run('hand-back', { session_id: 'typed', prompt }))));
}

// The default folder sits in the shared temp folder, so notes are read only from a folder that is this user's alone.
const uid = process.getuid?.();
if (uid !== undefined) {
  const fromTemp = (name, prepare, folder = `agent-guardrails-${uid}`) => {
    const tmp = path.join(TMP, name);
    const state = path.join(tmp, folder);
    hold(state, 'tmp');
    fs.chmodSync(state, 0o700);
    prepare?.(state, tmp);
    return run('hand-back', { session_id: 'tmp', prompt: 'next' }, { TMPDIR: tmp, GUARDRAILS_STATE: '' });
  };
  t.ok('notes in this user\'s own temp folder are handed back', /held note/.test(reasonOf(fromTemp('mine'))));
  t.ok('notes in a folder with no user in its name are not read', passed(fromTemp('shared', null, 'agent-guardrails')));
  t.ok('notes in a folder others can write to are not read', passed(fromTemp('open', (s) => fs.chmodSync(s, 0o770))));
  t.ok('notes behind a link are not read', passed(fromTemp('link', (s, tmp) => { fs.renameSync(s, path.join(tmp, 'real')); fs.symlinkSync(path.join(tmp, 'real'), s); })));
  if (uid === 0) t.ok('notes in a folder another user made are not read', passed(fromTemp('foreign', (s) => fs.chownSync(s, 65534, 65534))));
}
// Node 24 can freeze for good inside process.exit(), and a frozen guard stalls the session, so every
// guard ends by running out of work instead.
{
  const spy = path.join(TMP, 'spy.mjs');
  fs.writeFileSync(spy, "const { exit } = process; process.exit = (c) => { process.stderr.write('FORCED EXIT'); exit(c); };\n");
  const NODE_OPTIONS = `--import=${pathToFileURL(spy).href}`;
  for (const f of fs.readdirSync(path.join(ROOT, 'hooks')).filter((n) => n.endsWith('.mjs'))) {
    const r = run(f.replace(/\.mjs$/, ''), {}, { NODE_OPTIONS });
    t.ok(`${f} ends without forcing an exit`, r.status === 0 && r.stderr === '');
  }
}

t.done();
