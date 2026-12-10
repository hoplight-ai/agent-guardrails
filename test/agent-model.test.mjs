import fs from 'node:fs';
import path from 'node:path';
import { suite, run, transcript, user, asst, denied, passed, withConfig, TMP } from './helpers.mjs';

const t = suite('agent-model');
const P = path.join(TMP, 'proj');
const H = path.join(TMP, 'home');
const def = (root, name, model) => {
  const dir = path.join(root, '.claude', 'agents');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.md`), `---\nname: ${name}\n${model === undefined ? '' : `model: ${model}\n`}---\nbody\n`);
};
def(P, 'reader', 'sonnet');
def(P, 'builder', 'inherit');
def(P, 'architect', 'opus');
def(P, 'bare');
def(H, 'homehelper', 'haiku');

const env = { CLAUDE_PROJECT_DIR: P, GUARDRAILS_HOME: H, ...withConfig({ costlyModels: ['opus'], modelPhrase: 'MODEL OK' }) };
const none = transcript([user('look into the bug')]);
const ok = transcript([user('look into the bug'), asst('This needs the top model because ...'), user('MODEL OK')]);
const call = (tool_input, tp = none) => ({ tool_name: 'Agent', tool_input: { prompt: 'x', ...tool_input }, transcript_path: tp });

t.ok('named cheap model passes', passed(run('agent-model', call({ model: 'sonnet' }), env)));
t.ok('named costly alias refused', denied(run('agent-model', call({ model: 'opus' }), env)));
t.ok('named costly full id refused', denied(run('agent-model', call({ model: 'claude-opus-9-0' }), env)));
t.ok('costly with typed phrase passes', passed(run('agent-model', call({ model: 'opus' }, ok), env)));
t.ok('phrase inside a sentence does not unlock', denied(run('agent-model', call({ model: 'opus' }, transcript([user('can I say MODEL OK here?')])), env)));
t.ok('unnamed, definition pins cheap: passes', passed(run('agent-model', call({ subagent_type: 'reader' }), env)));
t.ok('unnamed, definition in home folder: passes', passed(run('agent-model', call({ subagent_type: 'homehelper' }), env)));
t.ok('unnamed, definition inherits: refused', denied(run('agent-model', call({ subagent_type: 'builder' }), env)));
t.ok('unnamed, definition pins nothing: refused', denied(run('agent-model', call({ subagent_type: 'bare' }), env)));
t.ok('unnamed, definition pins costly: refused', denied(run('agent-model', call({ subagent_type: 'architect' }), env)));
t.ok('unnamed, definition pins costly, phrase typed: passes', passed(run('agent-model', call({ subagent_type: 'architect' }, ok), env)));
t.ok('unnamed built-in general agent: refused', denied(run('agent-model', call({ subagent_type: 'general-purpose' }), env)));
t.ok('unnamed, no definition anywhere: refused', denied(run('agent-model', call({ subagent_type: 'ghost' }), env)));
t.ok('default config treats opus as costly', denied(run('agent-model', call({ model: 'opus' }), { CLAUDE_PROJECT_DIR: P, GUARDRAILS_HOME: H })));
t.ok('a model with costly name as a part of a word is not costly', passed(run('agent-model', call({ model: 'magnum-opusx' }), env)));
t.done();
