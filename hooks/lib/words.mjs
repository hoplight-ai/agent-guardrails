// Word helpers for the checks that read the agent's replies.

const STOP = new Set('the a an and or but so of to in on at by for from with as is are was were be been being it its this that these those they them their there here he she you your i we our not no now then than just only ever also into onto over under out up down off about after before until while because which who what when where how why each every all any one two can could will would should has have had do does did done got get gets going go too very more most other same such own both few many much some'.split(' '));
const stem = (w) => w.replace(/(ies)$/, 'y').replace(/(ing|ed|es|s)$/, '');

/** The words that carry a line's content: lower-cased, small words dropped, endings trimmed. */
export function contentWords(text) {
  return String(text ?? '').toLowerCase().replace(/[’']s\b/g, '').replace(/[^a-z0-9%.\s-]/g, ' ').split(/[\s-]+/)
    .map((w) => w.replace(/^\.+|\.+$/g, '')).filter((w) => w.length > 2 && !STOP.has(w)).map(stem).filter((w) => w.length > 2);
}

/** The agent's own lines: code fences, blockquotes and table rules are not its sentences. */
export function ownLines(text) {
  const out = [];
  let fenced = false;
  for (const raw of String(text ?? '').split('\n')) {
    if (/^\s*(```|~~~)/.test(raw)) { fenced = !fenced; continue; }
    if (fenced || /^\s*>/.test(raw) || !raw.trim() || /^\s*\|[\s:|-]+\|?\s*$/.test(raw)) continue;
    out.push(raw.trim());
  }
  return out;
}

/** A line with quoted words and code spans blanked: those are someone else's words. */
export const bare = (line) => String(line).replace(/"[^"\n]*"|“[^”\n]*”|`[^`]*`/g, ' ');

/** Which earlier lines a later text restates: enough content, most of it there again. */
export function restated(prior, later, { minWords = 8, share = 0.6 } = {}) {
  const set = new Set(contentWords(later));
  const hits = [];
  for (const line of prior) {
    const words = [...new Set(contentWords(line))];
    if (words.length < minWords) continue;
    const again = words.filter((w) => set.has(w)).length / words.length;
    if (again >= share) hits.push(line);
  }
  return hits;
}
