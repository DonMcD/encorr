import { z } from 'zod';
import { artworkPath } from '../artwork.ts';
import type { Deezer, DeezerAlbum, DeezerArtist } from '../metadata/deezer.ts';
import { sameArtist, similar } from '../metadata/match.ts';

const HOUR = 3_600_000;
const VARIOUS = '89ad4ac3-39f7-470e-963a-56509c546377';
const Release = z.object({
  artist_credit_name: z.string(), artist_mbids: z.array(z.string()).min(1), release_name: z.string(), release_date: z.string(),
  release_group_primary_type: z.enum(['Album', 'EP']), release_group_secondary_type: z.null().optional(),
});
const Fresh = z.object({ payload: z.object({ releases: z.array(z.unknown()) }) });
const Popularity = z.array(z.object({ artist_mbid: z.string(), total_user_count: z.number().nullable() }));

/** Deezer's own genres. Kept here so the page needs no extra call, and so only known ones can be asked for. */
export const GENRES = [
  { id: 132, name: 'Pop' }, { id: 116, name: 'Hip-hop' }, { id: 152, name: 'Rock' }, { id: 85, name: 'Alternative' }, { id: 165, name: 'R&B' }, { id: 113, name: 'Dance' },
  { id: 106, name: 'Electronic' }, { id: 464, name: 'Metal' }, { id: 84, name: 'Country' }, { id: 466, name: 'Folk' }, { id: 129, name: 'Jazz' }, { id: 98, name: 'Classical' },
  { id: 169, name: 'Soul and funk' }, { id: 153, name: 'Blues' }, { id: 144, name: 'Reggae' }, { id: 197, name: 'Latin' }, { id: 75, name: 'Brazilian' }, { id: 2, name: 'African' },
  { id: 16, name: 'Asian' }, { id: 81, name: 'Indian' }, { id: 173, name: 'Films and games' }, { id: 95, name: 'Kids' },
];

export interface FreshRelease { title: string; artist: string; date: string }

/** New albums by well-known artists, from ListenBrainz. Deezer's own list of new releases is empty. */
export function createFreshReleases(o: { fetch?: typeof fetch; now?: () => number } = {}) {
  const { fetch: call = fetch, now = Date.now } = o;
  const base = 'https://api.listenbrainz.org/1';
  const headers = { 'user-agent': 'Encorr', 'content-type': 'application/json' };
  let kept: { list: FreshRelease[]; until: number } = { list: [], until: 0 };
  let running: Promise<FreshRelease[]> | null = null;

  async function json(path: string, init: RequestInit = {}) {
    const res = await call(base + path, { ...init, headers, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`ListenBrainz answered ${res.status}`);
    return res.json();
  }
  async function load(): Promise<FreshRelease[]> {
    const releases = Fresh.parse(await json('/explore/fresh-releases/?days=21&past=true&future=false&sort=release_date')).payload.releases
      .flatMap((r) => { const p = Release.safeParse(r); return p.success && p.data.artist_mbids[0] !== VARIOUS ? [p.data] : []; });
    const ids = [...new Set(releases.map((r) => r.artist_mbids[0]!))].slice(0, 5000);
    const listeners = new Map<string, number>();
    for (let i = 0; i < ids.length; i += 1000) {
      for (const a of Popularity.parse(await json('/popularity/artist', { method: 'POST', body: JSON.stringify({ artist_mbids: ids.slice(i, i + 1000) }) }))) listeners.set(a.artist_mbid, a.total_user_count ?? 0);
    }
    const seen = new Set<string>();
    return releases.sort((a, b) => listeners.get(b.artist_mbids[0]!)! - listeners.get(a.artist_mbids[0]!)! || b.release_date.localeCompare(a.release_date))
      .filter((r) => { const id = r.artist_mbids[0]!; if (seen.has(id)) return false; seen.add(id); return true; })
      .slice(0, 24).map((r) => ({ title: r.release_name, artist: r.artist_credit_name, date: r.release_date }));
  }
  return async function fresh(): Promise<FreshRelease[]> {
    if (now() < kept.until) return kept.list;
    running ??= load().then(
      (list) => { kept = { list, until: now() + 6 * HOUR }; return list; },
      (e) => { console.error(`New releases could not be loaded. ${e}`); kept = { ...kept, until: now() + HOUR / 4 }; return kept.list; },
    ).finally(() => { running = null; });
    // An old list now is better than a new one later.
    return kept.list.length ? kept.list : running;
  };
}
export type FreshReleases = ReturnType<typeof createFreshReleases>;

export interface DiscoverAlbum { id: number; title: string; artist: string; type: string; image: string }
export interface DiscoverArtist { id: number; name: string; image: string }
export const toAlbum = (a: DeezerAlbum): DiscoverAlbum => ({ id: a.id, title: a.title, artist: a.artist.name, type: a.record_type, image: artworkPath(a.cover_medium) });
export const toArtist = (a: DeezerArtist): DiscoverArtist => ({ id: a.id, name: a.name, image: artworkPath(a.picture_medium) });

/** Finds each release on Deezer, a few at a time so searches by other people are not held up. */
export async function findOnDeezer(deezer: Deezer, releases: FreshRelease[]): Promise<DiscoverAlbum[]> {
  const found: (DiscoverAlbum | null)[] = releases.map(() => null);
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let i = next++; i < releases.length; i = next++) {
      const r = releases[i]!;
      const albums = await deezer.albums(`${r.artist} ${r.title}`, 5).catch(() => []);
      const match = albums.find((a) => sameArtist(a.artist.name, r.artist) && similar(r.title, a.title) > 0.85 && similar(a.title, r.title) > 0.85);
      if (match) found[i] = toAlbum(match);
    }
  }));
  const ids = new Set<number>();
  return found.filter((a): a is DiscoverAlbum => !!a && !ids.has(a.id) && !!ids.add(a.id));
}
