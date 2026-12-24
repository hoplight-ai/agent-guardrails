// Shell-reading helpers shared by the guards that judge a command before it runs.

// One shell word, with quoted pieces inside it: core.x="a b", "my dir", plain.
const WORD = String.raw`(?:[^\s"']|"[^"]*"|'[^']*')+`;
const VALUED = 'git-dir|work-tree|namespace|super-prefix|exec-path|config-env|attr-source|shallow-file';

/**
 * git and its own options before the subcommand: -C <dir>, -c <key=value> (quoted or not), -p, -P,
 * long options written --opt=value, and the long options that take their value as the next word.
 */
export const GIT = String.raw`\bgit(?:\s+(?:-[Cc]\s+${WORD}|-[pP]|--(?:${VALUED})\s+${WORD}|--(?!(?:${VALUED})\s)[\w-]+(?:=${WORD})?))*\s+`;

/** A regular expression for git, its options, then `rest`. */
export const gitRe = (rest, flags = '') => new RegExp(GIT + rest, flags);

/** Where a word can end: a space, the end, or the character that closes the command around it. */
export const END = String.raw`(?=[\s;&|)"'${'`'}]|$)`;

/** A short flag alone or inside a cluster: -f, -fu, -uf. */
export const short = (letter) => String.raw`\s-(?!-)(?=[a-zA-Z]*${END})[a-zA-Z]*${letter}`;

/** A backslash at the end of a line joins it to the next, before the shell reads any word. */
export const joinLines = (cmd) => String(cmd).replace(/\\\r?\n/g, '');

// ── Reading a command the way the shell splits it ───────────────────────────────────────────────

const MAX_DEPTH = 40;
const FROM_COMMAND = /^\$(?:_|BASH_COMMAND|BASH_EXECUTION_STRING|ZSH_EXECUTION_STRING)(?!\w)/;
// One escape inside $'…': a byte in hex or octal, a code point, a control character, or a letter.
const C_ESCAPE = /\\(?:x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8})|([0-7]{1,3})|c([\s\S])|([\s\S]?))/y;
const C_LETTER = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v' };
const REDIRECT = /&>>|&>|<<<|<<-|<<|<>|<&|>>|>\||>&|<|>/y;

/**
 * Every simple command in a shell text, including those inside ( ), $( ), backticks and <( ), in the
 * order they close. Each is { words, redirects, heredocs, piped }:
 *   words      { text (quotes removed), bare (the letters outside any quote), start, end (offsets in the
 *              source), quoted, live, subs };
 *              `live` means the shell expands something inside it that a reader cannot see through;
 *   redirects  { op, fd, target (a word or null) };
 *   heredocs   { quoted, closed, start, end } of each here-document body; `closed` is false when its
 *              last line was never found, so a reader cannot say where the body ends;
 *   piped      its standard input is another command's output.
 * This reads words, not grammar: `if`, `do` and `{` are words of the command they stand before.
 */
