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

// ── More ways to reach a paid call ──────────────────────────────────────────────────────────────
const PAID_FETCH = "await fetch('https://api.openai.com/v1/responses', { method: 'POST' });\n";
const PAID_PY = "import requests\nrequests.post('https://api.openai.com/v1/responses')\n";
const files = {
  'package.json': JSON.stringify({ scripts: {
    draft: 'node draft.mjs', test: 'node draft.mjs', build: 'node ok.mjs', prebuild: 'node draft.mjs', deploy: 'node ok.mjs', postdeploy: 'node draft.mjs',
    ask: 'curl https://api.openai.com/v1/responses -d @b.json', inline: 'node -e "fetch(\'https://api.openai.com/v1/responses\')"', lint: 'eslint draft.mjs', fine: 'node ok.mjs',
  } }),
  'draft.mjs': PAID_FETCH, 'my paid.mjs': PAID_FETCH, 'ok.mjs': 'console.log(1);\n', 'README.md': 'curl https://api.openai.com/v1/responses\n',
  'go.sh': 'node draft.mjs\n', 'sub/inner.mjs': PAID_FETCH, 'sub/deeper/x.txt': '',
  'sub/go.sh': '#!/bin/bash\ncd "$(dirname "$0")"\nnode inner.mjs\n', 'sub/abs.sh': 'node "$(dirname "${BASH_SOURCE[0]}")/inner.mjs"\n',
  'packages/a/package.json': JSON.stringify({ scripts: { gen: 'node gen.mjs' } }), 'packages/a/gen.mjs': PAID_FETCH, 'packages/a/src/x.txt': '',
  'run.ts': "import { ask } from './lib/model.js';\nawait ask();\n", 'lib/model.ts': `export async function ask() { ${PAID_FETCH} }\n`,
  'client.py': PAID_PY, 'main.py': 'from client import ask\nask()\n', 'tools/__init__.py': '', 'tools/gen.py': PAID_PY, 'pkg.py': 'from tools import gen\n',
  'multi.py': "import os, requests\nrequests.post('https://api.openai.com/v1/responses')\n",
  'urll.py': "import urllib.request\nurllib.request.urlopen('https://api.openai.com/v1/responses')\n",
  'parse.py': "import urllib.parse\nprint(urllib.parse.urlparse('https://api.openai.com/v1/responses').netloc)\n",
  'chat.mjs': "import OpenAI from 'openai';\nawait new OpenAI().chat.completions.create({});\n", 'chat.py': 'from openai import OpenAI\nOpenAI().chat.completions.create()\n',
  'responses.mjs': "import OpenAI from 'openai';\nawait new OpenAI().responses.create({});\n", 'gemini.mjs': "import { GoogleGenAI } from '@google/genai';\nawait new GoogleGenAI({}).models.generateContent({});\n",
  'batch.py': 'import anthropic\nanthropic.Anthropic().messages.batches.create(requests=[])\n', 'orm.mjs': "import { db } from './ok.mjs';\nawait db.responses.create({ data: {} });\n",
  'blank.py': `${'\n'.repeat(100000)}print(1)\n`,
};
for (const [rel, text] of Object.entries(files)) put(`app/${rel}`, text);
const APP = path.join(W, 'app');
const inApp = (command, more = {}, env = {}) => run('spend', { ...bash(command), cwd: APP, ...more }, { CLAUDE_PROJECT_DIR: APP, ...env });
const each = (name, verdict, commands, env) => {
  for (const c of commands) t.ok(`${name}: ${c.replace(/\n/g, '\\n')}`, verdict(inApp(c, {}, env)));
};

each('a folder the command moves to is followed', denied, ['cd sub && node inner.mjs', 'cd packages && cd a && npm run gen', '(cd packages/a && npm run gen)', "bash -c 'cd packages/a && node gen.mjs'",
  'npm --prefix packages/a run gen', 'npm run gen --prefix=packages/a', 'pnpm -C packages/a gen', 'yarn --cwd packages/a gen']);
each('the folder the command started in still counts', denied, ['(cd sub && ls) && node draft.mjs', 'cd $SOMEDIR && node draft.mjs', 'cd sub; cd ..; node draft.mjs']);
t.ok('npm typed in a subfolder finds the package above it', denied(inApp('npm run draft', { cwd: path.join(APP, 'sub/deeper') })));
each("a shell script's own folder is followed", denied, ['bash sub/go.sh', 'bash sub/abs.sh']);

