import { setTimeout as sleep } from 'node:timers/promises';
import { fold } from '../../../../packages/shared/src/fold.ts';
import type { Song } from '../../../../packages/shared/src/playlist.ts';
import { artworkPath } from '../artwork.ts';
import type { Deezer } from '../metadata/deezer.ts';
import { BusyError } from '../metadata/limit.ts';
import { similar, withoutEdition } from '../metadata/match.ts';

export interface FoundAlbum { id: number; title: string; artist: string; image: string; songs: string[] }
export interface Matched { albums: FoundAlbum[]; missing: { title: string; artist: string }[] }

const EXTRA = /\s*[([](?:feat|ft|featuring|with|from)\b[^()[\]]*[)\]]|\s*[([][^()[\]]*\b(?:official|video|audio|lyrics?|visuali[sz]er|hd|hq|4k|remaster(?:ed)?)\b[^()[\]]*[)\]]/gi;
const SUFFIX = /\s+-\s+(?:[^-]*\b(?:remaster(?:ed)?|single version|album version|radio edit|mono|stereo)\b[^-]*)$/i;
/** The name of a song without the notes that services add to it. "Live" stays, because that is another recording. */
export const songName = (title: string) => {
  const t = withoutEdition(title).replace(EXTRA, '').replace(SUFFIX, '').replace(/\s+(?:feat|ft)\.?\s.*$/i, '').trim();
  return t || title;
};
const same = (a: string, b: string) => similar(a, b) > 0.85 && similar(b, a) > 0.85;
/** Playlists name every guest, and catalogues often only the main artist. Whole words only, so "Eve" is not "Evergreen". */
export function isArtist(wanted: string, found: string): boolean {
  const [w, f] = [` ${fold(wanted)} `, ` ${fold(found)} `];
  return !!w.trim() && !!f.trim() && (w.includes(f) || f.includes(w) || same(wanted, found));
}
/** Names to search for: all of it first, because "Tyler, The Creator" is one artist, then only the first. */
const artistNames = (artist: string) => [...new Set([artist.split(';')[0]!.trim(), artist.split(/[;,]/)[0]!.trim()])].filter(Boolean);
// Straight quotes and colons are Deezer search syntax.
const plain = (s: string) => s.replace(/[":]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);

export interface MatchOptions { deezer: Pick<Deezer, 'albums' | 'tracks'>; take: () => Promise<void>; retryMs?: number; onDone?: (songs: number) => void; signal?: AbortSignal }

/** Finds the albums that songs are on. Songs with a known album are looked up together, which needs far fewer calls. */
export async function matchSongs(songs: Song[], { deezer, take, retryMs = 3000, onDone = () => {}, signal }: MatchOptions): Promise<Matched> {
  async function ask<T>(call: () => Promise<T>): Promise<T> {
    for (let tries = 1; ; tries++) {
      signal?.throwIfAborted();
      try { await take(); return await call(); } catch (e) { if (!(e instanceof BusyError) || tries >= 5) throw e; }
      await sleep(retryMs * tries);
    }
  }
  const found = new Map<Song, Omit<FoundAlbum, 'songs'>>();

  async function byAlbum(group: Song[]) {
    const { album, albumArtist, artist } = group[0]!;
    const by = albumArtist || artist;
    for (const name of artistNames(by)) {
      const hit = (await ask(() => deezer.albums(plain(`${name} ${withoutEdition(album!)}`), 10))).find((a) => isArtist(by, a.artist.name) && same(withoutEdition(album!), withoutEdition(a.title)));
      if (hit) { for (const s of group) found.set(s, { id: hit.id, title: hit.title, artist: hit.artist.name, image: artworkPath(hit.cover_medium) }); return; }
    }
    for (const s of group) await bySong(s);
  }
  async function bySong(song: Song) {
    for (const s of [song, ...(song.other ? [song.other] : [])]) {
      const title = songName(s.title);
      for (const name of artistNames(s.artist)) {
        const hit = (await ask(() => deezer.tracks(plain(`${name} ${title}`), 10))).find((t) => isArtist(s.artist, t.artist.name) && same(title, songName(t.title)));
        if (hit) { found.set(song, { id: hit.album.id, title: hit.album.title, artist: hit.artist.name, image: artworkPath(hit.album.cover_medium) }); return; }
      }
    }
  }
  const groups = new Map<string, Song[]>();
  songs.forEach((s, i) => {
    const key = s.album ? `${fold(s.album)}|${fold(artistNames(s.albumArtist || s.artist)[0] ?? '')}` : `#${i}`;
    const g = groups.get(key);
    if (g) g.push(s); else groups.set(key, [s]);
  });
  const queue = [...groups.values()];
  // Only a few at a time, so other people's pages are not held up.
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let g = queue.shift(); g; g = queue.shift()) {
      try { await (g[0]!.album ? byAlbum(g) : bySong(g[0]!)); } catch (e) { queue.length = 0; throw e; }
      onDone(g.length);
    }
  }));

  const albums = new Map<string, FoundAlbum>();
  const missing: Matched['missing'] = [];
  for (const s of songs) {
    const a = found.get(s);
    if (!a) { missing.push({ title: s.title, artist: s.artist }); continue; }
    const key = `${fold(withoutEdition(a.title))}|${fold(a.artist)}`;
    const kept = albums.get(key) ?? { ...a, songs: [] };
    if (!kept.songs.includes(s.title)) kept.songs.push(s.title);
    albums.set(key, kept);
  }
  // Albums with most of the playlist's songs first.
  return { albums: [...albums.values()].sort((a, b) => b.songs.length - a.songs.length), missing };
}