export function parseShell(source) {
  const src = String(source ?? '');
  const out = [];
  let i = 0;
  let end = src.length;
  let depth = 0;

  // Where the ) of each ( is, worked out once, on the first $(( met.
  let closers = null;
  function closerOf(at) {
    if (!closers) {
      closers = new Map();
      const open = [];
      for (let k = 0; k < src.length; k += 1) { if (src[k] === '(') open.push(k); else if (src[k] === ')' && open.length) closers.set(open.pop(), k); }
    }
    return closers.get(at) ?? -1;
  }

  // $( ), <( ) or a backtick pair, starting `skip` characters in; its commands go to `out`.
  function substitution(w, skip, close) {
    const s = i;
    const from = out.length;
    w.live = true;
    i += skip;
    if (depth >= MAX_DEPTH) { w.text += src.slice(s, i); return; }
    depth += 1;
    // The shell cuts a backtick pair out before it reads what is inside, so a comment or an open
    // bracket inside it ends at the closing backtick.
    const outer = end;
    if (close === '`') { let k = i; while (k < end && src[k] !== '`') k += src[k] === '\\' ? 2 : 1; end = Math.min(k, end); }
    list(close, false);
    if (close === '`') { i = Math.min(i, end); end = outer; }
    depth -= 1;
    i = Math.min(i + 1, end);
    w.subs.push({ start: s, end: i, from, to: out.length, tick: close === '`' });
    w.text += src.slice(s, i);
  }

  function dollar(w) {
    if (src.startsWith('$((', i)) {
      // A sum only when the bracket that closes the second ( is followed by the one that closes the
      // first. Otherwise it is $( holding a ( ) group, read below like any other.
      const c = closerOf(i + 2);
      // A bracket inside quotes is counted by closerOf too, so the sum never runs past the first )).
      const k = (c >= 0 && src[c + 1] === ')' ? Math.min(c, src.indexOf('))', i + 3)) : -1) + 1;
      if (k > 0 && k < end && src[k] === ')') {
        // The shell runs the $( ) and backticks inside a sum before it adds anything up.
        w.live = true;
        w.sum = true;
        w.text += '$((';
        i += 3;
        while (i < k - 1) {
          if (src[i] === '$' && src[i + 1] === '(' && depth < MAX_DEPTH) { depth += 1; dollar(w); depth -= 1; } else if (src[i] === '`') substitution(w, 1, '`');
          else { w.text += src[i]; i += 1; }
        }
        w.text += '))';
        i = Math.max(i, k + 1);
        return;
      }
    }
    if (src[i + 1] === '(') { substitution(w, 2, ')'); return; }
    // $_ and $BASH_COMMAND hold words of the command line itself, so they can carry a flag a reader never sees.
    if (src[i + 1] === '{' || FROM_COMMAND.test(src.slice(i, i + 24))) w.live = true;
    w.text += '$';
    i += 1;
  }

  function doubleQuoted(w) {
    w.quoted = true;
    i += 1;
    while (i < end && src[i] !== '"') {
      const c = src[i];
      if (c === '\\' && i + 1 < end) {
        const nx = src[i + 1];
        if (nx !== '\n') w.text += '"\\$`'.includes(nx) ? nx : c + nx;
        i += 2;
      } else if (c === '$') dollar(w);
      else if (c === '`') substitution(w, 1, '`');
      else { w.text += c; i += 1; }
    }
    i += 1;
  }

  function hereBodies(docs, close) {
    for (const d of docs.splice(0)) {
      const start = i;
      // Inside backticks the body cannot pass the closing one: the shell warns, and runs what follows it.
      const last = end;
      let stop = last;
      let after = last;
      let closed = false;
      for (let at = i; at < last;) {
        let nl = src.indexOf('\n', at);
        if (nl < 0 || nl > last) nl = last;
        const whole = src.slice(at, nl).replace(/\r$/, '');
        const line = d.dash ? whole.replace(/^\t+/, '') : whole;
        if (line === d.delim) { stop = at; after = Math.min(nl + 1, last); closed = true; break; }
        // `EOF)"` with the bracket on the same line: the shell warns, and still runs what follows.
        if (close === ')' && d.delim && line.startsWith(d.delim) && /^\s*\)/.test(line.slice(d.delim.length))) { stop = at; after = src.indexOf(')', at + d.delim.length); closed = true; break; }
        at = nl + 1;
      }
      d.cmd.heredocs.push({ quoted: d.quoted, closed, start, end: stop });
      if (!d.quoted) {
        // The shell runs what $( ) and backticks hold inside an unquoted here-document.
        const outer = end;
        end = stop;
        const w = { text: '', subs: [], live: false };
        while (i < end) {
          if (src[i] === '\\') i += 2;
          else if (src[i] === '$') dollar(w);
          else if (src[i] === '`') substitution(w, 1, '`');
          else i += 1;
        }
        end = outer;
      }
      i = after;
    }
  }

  function list(close, pipedIn) {
    const docs = [];
    let cmd = null;
    let w = null;
    let redirect = null;
    let piped = pipedIn;
    const command = () => (cmd ??= { words: [], redirects: [], heredocs: [], piped });
    const word = () => (w ??= { text: '', bare: '', start: i, end: i, quoted: false, live: false, subs: [] });
    const endWord = () => {
      if (!w) return;
      w.end = Math.min(i, end);
      if (redirect) {
        redirect.target = w;
        if (redirect.op === '<<' || redirect.op === '<<-') docs.push({ cmd: command(), delim: w.text, quoted: w.quoted, dash: redirect.op === '<<-' });
        redirect = null;
      } else command().words.push(w);
      w = null;
    };
    const endCommand = (nextPiped) => {
      endWord();
      if (cmd) out.push(cmd);
      cmd = null;
      redirect = null;
      piped = nextPiped;
    };
    while (i < end) {
      const c = src[i];
      if (c === close) { endCommand(false); return; }
      if (c === '\\') {
        if (src[i + 1] === '\n') { i += 2; continue; }
        if (src[i + 1] === '\r' && src[i + 2] === '\n') { i += 3; continue; }
        const x = word();
        x.quoted = true;
        x.text += src[i + 1] ?? '';
        i += 2;
      } else if (c === "'") {
        const x = word();
        x.quoted = true;
        let k = src.indexOf("'", i + 1);
        if (k < 0 || k > end) k = end;
        x.text += src.slice(i + 1, k);
        i = k + 1;
      } else if (c === '"') doubleQuoted(word());
      else if (c === '$') {
        // $'…' and $"…" are quotes with a dollar in front.
        if (src[i + 1] === "'") {
          const x = word();
          x.quoted = true;
          // The shell reads the escapes: $'\x2d\x2dforce' is --force.
          for (i += 2; i < end && src[i] !== "'";) {
            if (src[i] !== '\\') { x.text += src[i]; i += 1; continue; }
            C_ESCAPE.lastIndex = i;
            const m = C_ESCAPE.exec(src);
            const hex = m[1] ?? m[2] ?? m[3];
            x.text += hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)) : m[4] ? String.fromCharCode(parseInt(m[4], 8) & 255) : m[5] ? String.fromCharCode(m[5].toUpperCase().charCodeAt(0) ^ 64) : C_LETTER[m[6]] ?? m[6];
            i = Math.min(i + m[0].length, end);
          }
          i += 1;
        } else if (src[i + 1] === '"') { word(); i += 1; doubleQuoted(w); } else dollar(word());
      } else if (c === '`') substitution(word(), 1, '`');
      else if (c === '#' && !w) { let k = src.indexOf('\n', i); if (k < 0 || k > end) k = end; i = k; } else if (c === '\n') { endCommand(false); i += 1; if (docs.length) hereBodies(docs, close); } else if (c === ' ' || c === '\t' || c === '\r') { endWord(); i += 1; } else if ((c === '<' || c === '>') && src[i + 1] === '(') substitution(word(), 2, ')');
      else if (c === '<' || c === '>' || (c === '&' && src[i + 1] === '>')) {
        let fd = null;
        if (w && !w.quoted && /^\d+$/.test(w.text)) { fd = w.text; w = null; } else endWord();
        REDIRECT.lastIndex = i;
        const op = REDIRECT.exec(src)[0];
        redirect = { op, fd, target: null };
        command().redirects.push(redirect);
        i += op.length;
      } else if (c === ';' || c === '&' || c === '|') {
        const two = src[i + 1] === c || (c === '|' && src[i + 1] === '&');
        endCommand(c === '|' && src[i + 1] !== '|');
        i += two ? 2 : 1;
      } else if (c === '(') {
        const into = piped;
        endCommand(false);
        i += 1;
        if (depth < MAX_DEPTH) { depth += 1; list(')', into); depth -= 1; i += 1; }
      } else if (c === ')') { endCommand(false); i += 1; } else { const x = word(); x.text += c; x.bare += c; i += 1; }
    }
    endCommand(false);
  }

  while (i < end) list(null, false);
  return out;
}