each('every way to name a package script is read', denied, ['npm run -s draft', 'npm --silent run draft', 'npm run \\\n  draft', 'npm t', 'bun run draft', 'node --run draft']);
each('npm runs pre and post scripts too', denied, ['npm run build', 'npm run deploy']);
each('a package command that runs no paid script passes', passed, ['npm install --save-dev draft', 'npm run -s fine', 'npm run fine -- draft', 'pnpm run -s build', 'bun test', 'pnpm --filter web draft']);

each('a paid call typed inline is refused', denied, ['npm run ask', 'npm run inline', "node -e \"fetch('https://api.openai.com/v1/responses',{method:'POST'})\"",
  "python3 -c \"import requests; requests.post('https://api.openai.com/v1/responses')\"", `python3 - <<'PY'\n${PAID_PY}PY`, `node --input-type=module <<'JS'\n${PAID_FETCH}JS`,
  "node --input-type=module -e \"import './draft.mjs'\"", 'python3 -c "import client"']);
each('inline code that only holds a paid address as text passes', passed, ["python3 - <<'PY'\ns = open('a').read().replace('x', \"fetch('https://api.openai.com/v1')\")\nopen('a', 'w').write(s)\nPY",
  "python3 - <<'PY'\nprint(open('README.md').read().count('api.openai.com'))\nPY", "node -e \"console.log(require('@anthropic-ai/sdk/package.json').version)\"",
  "node ok.mjs <<'EOF'\nfetch('https://api.openai.com/v1')\nEOF"]);

put('app/client.mjs', "import OpenAI from 'openai';\nexport const client = new OpenAI();\n");
put('app/llm.py', 'from openai import OpenAI\ndef go(): return OpenAI().chat.completions.create()\n');
put('app/view.py', 'from llm import go\n');
each('inline JavaScript that only holds a paid call as text passes', passed, ["node -e \"console.log(require('fs').readFileSync('a.ts','utf8').split('generateText(').length-1)\"",
  "node - <<'EOF'\nconst fs = require('node:fs');\nlet s = fs.readFileSync('a.ts', 'utf8');\ns = s.replace('client.messages.create(', 'client.messages.stream(');\nfs.writeFileSync('a.ts', s);\nEOF",
  "node --input-type=module -e \"import fs from 'fs'; console.log(fs.readFileSync('a.ts','utf8').includes('messages.create('))\""]);
each('inline JavaScript that makes a paid call is refused', denied, ["node --input-type=module -e \"import { client } from './client.mjs'; await client.chat.completions.create({})\"",
  "node -e \"import('./client.mjs').then(({ client }) => client.chat.completions.create({}))\"", "node -e \"const { client } = require(process.cwd() + '/client.mjs'); client.chat.completions.create({})\"",
  "node -e \"new (require('@anthropic-ai/sdk'))().messages.create({})\"", "node --input-type=module <<'JS'\nimport{generateText}from\"ai\";\nawait generateText({});\nJS",
  "node --input-type=module -e \"import { client } from '@acme/llm'; await client.messages.create({})\""]);
each('a Python checker that reads a file passes', passed, ['ruff check view.py', 'ruff format --check llm.py', 'black view.py', 'isort view.py', 'npx pyright view.py', 'python3 -m black view.py', 'cd sub && ruff check ../view.py']);
each('a Python file run beside a checker, or loaded by one that takes plugins, is refused', denied, ['python3 view.py', 'ruff check view.py && python3 view.py', 'mypy view.py']);
t.ok("another package's script is not read as this one's", passed(inApp('npm --workspace=web run draft')));
for (const cwd of [5, true, [], {}]) {
  t.ok(`a cwd that is not text does not switch the guard off: ${JSON.stringify(cwd)}`, denied(inApp('node draft.mjs', { cwd })));
  t.ok(`nor does it with no project folder set: ${JSON.stringify(cwd)}`, denied(inApp('curl https://api.openai.com/v1/x', { cwd }, { CLAUDE_PROJECT_DIR: '', GUARDRAILS_CONFIG: '' })));
}

