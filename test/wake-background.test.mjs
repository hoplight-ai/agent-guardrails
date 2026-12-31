import { suite, run, denied, passed, withConfig } from './helpers.mjs';

const t = suite('wake-background');
const bg = (command, extra = {}) => ({ tool_name: 'Bash', tool_input: { command, run_in_background: true }, transcript_path: '/s/t.jsonl', ...extra });
const fg = (command) => ({ tool_name: 'Bash', tool_input: { command }, transcript_path: '/s/t.jsonl' });

const WAITS = ['sleep 60 && curl -s https://example.com/health', 'while ! test -f done.txt; do sleep 5; done', 'until gh run view 1 --json status; do sleep 10; done', 'watch -n 5 ls', 'tail -f build.log', 'gh run watch 123', 'gh pr checks 4 --watch', 'npx wait-on http://localhost:3000'];
for (const c of WAITS) t.ok(`background wait refused: ${c}`, denied(run('wake-background', bg(c))));
for (const c of WAITS.slice(0, 3)) t.ok(`foreground wait passes: ${c}`, passed(run('wake-background', fg(c))));

t.ok('a background build passes', passed(run('wake-background', bg('npm run build'))));
t.ok('a background dev server passes', passed(run('wake-background', bg('npm run dev'))));
t.ok('a helper waiting in the background passes', passed(run('wake-background', bg('sleep 30', { agent_id: 'a1' }))));
t.ok('a helper by transcript path passes', passed(run('wake-background', bg('sleep 30', { transcript_path: '/s/subagents/a.jsonl' }))));
t.ok('a configured command passes', passed(run('wake-background', bg('npm run ship -- --watch'), withConfig({ backgroundAllow: ['^npm run ship\\b'] }))));
t.ok('the word sleep in a message is not a sleep', passed(run('wake-background', bg('git commit -m "sleepless"'))));

