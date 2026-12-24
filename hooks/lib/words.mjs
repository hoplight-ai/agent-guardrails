// Word helpers for the checks that read the agent's replies.

const STOP = new Set('the a an and or but so of to in on at by for from with as is are was were be been being it its this that these those they them their there here he she you your i we our not no now then than just only ever also into onto over under out up down off about after before until while because which who what when where how why each every all any one two can could will would should has have had do does did done got get gets going go too very more most other same such own both few many much some'.split(' '));
const stem = (w) => w.replace(/(ies)$/, 'y').replace(/(ing|ed|es|(?<!s)s)$/, '').replace(/(?<=.{3})e$/, '');

/** The words that carry a line's content: lower-cased, small words dropped, endings trimmed. */
export function contentWords(text) {
  return String(text ?? '').toLowerCase().replace(/[’']s\b/g, '').replace(/[^a-z0-9%.\s-]/g, ' ').split(/[\s-]+/)
    .map((w) => w.replace(/^\.+|(?<!\.)\.+$/g, '')).filter((w) => w.length > 2 && !STOP.has(w)).map(stem).filter((w) => w.length > 2);
}

// A line that opens a fenced block, alone or as a list item. A line such as ```npm test``` passes, with
// more backticks after the first ones, is a sentence that starts with code and opens nothing.
const OPENS = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?(?:(`{3,})[^`]*|(~{3,}).*)$/;
const CLOSES = /^\s*(`{3,}|~{3,})\s*$/;

/**
 * The agent's own lines: fenced code, blockquotes and table rules are not its sentences. A fence is
 * closed only by a bare fence of the same character, at least as long; one never closed hides the rest.
 */
export function ownLines(text) {
  const out = [];
  let fence = null;
  for (const raw of String(text ?? '').split('\n')) {
    if (fence) {
      const close = CLOSES.exec(raw)?.[1];
      if (close && close[0] === fence[0] && close.length >= fence.length) fence = null;
      continue;
    }
    const open = OPENS.exec(raw);
    if (open) { fence = open[1] ?? open[2]; continue; }
    if (/^\s*>/.test(raw) || !raw.trim() || /^\s*\|[\s:|-]+$/.test(raw)) continue;
    out.push(raw.trim());
  }
  return out;
}

/** A line cut into its sentences, at . ! ? and ; (and past the closing emphasis or quote after one). */
export const sentences = (line) => String(line).split(/(?<=[.!?;][*_)"”]{0,3})\s+/);

/** A line with quoted words and code spans blanked: those are someone else's words. */
export const bare = (line) => String(line).replace(/"[^"\n]*"|“[^“”\n]*”|`[^`]*`/g, ' ');

/** Which earlier lines the agent's own lines in a later text restate: enough content, most of it there again. */
export function restated(prior, later, { minWords = 8, share = 0.6 } = {}) {
  const set = new Set(contentWords(ownLines(later).join('\n')));
  const hits = [];
  for (const line of prior) {
    const words = [...new Set(contentWords(line))];
    if (words.length < minWords) continue;
    const again = words.filter((w) => set.has(w)).length / words.length;
    if (again >= share) hits.push(line);
  }
  return hits;
}
