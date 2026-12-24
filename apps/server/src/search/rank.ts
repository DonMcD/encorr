import { fold } from '../../../../packages/shared/src/fold.ts';

export interface Candidate {
  title: string; artist: string;
}

/** Edit distance where swapping two neighbouring letters counts once. Returns max + 1 when over the limit. */
export function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, before[j - 2]! + 1);
      row.push(d);
      if (d < best) best = d;
    }
    if (best > max) return max + 1;
    before = prev;
    prev = row;
  }
  return prev[b.length]!;
}

export const allowedTypos = (length: number) => (length < 3 ? 0 : length < 6 ? 1 : 2);

const SMALL = new Set(['the', 'a', 'an', 'and', 'of']);
const weight = (w: string) => (SMALL.has(w) ? 0.3 : 1) * Math.min(w.length, 8);

/** How well one typed word matches one word of a name, from 0 to 1. */
function wordMatch(q: string, w: string, isLast: boolean): number {
  if (q === w) return 1;
  if (isLast && w.startsWith(q)) return 0.82 + 0.16 * (q.length / w.length);
  const max = allowedTypos(q.length);
  const d = max ? distance(q, w, max) : 1;
  return d <= max ? 0.95 - 0.9 * (d / Math.max(q.length, w.length)) : 0;
}

function nameMatch(query: string[], name: string, artist: string): number {
  const nameWords = name.split(' ');
  const artistWords = artist ? artist.split(' ') : [];
  const used = new Map<number, number>();
  let got = 0;
  let total = 0;
  let inName = false;
  query.forEach((q, i) => {
    const w = weight(q);
    total += w;
    const last = i === query.length - 1;
    let best = 0;
    let at = -1;
    nameWords.forEach((n, j) => {
      const m = wordMatch(q, n, last) - (used.has(j) ? 0.4 : 0);
      if (m > best) { best = m; at = j; }
    });
    let bestArtist = 0;
    for (const a of artistWords) bestArtist = Math.max(bestArtist, wordMatch(q, a, last));
    if (at >= 0 && best >= bestArtist) {
      used.set(at, best);
      inName = true;
    }
    got += w * Math.max(best, bestArtist);
  });
  const joined = query.join('');
  const compact = name.replaceAll(' ', '');
  let quality = total ? got / total : 0;
  let covered = 0;
  let size = 0;
  nameWords.forEach((n, j) => { size += weight(n); covered += weight(n) * (used.get(j) ?? 0); });
  let coverage = size ? covered / size : 0;
  // "linkinpark" or "dead mau5": compare with the spaces taken out.
  if (compact === joined) { quality = 1; coverage = 1; }
  else if (joined.length >= 5) {
    const d = distance(joined, compact, 2);
    if (d <= 2) {
      const similar = 0.97 - 0.9 * (d / Math.max(joined.length, compact.length));
      quality = Math.max(quality, similar);
      coverage = Math.max(coverage, similar);
      inName = true;
    }
  }
  // Matching only the artist means the person has not named this album or song.
  if (!inName && compact !== joined) return quality * 0.6;
  return quality * (0.7 + 0.3 * coverage);
}

/** How well a search matches a name, from 0 to 1. */
export function textScore(queryWords: string[], c: Candidate): number {
  return nameMatch(queryWords, fold(c.title), fold(c.artist));
}