// ── Found in review ─────────────────────────────────────────────────────────────────────────────
const verdicts = (what, refused, commands) => {
  for (const c of commands) {
    const r = run('wake-background', bg(c));
    t.ok(`${what}: ${c.slice(0, 90)}`, refused ? denied(r) : passed(r));
  }
};
verdicts('a sleep of any length is refused', true, ['sleep $DELAY && ls', 'sleep ${DELAY}; ls', 'sleep $((5*60)); ls', 'sleep $(cat d); ls', 'sleep .5; ls', 'sleep "60"; ls', "sleep '60'", 'sleep "$DELAY"', 'sleep infinity', 'for i in 1 2 3; do sleep $i; done']);
verdicts('a wait handed to a shell is refused', true, ['bash -c "sleep 60; curl x"', 'bash -lc "sleep 60"', "sh -c 'until curl -sf localhost; do :; done'", "bash -c 'watch ls'", 'timeout 600 bash -c "sleep 60"', 'bash -c "x=$(date); sleep 60"', 'eval "sleep 60"', 'ssh host "sleep 60"', 'bash <<EOF\nsleep 60\nEOF']);
verdicts('a wait handed to su is refused', true, ['sudo su - deploy -c "tail -f /var/log/app.log"', "su deploy -c 'sleep 60; ls'", 'su deploy <<EOF\nsleep 60\nEOF']);
verdicts('work handed to su passes', false, ['su deploy -c "npm run build"', 'sudo su - deploy -c "tail -n 50 app.log"']);
verdicts('another spelling of the same wait is refused', true, ['/bin/sleep 60; ls', '/usr/bin/watch -n 5 ls', '\\sleep 60', 'x=`sleep 60`', 'x=$(sleep 60)', 'sleep \\\n60', 'while((i<10)); do :; done']);
verdicts('a followed log is refused wherever the flag sits', true, ['tail -n 50 -f build.log', 'tail -100 -f build.log', 'tail -fn50 a', 'tail -F build.log', 'tail --retry -f a', 'tail --lines=5 --follow x', 'tail build.log -f', 'tail "$LOG" -f', 'tail -f x | while read l; do echo $l; done']);
verdicts('tail that ends passes', false, ['tail -n 50 file-f', 'tail -100 my -file', 'tail x.log; rm -f y', 'tail -n 5 a | grep -f pats', 'tail build.log && ls -f']);
verdicts('words about a wait pass', false, ['echo "this runs while you keep working" && npm run build', 'git commit -m "replace sleep 5 with retry" && npm run build', 'git commit -am "do not watch files in CI" && npm run build', "git commit -m \"$(cat <<'EOF'\nretry\n\nwait while loading; sleep 5 removed\nEOF\n)\"", "python3 - <<'EOF'\nwhile n > 1:\n    n //= 2\nEOF", "cat > README <<'EOF'\nRun sleep 5 first\nEOF", 'npm run build # no sleep 5 needed', 'node -e "let i=0; while (i<3) i++"', "grep -rn -- '--watch' package.json", 'pytest -k "wait-for"']);
verdicts('a wait after quoted words is still refused', true, ['echo "waiting for PR #12"; sleep 300; gh pr view 12', 'git commit -m "x" && sleep 60', "cat > n.txt <<EOF\nit's\nEOF\nsleep 60", 'FOO="a b" sleep 60', 'echo "$(sleep 60)"']);
verdicts('a loop that reads its input passes', false, ['while read -r f; do npx prettier --write "$f"; done < files.txt', 'git ls-files | while read f; do wc -l "$f"; done', "while IFS= read -r l; do echo $l; done < f", "while IFS=$'\\t' read -r a b; do echo $a; done < f"]);
verdicts('a reading loop that sleeps is refused', true, ['while IFS= read -r l; do sleep 5; done < f']);
verdicts('a watch switched off, or an option that only starts with it, passes', false, ['npm test -- --watch=false', 'npm test -- --watch false', 'npm run dev -- --watch-path=src', 'jest --watchAll']);
verdicts('a project dev watcher is not watch', false, ['yarn watch --project x', 'cargo watch -x run', 'npm run watch && ls']);
verdicts('a wait behind a wrapper stays refused', true, ['sudo watch ls', 'sudo -u dev sleep 60', 'nice sleep 60', 'timeout -k 5 600 sleep 60', 'caffeinate -i sleep 60', 'if sleep 5; then ls; fi', 'case $x in a) sleep 60;; esac', 'npx -y wait-on tcp:3000', 'yarn wait-on tcp:3000', './wait-for-it.sh db:5432', '"$DIR/wait-for-it.sh" db:5432', 'vitest --watch', 'gh -R o/r run watch 5']);
verdicts('a name that only holds the word passes', false, ['npx eslint src/watch --fix', 'sleep_ms=5 npm run build', './sleep 5', 'npm run build -- --sleep 5']);
for (const backgroundAllow of [['('], '^npm', {}, 3, [null]]) t.ok(`a bad backgroundAllow does not switch the guard off: ${JSON.stringify(backgroundAllow)}`, denied(run('wake-background', bg('sleep 60'), withConfig({ backgroundAllow }))));
t.ok('a bad entry does not hide a good one', passed(run('wake-background', bg('npm run ship -- --watch'), withConfig({ backgroundAllow: ['(', '^npm run ship\\b'] }))));
for (const [what, command] of [['escaped quotes', `echo "${'\\"'.repeat(50000)}`], ['tail', 'tail '.repeat(20000)], ['while', 'while '.repeat(17000)], ['gh', 'gh '.repeat(33000)]]) {
  const began = Date.now();
  run('wake-background', bg(command));
  t.ok(`100 KB of ${what} is judged in time`, Date.now() - began < 2000);
}

// The c of a shell's options may stand anywhere in its cluster: -cx runs the text as -xc does.
for (const c of ['bash -cx "sleep 60; gh pr view 1"', 'bash -ce "sleep 60; gh pr view 1"']) t.ok(`a wait handed to a shell is refused: ${c}`, denied(run('wake-background', bg(c))));
t.done();
