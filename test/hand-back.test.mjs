import { suite, run, passed, reasonOf } from './helpers.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { TMP } from './helpers.mjs';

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
t.done();
