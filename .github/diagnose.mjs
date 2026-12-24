// Temporary: finds where a large input to a child process freezes on macOS with Node 24.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const [mode, hook] = process.argv.slice(2);
if (process.env.LANE === undefined) {
  const lanes = [1, 2, 3].map((n) => new Promise((r) => { spawn(process.execPath, process.argv.slice(1), { stdio: 'inherit', env: { ...process.env, LANE: String(n) } }).on('close', r); }));
  await Promise.all(lanes);
} else {
  const T = fs.mkdtempSync(path.join(os.tmpdir(), 'd-'));
  fs.mkdirSync(path.join(T, 'subagents'));
  const tp = path.join(T, 'subagents', 'a.jsonl');
  fs.writeFileSync(tp, `${JSON.stringify({ type: 'user', isSidechain: true, message: { role: 'user', content: 'READ-ONLY: look only' } })}\n`);
  const child = path.join(T, 'child.mjs');
  fs.writeFileSync(child, "import fs from 'node:fs'; let n; try { n = fs.readFileSync(0, 'utf8').length; } catch (e) { n = e.code; } process.stdout.write(String(n));");
  const bodies = [`echo "${'\\"'.repeat(50000)}`, `sed 's/${'['.repeat(100000)}/b/' a`, 'cat a.txt'];
  const runs = [0, 0, 0]; const hung = [0, 0, 0];
  const end = Date.now() + 200000;
  for (let i = 0; Date.now() < end; i += 1) {
    const k = i % 3;
    const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command: bodies[k] }, agent_id: 'a', session_id: 's', transcript_path: tp });
    const target = hook === 'trivial' ? child : hook;
    const opts = { encoding: 'utf8', timeout: 12000, env: { ...process.env, GUARDRAILS_LOG: '/dev/null', MARK: T } };
    let watcher = null;
    if (hung.every((n) => n === 0)) watcher = spawn('sh', ['-c', `sleep 8; for p in $(pgrep -P ${process.pid} node); do echo "HUNG $p"; ps -o pid,stat,time,command -p $p; lsof -p $p | grep -E ' (0|1|2)u? '; sample $p 1 | head -90; done; sample ${process.pid} 1 | head -60`], { stdio: 'inherit', detached: true });
    let r;
    if (mode === 'file') { const f = path.join(T, 'in.json'); fs.writeFileSync(f, input); const fd = fs.openSync(f, 'r'); r = spawnSync(process.execPath, [target], { ...opts, stdio: [fd, 'pipe', 'pipe'] }); fs.closeSync(fd); } else r = spawnSync(process.execPath, [target], { ...opts, input });
    if (watcher) { try { process.kill(-watcher.pid); } catch { /* finished */ } }
    runs[k] += 1;
    if (r.error) { hung[k] += 1; console.log(`LANE ${process.env.LANE} input ${k}: ${r.error.code}, answered so far: ${JSON.stringify(r.stdout).slice(0, 80)}`); }
  }
  console.log(`RESULT ${mode} ${hook}: runs ${runs.join(' ')} hung ${hung.join(' ')}`);
}
