import { fold } from '../../../../packages/shared/src/fold.ts';
import { artworkPath } from '../artwork.ts';
import type { Deezer } from '../metadata/deezer.ts';
import { BusyError } from '../metadata/limit.ts';
import { withoutEdition } from '../metadata/match.ts';
import { textScore } from './rank.ts';

export interface SearchItem {
  kind: 'artist' | 'album' | 'song'; id: number; title: string; artist: string; artistId: number;
  /** The album to request. For a song, the album it is on. */
  albumId: number | null; albumTitle: string; type: string; image: string; score: number;
  /** A song with a clip to listen to. */
  preview: boolean;
}
export interface SearchResult {
  top: SearchItem | null; artists: SearchItem[]; albums: SearchItem[]; songs: SearchItem[];
  /** True when some kinds of result are missing because Deezer was busy. */
  partial: boolean; tookMs: number;
}

/** Guest credits are not part of what people type. */
const mainTitle = (title: string) => withoutEdition(title).replace(/\s*[([](?:feat|ft|featuring|with)\b[^()[\]]*[)\]]/gi, '').trim() || title;

const MOST_FANS = Math.log1p(10_000_000);

function unique(items: SearchItem[], key: (i: SearchItem) => string): SearchItem[] {
  const seen = new Set<string>();
  return items.sort((a, b) => b.score - a.score).filter((i) => !seen.has(key(i)) && seen.add(key(i)));
}

export async function search(deezer: Deezer, input: string, limit = 10): Promise<SearchResult> {
  const start = performance.now();
  const q = input.slice(0, 200).replace(/\s+/g, ' ').trim();
  // Straight quotes and colons are Deezer search syntax, so they are not passed on.
  const plain = q.replace(/[":]/g, ' ').trim();
  if (!plain) return { top: null, artists: [], albums: [], songs: [], partial: false, tookMs: 0 };
  const words = fold(q).split(' ');

  const settled = await Promise.allSettled([deezer.artists(plain), deezer.albums(plain), deezer.tracks(plain)]);
  for (const s of settled) if (s.status === 'rejected' && !(s.reason instanceof BusyError)) throw s.reason;
  if (settled.every((s) => s.status === 'rejected')) throw new BusyError('Deezer is busy');
  const [a, b, c] = settled;

  const matched = new Map<SearchItem, number>();
  const keep = (item: SearchItem, text: number) => { matched.set(item, text); return item; };
  const artists = (a.status === 'fulfilled' ? a.value : []).map((r): SearchItem => {
    const text = textScore(words, { title: r.name, artist: '' });
    return keep({
      kind: 'artist', id: r.id, title: r.name, artist: '', artistId: r.id, albumId: null, albumTitle: '', type: 'Artist', preview: false,
      image: artworkPath(r.picture_medium), score: text ** 2 * (0.25 + 0.75 * Math.min(1, Math.log1p(r.nb_fan) / MOST_FANS)),
    }, text);
  });
  // Deezer already orders albums by relevance, and gives no popularity for them.
  const albums = (b.status === 'fulfilled' ? b.value : []).map((r, i): SearchItem => {
    const text = textScore(words, { title: mainTitle(r.title), artist: r.artist.name });
    return keep({
      kind: 'album', id: r.id, title: r.title, artist: r.artist.name, artistId: r.artist.id, albumId: r.id, albumTitle: r.title,
      type: r.record_type, preview: false, image: artworkPath(r.cover_medium), score: text ** 1.2 * (0.9 / (1 + 0.1 * i)) * (r.record_type === 'single' ? 0.8 : 1),
    }, text);
  });
  const songs = (c.status === 'fulfilled' ? c.value : []).map((r, i): SearchItem => {
    const text = textScore(words, { title: mainTitle(r.title), artist: r.artist.name });
    return keep({
      kind: 'song', id: r.id, title: r.title, artist: r.artist.name, artistId: r.artist.id, albumId: r.album.id, albumTitle: r.album.title,
      type: 'song', preview: !!r.preview, image: artworkPath(r.album.cover_medium), score: text ** 2 * (0.55 + 0.35 * Math.min(1, r.rank / 1_000_000) - 0.005 * i),
    }, text);
  });
  const byName = (i: SearchItem) => `${fold(mainTitle(i.title))}|${fold(i.artist)}`;
  const result = { artists: unique(artists, (i) => String(i.id)), albums: unique(albums, byName), songs: unique(songs, byName) };
  const top = [result.artists[0], result.albums[0], result.songs[0]].filter((i) => !!i).sort((x, y) => y.score - x.score)[0] ?? null;
  // Deezer pads its answers with loosely related items. Drop those that match far worse than the best one.
  const bestText = Math.max(0, ...matched.values());
  // Deezer often lists such artists under a Latin name, which cannot be compared letter by letter.
  const otherScript = /[^\u0000-\u024f]/.test(words.join(''));
  const relevant = (items: SearchItem[]) => items.filter((i) => otherScript || matched.get(i)! >= 0.4 * bestText).slice(0, limit);
  return {
    top, artists: relevant(result.artists), albums: relevant(result.albums), songs: relevant(result.songs),
    partial: settled.some((s) => s.status === 'rejected'), tookMs: performance.now() - start,
  };
}