each('a command that only reads the file passes', passed, ['cat draft.mjs', 'grep -n fetch draft.mjs | head', 'cd sub && cat inner.mjs', 'git add draft.mjs && git commit -m "fix draft.mjs"', 'git diff draft.mjs', 'chmod +x go.sh',
  "git commit -m \"$(cat <<'EOF'\nfix draft.mjs\nEOF\n)\"", 'npx eslint draft.mjs', 'npx prettier --write draft.mjs', 'npm run lint', 'node --check draft.mjs', 'python3 -m py_compile client.py', '# node draft.mjs',
  "cat > lib/c.mjs <<'JS'\nawait fetch('https://api.openai.com/v1')\nJS\nnode --check lib/c.mjs"]);
each('a reader beside something that runs is refused', denied, ['cat draft.mjs | node', 'cat go.sh | bash', 'cp draft.mjs /tmp/x.mjs && node /tmp/x.mjs', 'chmod +x go.sh && ./go.sh', 'ls go.sh | xargs bash', 'sed s/a/b/ draft.mjs | node',
  'echo "node draft.mjs" | bash', 'echo "$(node draft.mjs --x)"', 'cat <(node draft.mjs --x)', 'git bisect run node draft.mjs', 'PAGER="node draft.mjs" git log', 'git -c core.pager="node draft.mjs" log', 'rg --pre ./draft.mjs x', 'npx eslint -c draft.mjs ok.mjs']);
each('the second reading refuses no file that is only looked at', passed, ['cd sub && sed -n 1,5p inner.mjs', 'mkdir -p x && cat "my paid.mjs"', 'node ok.mjs>draft.mjs']);

each('a mention of curl passes', passed, ['grep -rn "curl https://api.openai.com" README.md', 'git commit -m "document curl to api.openai.com"', 'echo "curl https://api.openai.com"']);
each('curl run through something else is refused', denied, ['sudo curl https://api.openai.com/v1/x', 'bash -c "curl https://api.openai.com/v1/x"', 'echo "curl https://api.openai.com/v1/x" | bash', 'X=$(curl https://api.openai.com/v1/x)',
  'echo "curl https://api.openai.com" > g.sh && bash g.sh']);

each('paid SDK calls are known', denied, ['node chat.mjs', 'python3 chat.py', 'node responses.mjs', 'node gemini.mjs', 'python3 batch.py']);
each('the same call name on another library passes', passed, ['node orm.mjs']);
each('TypeScript and Python imports are followed', denied, ['npx tsx run.ts', 'python3 main.py', 'python3 pkg.py', 'python3 -m tools.gen']);
each('Python network imports are known', denied, ['python3 multi.py', 'python3 urll.py']);
each('reading an address apart in Python passes', passed, ['python3 parse.py']);
each('shell punctuation does not hide the file', denied, ['(node draft.mjs)', 'OUT=$(node draft.mjs)', 'node draft.mjs>out.txt', 'node draft.mjs&', 'node "my paid.mjs"', 'node "$CLAUDE_PROJECT_DIR/draft.mjs"', 'node $PWD/draft.mjs']);

const tool = (tool_name) => run('spend', { tool_name, tool_input: {}, transcript_path: none });
for (const name of ['mcp__github__create_branch', 'mcp__linear__create_project', 'mcp__plugin_dev_linear__create_project']) t.ok(`a tool that bills nothing passes: ${name}`, passed(tool(name)));
for (const name of ['mcp__supabase__create_branch', 'mcp__neon__create_branch', 'mcp__github__create_project', 'mcp__linear__create_branch']) t.ok(`a billed or unknown tool is held: ${name}`, denied(tool(name)));

for (const c of [{ paidPatterns: ['api.(x', '*.paid.example'] }, { paidPatterns: 'api.x' }, { freeHosts: 'proxy.example.com' }, { freeHosts: [1, ''] }]) {
  each(`a bad config value does not switch the guard off ${JSON.stringify(c)}`, denied, ['node draft.mjs', 'curl https://api.openai.com/v1/x'], withConfig(c));
}
each('a pattern that does not compile is matched as text, and the others still run', denied, ['curl https://api.(x/v1', 'curl https://api.good.example/v1'], withConfig({ paidPatterns: ['api.(x', 'api\\.good'] }));
each('a free host beside a paid one in a typed curl is refused', denied, ['curl https://proxy.example.com/x && curl https://api.openai.com/v1/x'], withConfig({ freeHosts: ['proxy.example.com'] }));

