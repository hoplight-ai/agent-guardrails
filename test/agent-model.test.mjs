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
const type = (subagent_type, e = env) => run('agent-model', call({ subagent_type }), e);
{
  const dir = path.join(P, '.claude', 'agents');
  fs.writeFileSync(path.join(dir, 'blankline.md'), '---\nname: blankline\nmodel:\ndescription: reads files\n---\nbody\n');
  def(P, 'commented', '# opus for now');
  def(P, 'shouting', 'Inherit');
  def(P, 'planner', 'opusplan');
  def(P, 'thrifty', 'haiku # cheap');
  def(P, 'quoted', "'Haiku'");
}
for (const n of ['blankline', 'commented']) t.ok(`a blank model line pins nothing: ${n}`, denied(type(n)));
t.ok('inherit is refused in any letter case', denied(type('shouting')));
for (const n of ['thrifty', 'quoted']) t.ok(`a cheap model with a comment or quotes passes: ${n}`, passed(type(n)));
t.ok('opusplan on the call counts as opus', denied(run('agent-model', call({ model: 'opusplan' }), env)));
t.ok('opusplan in a definition counts as opus', denied(type('planner')));
t.ok('a built-in name with no file of its own is refused', denied(type('Explore')));
def(P, 'Explore', 'haiku');
t.ok('a definition that replaces a built-in is read', passed(type('Explore')));

fs.mkdirSync(path.join(P, '.claude', 'agents', 'team'), { recursive: true });
fs.writeFileSync(path.join(P, '.claude', 'agents', 'team', 'nested.md'), '---\nname: nested\nmodel: haiku\n---\nbody\n');
t.ok('a definition one folder deep is read', passed(type('nested')));
t.ok("the person's own home folder is read when no other is set", passed(type('homehelper', { ...env, GUARDRAILS_HOME: '', HOME: H, USERPROFILE: H })));

const withList = (costlyModels) => ({ ...env, ...withConfig({ costlyModels }) });
const LISTS = [
  ['a single string', 'opus', 'opus', true],
  ['null', null, 'opus', true],
  ['an entry that is not a valid pattern', ['(beta', 'opus'], 'opus', true],
  ['an entry with spaces around it', [' opus '], 'opus', true],
  ['an entry with alternatives', ['opus|o3'], 'o3-pro', true],
  ['an entry with a wildcard', ['gpt-5.*pro'], 'gpt-5.2-pro', true],
  ['an empty list, which is the owner\'s choice', [], 'opus', false],
];
for (const [name, list, model, refuse] of LISTS) t.ok(`costlyModels as ${name}`, (refuse ? denied : passed)(run('agent-model', call({ model }), withList(list))));
t.ok('allowUnnamed as a string is one name, not any part of it', denied(type('review', { ...env, ...withConfig({ allowUnnamed: 'code-reviewer' }) })));
t.ok('a type in allowUnnamed starts with no model', passed(type('ghost', { ...env, ...withConfig({ allowUnnamed: ['ghost'] }) })));

// `inherit` named on the call is the parent's model, whatever the definition pins; a model that is blank or not text names none.
for (const model of ['inherit', 'Inherit', ' inherit ']) {
  t.ok(`inherit named on the call is refused: ${JSON.stringify(model)}`, denied(run('agent-model', call({ model }), env)));
  t.ok(`inherit named on the call is refused over a cheap definition: ${JSON.stringify(model)}`, denied(run('agent-model', call({ model, subagent_type: 'reader' }), env)));
}
t.ok('inherit named on the call passes once the phrase is typed', passed(run('agent-model', call({ model: 'inherit' }, ok), env)));
for (const model of [' ', '\t', 7, true, {}, []]) t.ok(`a model that names nothing is read as no model: ${JSON.stringify(model)}`, denied(run('agent-model', call({ model }), env)));
t.ok('a model that names nothing falls back to a cheap definition', passed(run('agent-model', call({ model: ' ', subagent_type: 'reader' }), env)));
t.done();
