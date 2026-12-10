// Shell-reading helpers shared by the guards that judge a command before it runs.

/** git and its own options before the subcommand: -C <dir> (quoted or not), -c <key=value>, and long options. */
export const GIT = String.raw`\bgit(?:\s+(?:-[Cc]\s+(?:"[^"]*"|'[^']*'|\S+)|--[\w-]+(?:=\S+)?))*\s+`;

/** A regular expression for git, its options, then `rest`. */
export const gitRe = (rest, flags = '') => new RegExp(GIT + rest, flags);

/** A short flag alone or inside a cluster: -f, -fu, -uf. */
export const short = (letter) => String.raw`\s-(?!-)[a-zA-Z]*${letter}[a-zA-Z]*(?=\s|$)`;

/** Remove the text git and gh carry as a message, title or body: words about a command, not one. */
export function stripMessages(cmd) {
  return String(cmd).replace(/\b(git|gh)\b([^\n;&|]*)/g, (m) =>
    m.replace(/(\s(?:-m|--message|-t|--title|-b|--body|--notes)(?:=|\s+))("(?:[^"\\]|\\.)*"|'[^']*')/g, '$1""'));
}
