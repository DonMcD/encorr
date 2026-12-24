import { fold } from '../../../../packages/shared/src/fold.ts';
import type { Deezer, DeezerArtist } from '../metadata/deezer.ts';
import { BusyError } from '../metadata/limit.ts';
import { withoutEdition } from '../metadata/match.ts';
import type { ItemStatus } from '../requests/library.ts';
import type { Requests, Taste } from '../requests/store.ts';
import { toAlbum, toArtist, type DiscoverAlbum, type DiscoverArtist } from './discover.ts';

/** `because` names the requested artist that led to this. */
export type Suggested<T> = T & { because: string };
export interface Suggestions { artists: Suggested<DiscoverArtist>[]; albums: Suggested<DiscoverAlbum>[]; basedOn: string[] }

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const FAVOURITES = 10;
const ARTISTS = 20;
const ALBUMS = 14;

/** The artists someone asks for most. A request counts half as much every 90 days, because taste changes. */
export function favourites(taste: Taste[], now: number) {
  const byArtist = new Map<string, { name: string; weight: number; from: Taste }>();
  for (const t of taste) {
    const key = fold(t.artist);
    if (key === 'various artists') continue;
    const weight = (t.kind === 'artist' ? 2 : 1) * 0.5 ** ((now - t.at) / (90 * DAY));
    const seen = byArtist.get(key);
    if (!seen) byArtist.set(key, { name: t.artist, weight, from: t });
    else { seen.weight += weight; if (t.kind === 'artist') seen.from = t; }
  }
  // The root keeps one artist with many albums from drowning out the others.
  return [...byArtist.values()].map((f) => ({ ...f, weight: Math.sqrt(f.weight) })).sort((a, b) => b.weight - a.weight).slice(0, FAVOURITES);
}

/** A steady number between 0.85 and 1.15 for each day and artist, so the list moves a little from day to day. */
function shuffle(text: string): number {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.codePointAt(0)!, 16777619);
  return 0.85 + ((h >>> 0) % 1000) / 1000 * 0.3;
}

export function createSuggestions(o: { deezer: Deezer; requests: Pick<Requests, 'taste'>; albumStatus: (a: { id: number; title: string; artist: string }) => ItemStatus; take: () => Promise<void>; now?: () => number }) {
  const { deezer, requests, albumStatus, take, now = Date.now } = o;
  const kept = new Map<number, { key: string; until: number; value: Suggestions }>();
  const running = new Map<number, Promise<Suggestions>>();

  async function work(userId: number, taste: Taste[], day: number): Promise<{ value: Suggestions; complete: boolean }> {
    let failed = 0;
    let busy = 0;
    const ask = async <T>(call: () => Promise<T>): Promise<T | null> => {
      try { await take(); return await call(); } catch (e) { failed++; if (e instanceof BusyError) busy++; return null; }
    };
    const liked = favourites(taste, now());
    const own = new Set(taste.map((t) => fold(t.artist)));
    const scores = new Map<number, { artist: DeezerArtist; score: number; best: number; because: string }>();
    const lists = await Promise.all(liked.map(async (f) => {
      const id = f.from.kind === 'artist' ? f.from.deezerId : (await ask(() => deezer.album(f.from.deezerId)))?.artist.id;
      return id ? await ask(() => deezer.related(id)) : null;
    }));
    if (liked.length && lists.every((l) => !l) && busy) throw new BusyError('No similar artists could be loaded');
    lists.forEach((list, n) => list?.forEach((artist, place) => {
      if (own.has(fold(artist.name))) return;
      const points = liked[n]!.weight / (1 + place * 0.12);
      const s = scores.get(artist.id) ?? { artist, score: 0, best: 0, because: '' };
      s.score += points;
      if (points > s.best) Object.assign(s, { best: points, because: liked[n]!.name });
      scores.set(artist.id, s);
    }));
    const ranked = [...scores.values()].map((s) => ({ ...s, score: s.score * shuffle(`${day}|${userId}|${s.artist.id}`) })).sort((a, b) => b.score - a.score);
    // No single favourite may fill the list while others have something to offer.
    const used = new Map<string, number>();
    const fair = ranked.filter((s) => { const n = (used.get(s.because) ?? 0) + 1; used.set(s.because, n); return n <= 7; });
    const chosen = [...fair, ...ranked.filter((s) => !fair.includes(s))].slice(0, ARTISTS);

    const albums = await Promise.all(chosen.slice(0, ALBUMS).map(async (s) => {
      const list = await ask(() => deezer.artistAlbums(s.artist.id));
      const best = list?.filter((a) => a.record_type === 'album').sort((a, b) => b.fans - a.fans).slice(0, 8)
        .find((a) => !albumStatus({ id: a.id, title: a.title, artist: s.artist.name }));
      return best ? [{ ...toAlbum({ ...best, artist: s.artist }), title: withoutEdition(best.title), because: s.because }] : [];
    }));
    return { value: { artists: chosen.map((s) => ({ ...toArtist(s.artist), because: s.because })), albums: albums.flat(), basedOn: liked.slice(0, 3).map((f) => f.name) }, complete: failed === 0 };
  }

  /** `updating` means a newer list is being made and can be fetched in a moment. Null when nothing was ever requested. */
  return async function suggestions(userId: number): Promise<(Suggestions & { updating: boolean }) | null> {
    const taste = requests.taste(userId);
    if (!taste.length) { kept.delete(userId); return null; }
    const day = Math.floor(now() / DAY);
    const key = `${day}|${taste.map((t) => `${t.kind}${t.deezerId}`).join()}`;
    const old = kept.get(userId);
    if (old?.key === key && now() < old.until) return { ...old.value, updating: false };
    let making = running.get(userId);
    if (!making) {
      making = work(userId, taste, day).then(({ value, complete }) => {
        kept.delete(userId);
        // Kept for an hour only: Deezer does not allow lasting copies.
        kept.set(userId, { key, until: now() + (complete ? HOUR : HOUR / 12), value });
        if (kept.size > 1000) kept.delete(kept.keys().next().value!);
        return value;
      }).finally(() => running.delete(userId));
      running.set(userId, making);
    }
    if (!old) return { ...(await making), updating: false };
    making.catch(() => {});
    return { ...old.value, updating: true };
  };
}
export type SuggestionsFor = ReturnType<typeof createSuggestions>;
