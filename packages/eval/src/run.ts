// Usage: node run.ts [--misses]   Runs every test search against live Deezer, staying inside its limit.
import { setTimeout as sleep } from 'node:timers/promises';
import { createDeezer } from '../../../apps/server/src/metadata/deezer.ts';
import { withoutEdition } from '../../../apps/server/src/metadata/match.ts';
import { search, type SearchItem } from '../../../apps/server/src/search/search.ts';
import { fold } from '../../shared/src/fold.ts';
// @ts-expect-error plain JavaScript data file
import { queries } from '../make-queries.mjs';

interface Query { kind: 'artist' | 'album' | 'song'; category: string; q: string; title: string; artist: string; heldBack: boolean }
// Deezer lists these artists under their Latin names.
const LATIN: Record<string, string> = { 椎名林檎: 'Sheena Ringo', 宇多田ヒカル: 'Hikaru Utada', 久石譲: 'Joe Hisaishi' };
const names = (n: string) => [n, LATIN[n] ?? n].map(fold);
const matches = (i: SearchItem | undefined | null, q: Query) =>
  !!i && i.kind === q.kind && names(q.title).includes(fold(withoutEdition(i.title))) && (!q.artist || fold(i.artist).includes(fold(q.artist)));

const deezer = createDeezer();
const run = async (q: Query) => {
  const r = await search(deezer, q.q);
  const section = { artist: r.artists, album: r.albums, song: r.songs }[q.kind];
  const rank = section.findIndex((i) => matches(i, q)) + 1;
  return { q, rank, best: matches(r.top, q), ms: r.tookMs, partial: r.partial, got: section.slice(0, 3) };
};
const results: Awaited<ReturnType<typeof run>>[] = [];
const all = queries as Query[];
for (let i = 0; i < all.length; i += 2) {
  const [batch] = await Promise.all([Promise.all(all.slice(i, i + 2).map(run)), sleep(720)]);
  results.push(...batch);
}
type Result = (typeof results)[number];
const percent = (rs: Result[], pick: (r: Result) => boolean) => `${((100 * rs.filter(pick).length) / rs.length).toFixed(1)}%`;
const p = (rs: Result[], q: number) => Math.round(rs.map((r) => r.ms).sort((a, b) => a - b)[Math.floor((rs.length - 1) * q)]!);
const line = (group: string, rs: Result[]) => ({ group, searches: rs.length, first: percent(rs, (r) => r.rank === 1), top3: percent(rs, (r) => r.rank >= 1 && r.rank <= 3), topResult: percent(rs, (r) => r.best), p50ms: p(rs, 0.5), p95ms: p(rs, 0.95) });
const tuning = results.filter((r) => !r.q.heldBack);
console.table([line('tuning', tuning), line('held back', results.filter((r) => r.q.heldBack)), line('all', results)]);
console.table([...Map.groupBy(tuning, (r) => r.q.category)].map(([c, rs]) => line(c, rs)));
console.log('partial results:', results.filter((r) => r.partial).length);
if (process.argv.includes('--misses')) {
  for (const r of tuning) if (r.rank !== 1) console.log(`${r.q.q} [want ${r.q.kind}: ${r.q.title} / ${r.q.artist}] rank ${r.rank} -> ${r.got.map((i) => `${i.title}${i.artist ? ` / ${i.artist}` : ''} ${i.score.toFixed(2)}`).join(' | ')}`);
}
