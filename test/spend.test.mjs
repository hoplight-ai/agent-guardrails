import fs from 'node:fs';
import path from 'node:path';
import { suite, run, transcript, user, asst, denied, passed, withConfig, TMP } from './helpers.mjs';

const t = suite('spend');
const W = path.join(TMP, 'proj');
const put = (rel, text) => { const f = path.join(W, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };

put('package.json', JSON.stringify({ scripts: { draft: 'node scripts/draft.mjs', build: 'node scripts/build.mjs', chain: 'bash scripts/go.sh' } }));
put('scripts/draft.mjs', "import { ask } from './lib/model.mjs';\nawait ask('hi');\n");
put('scripts/lib/model.mjs', "export async function ask(q) { return fetch('https://api.anthropic.com/v1/messages', { method: 'POST', body: q }); }\n");
put('scripts/build.mjs', "console.log('build');\n");
put('scripts/go.sh', 'node scripts/draft.mjs\n');
put('scripts/sdk.mjs', "import Anthropic from '@anthropic-ai/sdk';\nconst c = new Anthropic();\nawait c.messages.create({});\n");
put('scripts/list.mjs', "// a test that asserts the host api.anthropic.com is absent\nconst NEEDLE = 'api.anthropic.com';\nconsole.log(NEEDLE.length);\n");
put('scripts/proxy.mjs', "await fetch('https://proxy.example.internal/v1', { body: 'api.openai.com' });\n");

const none = transcript([user('write me a draft')]);
const bash = (command, tp = none) => ({ tool_name: 'Bash', tool_input: { command }, transcript_path: tp, cwd: W });

t.ok('npm script reaching a paid host through an import is refused', denied(run('spend', bash('npm run draft'))));
t.ok('direct node run is refused', denied(run('spend', bash('node scripts/draft.mjs'))));
t.ok('shell script that runs it is refused', denied(run('spend', bash('npm run chain'))));
t.ok('SDK call is refused', denied(run('spend', bash('node scripts/sdk.mjs'))));
t.ok('curl to a paid host is refused', denied(run('spend', bash('curl https://api.openai.com/v1/chat/completions -d @body.json'))));
t.ok('a paid connector tool is held', denied(run('spend', { tool_name: 'mcp__host__create_project', tool_input: {}, transcript_path: none })));
t.ok('a build with no paid call passes', passed(run('spend', bash('npm run build'))));
t.ok('a name with no network passes', passed(run('spend', bash('node scripts/list.mjs'))));
t.ok('ordinary commands pass', passed(run('spend', bash('ls -la'))));
t.ok('unknown npm script passes', passed(run('spend', bash('npm run nothing'))));

const free = withConfig({ freeHosts: ['proxy.example.internal'] });
t.ok('a configured free host passes', passed(run('spend', bash('node scripts/proxy.mjs'), free)));
t.ok('without the config it is refused', denied(run('spend', bash('node scripts/proxy.mjs'))));

const ok = transcript([user('write me a draft'), asst('It costs about 4 cents.'), user('$')]);
t.ok('the typed $ approves', passed(run('spend', bash('npm run draft', ok))));
const inline = transcript([user('is it $ or more?')]);
t.ok('a $ inside a sentence does not approve', denied(run('spend', bash('npm run draft', inline))));
const phrase = withConfig({ spendPhrase: 'SPEND OK' });
const typedPhrase = transcript([user('SPEND OK')]);
t.ok('a configured phrase approves', passed(run('spend', bash('npm run draft', typedPhrase), phrase)));
t.ok('the default $ no longer approves when a phrase is configured', denied(run('spend', bash('npm run draft', ok), phrase)));
const extra = withConfig({ paidPatterns: ['api\\.paid-search\\.example'] });
put('scripts/search.mjs', "await fetch('https://api.paid-search.example/q');\n");
t.ok('a configured paid pattern is caught', denied(run('spend', bash('node scripts/search.mjs'), extra)));
t.done();