const RESERVED = new Set(['!', '{', '}', 'if', 'then', 'elif', 'else', 'do', 'while', 'until', 'time']);
const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/;
// Commands that run the command written after them, and their short options that take a value.
const WRAPPERS = {
  sudo: 'CDghpRrTtu', doas: 'Cu', env: 'CSu', command: '', builtin: '', exec: 'a', nohup: '', setsid: '', nice: 'n', ionice: 'cnp',
  timeout: 'ks', stdbuf: 'eio', xargs: 'adEILnPs',
};
const LONG_VALUE = /^--(?:user|group|host|chdir|unset|adjustment|kill-after|signal|max-args|max-procs|max-lines|max-chars|arg-file|delimiter|input|output|error|class|classdata)$/;
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
const base = (w) => w.slice(w.lastIndexOf('/') + 1);

/** The position in `words` (strings) of the program that really runs, past `sudo`, `env X=1`, `do` and the like; -1 when none. */
export function programAt(words) {
  let i = 0;
  while (i < words.length) {
    const w = words[i];
    // `function NAME { … }` names a function; `time -p` is still the word `time`.
    if (w === 'function') { i += 2; continue; }
    if (RESERVED.has(w) || ASSIGNMENT.test(w)) { i += 1; if (w === 'time') while (/^-(p|-)$/.test(words[i] ?? '')) i += 1; continue; }
    const valued = Object.hasOwn(WRAPPERS, base(w)) ? WRAPPERS[base(w)] : null;
    if (valued === null) return i;
    const wrapper = base(w);
    // `command -v x` asks where x is; it runs nothing.
    if (wrapper === 'command' && /^-[vV]+$/.test(words[i + 1] ?? '')) return i;
    i += 1;
    while (i < words.length && /^-./.test(words[i])) {
      const o = words[i];
      i += 1;
      if (o === '--') break;
      if (o.startsWith('--') ? LONG_VALUE.test(o) : [...o.slice(1)].findIndex((ch) => valued.includes(ch)) === o.length - 2) i += 1;
    }
    if (wrapper === 'timeout') i += 1;
  }
  return -1;
}

