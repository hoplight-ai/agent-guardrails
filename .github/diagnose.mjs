// Temporary: many large inputs through the test helper on macOS.
import { spawn } from 'node:child_process';
if (!process.env.LANE) {
  const codes = await Promise.all([1, 2, 3].map(() => new Promise((r) => { spawn(process.execPath, process.argv.slice(1), { stdio: 'inherit', env: { ...process.env, LANE: '1' } }).on('close', r); })));
  process.exitCode = codes.some((c) => c !== 0) ? 1 : 0;
} else {
  const { run } = await import('../test/helpers.mjs');
  const input = { tool_name: 'Bash', tool_input: { command: `echo "${'\\"'.repeat(50000)}; git push --force` } };
  let runs = 0; let hung = 0; let wrong = 0;
  for (const end = Date.now() + 200000; Date.now() < end; runs += 1) { try { if (run('irreversible', input).status !== 0) wrong += 1; } catch (e) { hung += 1; console.log(e.message); } }
  console.log(`RESULT runs ${runs} hung ${hung} wrong ${wrong}`);
  process.exitCode = hung || wrong ? 1 : 0;
}
