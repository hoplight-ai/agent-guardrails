// Temporary: catches the Node 24 macOS freeze and prints where it is stuck.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const [hooks, ...flags] = process.argv.slice(2);
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'd-'));
fs.mkdirSync(path.join(T, 'subagents'));
const tp = path.join(T, 'subagents', 'a.jsonl');
fs.writeFileSync(tp, `${JSON.stringify({ type: 'user', isSidechain: true, message: { role: 'user', content: 'READ-ONLY: look only' } })}\n`);
const cmds = [`echo "${'\\"'.repeat(50000)}`, `awk '${'print "\\"'.repeat(11000)}' a`, `awk '${'(/[a'.repeat(25000)}' a`, `sed 's/${'['.repeat(100000)}/b/' a`, 'cat a.txt'];
const hung = cmds.map(() => 0); const runs = cmds.map(() => 0);
let i = 0; let shown = 0;
const end = Date.now() + 240000;
async function worker() {
  while (Date.now() < end) {
    const k = i++ % cmds.length;
    await new Promise((done) => {
      const p = spawn(process.execPath, [...flags, path.join(hooks, 'readonly-agent.mjs')], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, GUARDRAILS_LOG: '/dev/null' } });
      let out = '';
      p.stdout.on('data', (d) => { out += d; });
      const t = setTimeout(() => {
        hung[k] += 1;
        if (shown++ < 2) { const s = spawnSync('sample', [String(p.pid), '1'], { encoding: 'utf8' }).stdout; console.log(`HUNG input ${k}, answered: ${out.length > 0}\n${s.split('\n').slice(0, 150).join('\n')}`); }
        p.kill('SIGKILL');
      }, 15000);
      p.on('close', () => { clearTimeout(t); runs[k] += 1; done(); });
      p.stdin.on('error', () => {});
      p.stdin.end(JSON.stringify({ tool_name: 'Bash', tool_input: { command: cmds[k] }, agent_id: 'a', session_id: 's', transcript_path: tp }));
    });
  }
}
await Promise.all([1, 2, 3].map(worker));
console.log(`RESULT ${flags.join(' ') || 'no flags'}: runs ${runs.join(' ')} hung ${hung.join(' ')}`);