/** The text a shell is handed to run (`bash -c TEXT`), as { index, text } of the word, or null. */
function scriptArg(name, args) {
  if (!SHELLS.has(name)) return null;
  const c = args.findIndex((a) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a));
  if (c < 0) return null;
  for (let k = c + 1; k < args.length; k += 1) if (!/^[-+]/.test(args[k])) return { index: k, text: args[k] };
  return null;
}

/**
 * Every command a text runs, looked up through wrappers and through the text handed to `sh -c`, `eval`
 * and a shell reading a here-document. Each is { name, args, redirects, heredocs, piped } where
 * `name` is the program without its folder and `heredocs` are the body texts.
 */
export function commandsIn(source, depth = 0) {
  const src = String(source ?? '');
  const found = [];
  for (const c of parseShell(src)) {
    const words = c.words.map((w) => w.text);
    const at = programAt(words);
    const heredocs = c.heredocs.map((h) => src.slice(h.start, h.end));
    if (at < 0) { if (c.redirects.length) found.push({ name: '', args: [], redirects: c.redirects, heredocs, piped: c.piped }); continue; }
    const name = base(words[at]);
    const args = words.slice(at + 1);
    found.push({ name, path: words[at], args, redirects: c.redirects, heredocs, piped: c.piped });
    if (depth >= 5) continue;
    // One at a time: a text can hold more commands than a single call takes as arguments.
    const inner = (text) => { for (const x of commandsIn(text, depth + 1)) found.push(x); };
    const script = scriptArg(name, args);
    if (script) inner(script.text);
    else if (name === 'eval') inner(args.join(' '));
    else if (SHELLS.has(name)) {
      for (const h of heredocs) inner(h);
      for (const r of c.redirects) if (r.op === '<<<' && r.target) inner(r.target.text);
    }
  }
  return found;
}

// ── Messages ────────────────────────────────────────────────────────────────────────────────────

const GIT_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--exec-path', '--config-env', '--attr-source', '--shallow-file']);
const MESSAGE_VERB = new Set(['commit', 'tag', 'notes', 'merge', 'revert']);
const GH_GROUP = new Set(['pr', 'issue', 'release', 'repo', 'gist']);
const LONG_MESSAGE = /^--(?:message|title|body|notes)$/;

