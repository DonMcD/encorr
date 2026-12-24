import { z } from 'zod';
import { fold } from '../../../../packages/shared/src/fold.ts';
import type { Deezer, DeezerArtist } from '../metadata/deezer.ts';
import { BusyError, createLimiter } from '../metadata/limit.ts';
import { withoutEdition } from '../metadata/match.ts';
import type { MusicBrainz } from '../metadata/musicbrainz.ts';
import { textScore } from '../search/rank.ts';
import { GENRES, toAlbum, toArtist, type DiscoverAlbum, type DiscoverArtist } from './discover.ts';

/** Deezer's own genres have a number. The others go by their MusicBrainz name. */
export interface GenreLink { id: number | string; name: string }

const HOUR = 3_600_000;
const Popularity = z.array(z.object({ artist_mbid: z.string(), total_user_count: z.number().nullable() }));
const shown = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
/** Whole names only: ALEX is neither Alex G nor Alex Warren. */
const plain = (name: string) => fold(name).replace(/^the /, '');
/** People type "jazz music" or "shoegaze albums". */
const EXTRA = /\s+(?:music|genre|albums?|artists?|bands?)$/;

export function createGenres(o: { musicBrainz: Pick<MusicBrainz, 'genres' | 'artistsTagged'>; deezer: Deezer; fetch?: typeof fetch; now?: () => number }) {
  const { musicBrainz, deezer, fetch: call = fetch, now = Date.now } = o;
  const own = GENRES.map((g) => ({ link: g as GenreLink, key: fold(g.name) }));
  let all = own;
  let names = new Map<string, string>();
  let until = 0;
  let running: Promise<void> | null = null;

  /** The list hardly changes, so once a day is plenty. Until it is there, Deezer's genres still work. */
  function load(): Promise<void> {
    if (now() < until) return Promise.resolve();
    return (running ??= musicBrainz.genres().then((list) => {
      const known = new Set(own.map((g) => g.key));
      names = new Map(list.map((n) => [n.toLowerCase(), n]));
      all = [...own, ...list.filter((n) => !known.has(fold(n))).map((n) => ({ link: { id: n, name: shown(n) }, key: fold(n) }))];
      until = now() + 24 * HOUR;
    }).catch((e) => { console.error(`The list of genres could not be loaded. ${e}`); until = now() + 25_000; }).finally(() => { running = null; }));
  }

  // One genre needs about 20 calls to Deezer. This leaves more than half of the allowance for searches.
  const take = createLimiter(20, 5000, 15_000);
  const ranked = new Map<string, { list: string[]; until: number }>();

  /** The artists people connect most with a genre. Fame alone would put Nirvana under hip hop. */
  async function leading(genre: string): Promise<string[]> {
    const kept = ranked.get(genre);
    if (kept && now() < kept.until) return kept.list;
    const tagged = await musicBrainz.artistsTagged(genre);
    const listeners = new Map<string, number>();
    if (tagged.length) {
      try {
        const res = await call('https://api.listenbrainz.org/1/popularity/artist', {
          method: 'POST', headers: { 'user-agent': 'Encorr', 'content-type': 'application/json' }, signal: AbortSignal.timeout(10_000), body: JSON.stringify({ artist_mbids: tagged.map((a) => a.id) }),
        });
        for (const a of Popularity.parse(await res.json())) listeners.set(a.artist_mbid, a.total_user_count ?? 0);
      } catch (e) { console.error(`Listener numbers could not be loaded. ${e}`); }
    }
    const scored = tagged.map((a) => ({ name: a.name, score: a.votes < 1 ? 0 : (a.votes / a.topVotes) ** 1.5 * (a.votes / (a.votes + 3)) * Math.log(2 + (listeners.get(a.id) ?? 0)) }));
    const list = scored.filter((a) => a.score > 0).sort((a, b) => b.score - a.score).slice(0, 14).map((a) => a.name);
    ranked.delete(genre);
    // Without listener numbers the order is worse, so try again soon.
    ranked.set(genre, { list, until: now() + (listeners.size || !tagged.length ? 24 : 0.1) * HOUR });
    if (ranked.size > 500) ranked.delete(ranked.keys().next().value!);
    return list;
  }

  return {
    load,
    /** Genres that match what someone typed, best first. */
    find(q: string, limit = 6): GenreLink[] {
      const key = fold(q).replace(EXTRA, '');
      if (key.length < 2) return [];
      const score = (g: string) => (g === key ? 4 : g.startsWith(key) ? 3 : g.includes(` ${key}`) ? 2 : 0);
      // One letter must not bring up half the list, and a short word is rarely the start of what is meant.
      const near = all.map((g) => ({ g, s: key.length < 3 && g.key !== key ? 0 : score(g.key) })).filter((x) => x.s);
      const found = near.length ? near : key.length < 5 ? [] : all.map((g) => ({ g, s: Math.abs(g.key.length - key.length) < 3 ? textScore(key.split(' '), { title: g.key, artist: '' }) : 0 })).filter((x) => x.s > 0.8);
      return found.sort((a, b) => b.s - a.s || a.g.key.length - b.g.key.length || a.g.key.localeCompare(b.g.key)).slice(0, limit).map((x) => x.g.link);
    },
    /** Null when there is no such genre. */
    async open(name: string): Promise<{ name: string; artists: DiscoverArtist[]; albums: DiscoverAlbum[] } | null> {
      await load();
      if (!names.size) throw new BusyError('The list of genres is not there yet');
      const genre = names.get(name.toLowerCase());
      if (!genre) return null;
      const found = await Promise.all((await leading(genre)).map(async (artist): Promise<DeezerArtist | null> => {
        await take();
        const same = (await deezer.artists(artist, 5)).filter((a) => plain(a.name) === plain(artist));
        // Several artists can share a name. An exact one wins, then the best known.
        return same.sort((a, b) => Number(fold(b.name) === fold(artist)) - Number(fold(a.name) === fold(artist)) || b.nb_fan - a.nb_fan)[0] ?? null;
      }));
      const artists = [...new Map(found.flatMap((a) => (a ? [[a.id, a] as const] : []))).values()];
      const albums = await Promise.all(artists.slice(0, 6).map(async (artist) => {
        await take();
        const seen = new Set<string>();
        const once = (title: string) => { const key = fold(withoutEdition(title)); return !seen.has(key) && !!seen.add(key); };
        return (await deezer.artistAlbums(artist.id)).filter((a) => a.record_type === 'album').sort((a, b) => b.fans - a.fans).filter((a) => once(a.title)).slice(0, 3).map((a) => toAlbum({ ...a, artist }));
      }));
      // Everyone's best album first, then the second ones.
      return { name: shown(genre), artists: artists.map(toArtist), albums: [0, 1, 2].flatMap((i) => albums.flatMap((a) => a[i] ?? [])) };
    },
  };
}
export type Genres = ReturnType<typeof createGenres>;