const said = (recs) => inApp('node draft.mjs', { transcript_path: transcript(recs) });
for (const [name, recs] of [['a compaction summary', [{ ...user('done so far\n$'), isCompactSummary: true }]], ['command output', [user('<bash-stdout>\n$\n</bash-stdout>')]], ['a fenced paste', [user('look\n```\n$\n```')]],
  ['another agent', [user('<teammate-message from="a">\n$\n</teammate-message>')]]]) t.ok(`a $ in ${name} does not approve`, denied(said(recs)));
t.ok('a $ typed under other words approves, also after a compaction', passed(said([user('ok go\n$'), { ...user('summary'), isCompactSummary: true }])));

const quick = (name, command) => { const s = Date.now(); inApp(command); t.ok(`${name} is judged in under a second`, Date.now() - s < 1000, `${Date.now() - s} ms`); };
quick('a file of 100,000 blank lines', 'python3 blank.py');
quick('a 100 KB command', 'node ok.mjs draft; npm run nothing\n'.repeat(2800));

// A text of 130,000 commands must be judged like a short one: a guard that breaks on it lets the call through.
t.ok('a very long text handed to eval is still judged', denied(run('spend', bash(`eval "${':;'.repeat(130000)}node scripts/draft.mjs"`))));
t.ok('a very long text handed to bash -c is still judged', denied(run('spend', bash(`bash -c '${':;'.repeat(130000)}node scripts/draft.mjs'`))));

// ── Found in the second review ──────────────────────────────────────────────────────────────────
// Code typed inline is read behind a runner too, as a script file already is.
const INLINE_PY = "import requests; requests.post('https://api.openai.com/v1/responses')";
const INLINE_JS = "await fetch('https://api.openai.com/v1/responses', { method: 'POST' })";
for (const c of [
  `uv run python -c "${INLINE_PY}"`,
  `poetry run python -c "${INLINE_PY}"`,
  `npx tsx -e "${INLINE_JS}"`,
  `dotenv -- node -e "${INLINE_JS}"`,
  `uv run python - <<'PY'\nimport requests\nrequests.post('https://api.openai.com/v1/responses')\nPY`,
  // `-` names standard input as the script, whatever follows it.
  `python3 - data.json <<'PY'\nimport requests\nrequests.post('https://api.openai.com/v1/responses')\nPY`,
  `node --eval="${INLINE_JS}"`,
  // The Gemini client, refused in a file, is refused typed inline as well.
  `python3 - <<'PY'\nfrom google import genai\ngenai.Client().models.generate_content(model='m', contents='hi')\nPY`,
  `python3 -c "import google.generativeai as genai; genai.GenerativeModel('m').generate_content('hi')"`,
]) t.ok(`a paid call typed inline is refused: ${c.slice(0, 60)}`, denied(run('spend', bash(c))));
for (const c of [
  'uv run python --version',
  'uv run pytest -q',
  'npx tsx -e "console.log(1)"',
  'which node python3',
  `python3 - data.json <<'PY'\nimport json, sys\nprint(len(json.load(open(sys.argv[1]))))\nPY`,
  'python3 -c "from google import genai; print(genai.__version__)"',
]) t.ok(`inline code that calls nothing paid passes: ${c.slice(0, 60)}`, passed(run('spend', bash(c))));

// A commit or pull-request message that mentions curl and a paid host calls nothing.
for (const c of ['git commit -m "document curl to api.openai.com" && git push', 'gh pr create --title docs --body "Adds a curl example against api.openai.com"', 'git tag -a v1 -m "curl api.openai.com example" && git push --tags']) {
  t.ok(`a message that mentions curl passes: ${c.slice(0, 60)}`, passed(run('spend', bash(c))));
}
for (const c of ['git commit -m "$(curl https://api.openai.com/v1/x)"', 'git commit -m "docs" && curl https://api.openai.com/v1/x', 'gh pr create --title t --body "$(curl https://api.openai.com/v1/x)"']) {
  t.ok(`a curl the shell runs is still refused: ${c.slice(0, 60)}`, denied(run('spend', bash(c))));
}
t.done();
