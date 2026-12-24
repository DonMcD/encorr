import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import type { ClientOptions } from './deezer.ts';
import { BusyError, createCache, createLimiter } from './limit.ts';

const Credit = z.array(z.object({ name: z.string(), joinphrase: z.string().default(''), artist: z.object({ id: z.string() }) })).default([]);
const Group = z.object({ id: z.string(), title: z.string(), 'primary-type': z.string().nullish(), 'secondary-types': z.array(z.string()).default([]) });
const GroupHit = Group.extend({ 'artist-credit': Credit });
const ReleaseHit = z.object({ 'release-group': Group, 'artist-credit': Credit });

export interface AlbumMatch { mbid: string; title: string; artist: string; artistMbid: string; type: string; secondary: string[] }

const toMatch = (g: z.infer<typeof Group>, credit: z.infer<typeof Credit>): AlbumMatch => ({
  mbid: g.id, title: g.title, artist: credit.map((c) => c.name + c.joinphrase).join(''), artistMbid: credit[0]?.artist.id ?? '',
  type: g['primary-type'] ?? '', secondary: g['secondary-types'],
});
const Tagged = z.object({ id: z.string(), name: z.string(), tags: z.array(z.object({ name: z.string(), count: z.number() })).default([]) });
export interface TaggedArtist { id: string; name: string; votes: number; /** Votes for whatever this artist is best known as. */ topVotes: number }
const quoted = (s: string) => `"${s.replace(/[\\"]/g, '\\$&')}"`;

export interface MusicBrainzOptions extends ClientOptions { gapMs?: number; attempts?: number; retryMs?: number }

export function createMusicBrainz(o: MusicBrainzOptions = {}) {
  const base = o.baseUrl ?? 'https://musicbrainz.org/ws/2';
  const call = o.fetch ?? fetch;
  // Lidarr is asked next when this fails, so there is no point in trying for long.
  const attempts = o.attempts ?? 2;
  // MusicBrainz allows one call per second per address.
  // Nobody else can answer questions about genres, so those are worth more tries.
  const GENRE_TRIES = 5;
  const take = createLimiter(1, o.gapMs ?? 1100, 30_000);
  const cached = createCache<unknown>(24 * 3600_000, 5000);

  function get(path: string, read: (res: Response) => Promise<unknown> = (res) => res.json(), tries = attempts): Promise<unknown> {
    return cached(path, async () => {
      for (let attempt = 1; ; attempt++) {
        await take();
        let problem: string;
        try {
          const res = await call(base + path, {
            headers: { 'user-agent': 'Encorr/0.0.1 (self-hosted music request app)', accept: 'application/json' },
            signal: AbortSignal.timeout(8_000),
          });
          if (res.ok) return await read(res);
          problem = `MusicBrainz answered ${res.status}`;
          if (res.status !== 429 && res.status < 500) throw new Error(problem, { cause: 'permanent' });
        } catch (e) {
          if (e instanceof Error && e.cause === 'permanent') throw e;
          problem = String(e);
        }
        if (attempt >= tries) throw new BusyError(problem);
        await sleep((o.retryMs ?? 1500) * Math.min(2, attempt));
      }
    });
  }
  return {
    /** The names of all genres MusicBrainz knows, about 2,200. */
    async genres(): Promise<string[]> {
      const names = String(await get('/genre/all?fmt=txt', (res) => res.text(), GENRE_TRIES)).split('\n').map((s) => s.trim()).filter((s) => s && s.length <= 100);
      if (names.length < 100) throw new Error('MusicBrainz sent an odd list of genres');
      return names;
    },
    async artistsTagged(genre: string): Promise<TaggedArtist[]> {
      const body = await get(`/artist?${new URLSearchParams({ query: `tag:${quoted(genre)}`, fmt: 'json', limit: '100' })}`, undefined, GENRE_TRIES);
      return z.object({ artists: z.array(Tagged).default([]) }).parse(body).artists.map((a) => ({
        id: a.id, name: a.name, votes: a.tags.find((t) => t.name.toLowerCase() === genre.toLowerCase())?.count ?? 0, topVotes: Math.max(1, ...a.tags.map((t) => t.count)),
      }));
    },
    async byBarcode(upc: string): Promise<AlbumMatch[]> {
      const digits = upc.replace(/\D/g, '').replace(/^0+/, '');
      if (digits.length < 8) return [];
      // The same barcode is written with different numbers of leading zeros.
      const forms = [...new Set([digits, digits.padStart(12, '0'), digits.padStart(13, '0')])];
      const body = await get(`/release?${new URLSearchParams({ query: `barcode:(${forms.join(' OR ')})`, fmt: 'json', limit: '10' })}`);
      return z.object({ releases: z.array(ReleaseHit).default([]) }).parse(body).releases.map((r) => toMatch(r['release-group'], r['artist-credit']));
    },
    async byName(title: string, artist: string): Promise<AlbumMatch[]> {
      const query = `releasegroup:${quoted(title)} AND artist:${quoted(artist)}`;
      const body = await get(`/release-group?${new URLSearchParams({ query, fmt: 'json', limit: '15' })}`);
      return z.object({ 'release-groups': z.array(GroupHit).default([]) }).parse(body)['release-groups'].map((g) => toMatch(g, g['artist-credit']));
    },
  };
}
export type MusicBrainz = ReturnType<typeof createMusicBrainz>;
/** The part that finds albums, for code that needs nothing else. */
export type AlbumFinder = Pick<MusicBrainz, 'byBarcode' | 'byName'>;
