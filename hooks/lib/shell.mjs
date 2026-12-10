// Shell-reading helpers shared by the guards that judge a command before it runs.

// One shell word, with quoted pieces inside it: core.x="a b", "my dir", plain.
const WORD = String.raw`(?:[^\s"']|"[^"]*"|'[^']*')+`;

/**
 * git and its own options before the subcommand: -C <dir>, -c <key=value> (quoted or not), long
 * options written --opt=value, and the long options that take their value as the next word.
 */
export const GIT = String.raw`\bgit(?:\s+(?:-[Cc]\s+${WORD}|--(?:git-dir|work-tree|namespace|super-prefix|exec-path|config-env)\s+${WORD}|--[\w-]+(?:=${WORD})?))*\s+`;

/** A regular expression for git, its options, then `rest`. */
export const gitRe = (rest, flags = '') => new RegExp(GIT + rest, flags);

/** A short flag alone or inside a cluster: -f, -fu, -uf. */
export const short = (letter) => String.raw`\s-(?!-)[a-zA-Z]*${letter}[a-zA-Z]*(?=\s|$)`;

const MESSAGE_CMD = new RegExp(String.raw`(?:${GIT}(?:commit|tag|notes|merge|revert)\b|\bgh\s+(?:pr|issue|release|repo|gist)\b)[^\n;&|]*`, 'g');
const MESSAGE_ARG = /(\s(?:-m|--message|-t|--title|-b|--body|--notes)(?:=|\s+))("(?:[^"\\]|\\.)*"|'[^']*')/g;

/**
 * Remove the text git commit, tag, notes, merge and revert, and gh, carry as a message, title or body:
 * words about a command, not one. Only text the shell will not run is removed: a single-quoted value,
 * or a double-quoted one with no $( , ${ or backtick inside. `-m` after any other git verb (checkout
 * -m is --merge) is left alone.
 */
export function stripMessages(cmd) {
  return String(cmd).replace(MESSAGE_CMD, (m) =>
    m.replace(MESSAGE_ARG, (all, lead, value) => (value.startsWith('"') && /\$\(|\$\{|`/.test(value) ? all : `${lead}""`)));
}