/** The position of git's subcommand in its arguments, past git's own options; -1 when there is none. */
export function gitVerbAt(args) {
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) i += GIT_VALUE.has(args[i]) ? 2 : 1;
  return i < args.length ? i : -1;
}

/** Whether a word is only text: nothing expanded, or a quoted here-document handed to cat and nothing else. */
function onlyText(w, commands) {
  if (!w.live) return true;
  if (w.sum || w.subs.length !== 1 || w.subs[0].tick || /\$\{/.test(w.text.replace(/\$\([\s\S]*\)/, ''))) return false;
  const inner = commands.slice(w.subs[0].from, w.subs[0].to);
  const c = inner[0];
  return inner.length === 1 && c.words.length === 1 && c.words[0].text === 'cat' && c.redirects.length === 1 && c.heredocs.length === 1 && c.heredocs[0].quoted && c.heredocs[0].closed;
}

function messageRanges(src, offset, depth, ranges) {
  const commands = parseShell(src);
  const blank = depth ? '_' : '""'; // inside a `-c "…"` text, a quote would close the outer one
  for (const c of commands) {
    const words = c.words.map((w) => w.text);
    const at = programAt(words);
    if (at < 0) continue;
    const name = base(words[at]);
    const args = words.slice(at + 1);
    const script = depth < 5 && scriptArg(name, args);
    if (script) {
      // The inner text sits in the outer one letter for letter only when it is one plain quoted piece.
      const w = c.words[at + 1 + script.index];
      const raw = src.slice(w.start, w.end);
      if (!w.live && raw.length === w.text.length + 2 && raw.slice(1, -1) === w.text) messageRanges(w.text, offset + w.start + 1, depth + 1, ranges);
      continue;
    }
    let from = -1;
    if (name === 'git') { const v = gitVerbAt(args); if (v >= 0 && MESSAGE_VERB.has(args[v])) from = v + 1; } else if (name === 'gh' && GH_GROUP.has(args[0])) from = 1;
    if (from < 0) continue;
    const isShort = name === 'git' ? /^-[aenqsv]*m$/ : /^-[mtb]$/;
    for (let k = at + 1 + from; k < c.words.length; k += 1) {
      const w = c.words[k];
      const long = /^(--(?:message|title|body|notes))=/.exec(w.text);
      const joined = name === 'git' ? /^(-[aenqsv]*m)./.exec(w.text) : null;
      const next = c.words[k + 1];
      if ((LONG_MESSAGE.test(w.text) || isShort.test(w.text)) && next) {
        k += 1;
        if (onlyText(next, commands)) ranges.push([offset + next.start, offset + next.end, blank]);
      } else if ((long || joined) && onlyText(w, commands)) ranges.push([offset + w.start, offset + w.end, long ? `${long[1]}=${blank}` : `${joined[1]} ${blank}`]);
      else if (/^(?:-F|--file|--body-file|--notes-file)$/.test(w.text) && next?.text === '-') {
        for (const h of c.heredocs) if (h.quoted && h.closed) ranges.push([offset + h.start, offset + h.end, '']);
      }
    }
  }
}

/**
 * Remove the text git commit, tag, notes, merge and revert, and gh, carry as a message, title or body:
 * words about a command, not one. Only text the shell will not run is removed: a value with no $( ,
 * ${ or backtick in it, or a quoted here-document (`"$(cat <<'EOF' … EOF)"`, `-F - <<'EOF'`). `-m`
 * after any other git verb (checkout -m is --merge) is left alone.
 */
export function stripMessages(cmd) {
  const src = String(cmd ?? '');
  const ranges = [];
  messageRanges(src, 0, 0, ranges);
  let text = src;
  // Last range first, so the offsets before it still hold. One here-document can be named twice
  // (`-F - -F -`): a range that reaches into text already replaced is skipped, or it would eat what follows.
  let done = src.length;
  for (const [s, e, by] of ranges.sort((a, b) => b[0] - a[0] || b[1] - a[1])) {
    if (e > done) continue;
    text = text.slice(0, s) + by + text.slice(e);
    done = s;
  }
  return text;
}
