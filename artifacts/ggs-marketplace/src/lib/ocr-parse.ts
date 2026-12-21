/**
 * Turns the text a screenshot reader found on an X analytics screen into post numbers.
 * Pure and forgiving: it only reports a number when a known label sits next to it, and it
 * never guesses. The reviewer always compares the result with the image.
 */
export type ReadMetrics = Partial<Record<'impressions' | 'likes' | 'reposts' | 'replies' | 'bookmarks', number>>;

const LABELS: Array<[keyof ReadMetrics, RegExp]> = [
  ['impressions', /\b(impressions?|views?)\b/i],
  ['likes', /\b(l[i1l]kes?)\b/i],
  ['reposts', /\b(reposts?|retweets?)\b/i],
  ['replies', /\b(repl(?:y|ies))\b/i],
  ['bookmarks', /\b(bookmarks?|saves?)\b/i],
];

/** A number as people write it on X: 10,214  1.2K  3.4M  10.214  508. Returns null when it is not a clean count. */
export function parseCount(token: string): number | null {
  let t = token.trim().replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
  const suffix = /[KkMm]$/.exec(t)?.[0].toUpperCase();
  if (suffix) t = t.slice(0, -1);
  if (!/^\d[\d,.]*$/.test(t) || !/\d/.test(token)) return null;
  let value: number;
  if (suffix) {
    if (/,/.test(t) && /\./.test(t)) return null;
    value = Number(t.replace(',', '.'));
  } else if (/^\d{1,3}([,.]\d{3})+$/.test(t)) {
    value = Number(t.replace(/[,.]/g, ''));
  } else if (/^\d+$/.test(t)) {
    value = Number(t);
  } else return null;
  if (!Number.isFinite(value)) return null;
  const scaled = suffix === 'K' ? value * 1_000 : suffix === 'M' ? value * 1_000_000 : value;
  return Math.round(scaled);
}

const NUMBER = /[0-9OoIl|][0-9OoIl|,.]*[KkMm]?/g;

function numbersIn(line: string, from = 0): Array<{ value: number; index: number }> {
  const out: Array<{ value: number; index: number }> = [];
  for (const m of line.matchAll(NUMBER)) {
    if (m.index === undefined || m.index < from || !/\d/.test(m[0])) continue;
    const value = parseCount(m[0]);
    if (value !== null) out.push({ value, index: m.index });
  }
  return out;
}

export function parseAnalyticsText(text: string): ReadMetrics {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const found: ReadMetrics = {};
  lines.forEach((line, i) => {
    for (const [key, pattern] of LABELS) {
      if (found[key] !== undefined) continue;
      const label = pattern.exec(line);
      if (!label) continue;
      // "Engagements 523" mentions no label of ours, but "Post engagements" must not read as likes: labels are whole words.
      const after = numbersIn(line, label.index + label[0].length);
      const before = numbersIn(line.slice(0, label.index));
      const nextLine = lines[i + 1];
      const below = nextLine && /^[0-9OoIl|,.KkMm\s]+$/.test(nextLine) ? numbersIn(nextLine) : [];
      const pick = after[0] ?? before[before.length - 1] ?? below[0];
      if (pick) found[key] = pick.value;
    }
  });
  return found;
}
