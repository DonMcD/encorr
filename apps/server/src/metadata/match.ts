import { fold } from '../../../../packages/shared/src/fold.ts';
import { textScore } from '../search/rank.ts';
import type { Deezer, DeezerAlbumDetail } from './deezer.ts';
import { BusyError, NotFoundError } from './limit.ts';
import type { AlbumMatch, MusicBrainz } from './musicbrainz.ts';

export type MatchResult =
  | { status: 'matched'; album: AlbumMatch; by: 'barcode' | 'name' | 'lidarr' }
  | { status: 'not_found' }
  /** Not an answer yet. The caller should try again later. */
  | { status: 'busy' };

const EDITION = /\s*[([][^()[\]]*\b(?:deluxe|remaster(?:ed)?|edition|expanded|explicit|anniversary|bonus|reissue|special|version originale|mono|stereo)\b[^()[\]]*[)\]]/gi;
/** "In Rainbows (Deluxe Edition)" and "In Rainbows" are the same album in Lidarr. */
export const withoutEdition = (title: string) => title.replace(EDITION, '').trim() || title;

export const similar = (a: string, b: string) => textScore(fold(a).split(' '), { title: b, artist: '' });
export const sameArtist = (a: string, b: string) => fold(a) === fold(b) || fold(b).includes(fold(a)) || similar(a, b) > 0.85;

/** Searches by text. Used as a second source when MusicBrainz is busy or has no answer. */
export type Lookup = (term: string) => Promise<AlbumMatch[]>;

function pickByName(album: DeezerAlbumDetail, found: AlbumMatch[]): AlbumMatch | null {
  const title = withoutEdition(album.title);
  const wanted = album.record_type === 'single' ? 'Single' : album.record_type === 'ep' ? 'EP' : 'Album';
  const best = found
    .filter((m) => sameArtist(album.artist.name, m.artist))
    .map((m) => ({ m, s: similar(title, m.title) - (m.type === wanted ? 0 : 0.05) - (m.secondary.length ? 0.1 : 0) }))
    .sort((a, b) => b.s - a.s)[0];
  // A wrong download is worse than asking, so a weak match counts as none.
  return best && best.s >= 0.8 ? best.m : null;
}

/** Finds the MusicBrainz album that Lidarr needs for an album picked from Deezer. */
export async function matchAlbum(deezer: Deezer, mb: MusicBrainz, deezerId: number, lookup?: Lookup): Promise<MatchResult> {
  let album: DeezerAlbumDetail;
  let busy = false;
  try {
    album = await deezer.album(deezerId);
  } catch (e) {
    if (e instanceof BusyError) return { status: 'busy' };
    if (e instanceof NotFoundError) return { status: 'not_found' };
    throw e;
  }
  const title = withoutEdition(album.title);
  try {
    const barcode = (await mb.byBarcode(album.upc)).find((m) => sameArtist(album.artist.name, m.artist) || similar(title, m.title) > 0.85);
    if (barcode) return { status: 'matched', album: barcode, by: 'barcode' };
    const named = pickByName(album, await mb.byName(title, album.artist.name));
    if (named) return { status: 'matched', album: named, by: 'name' };
  } catch (e) {
    if (!(e instanceof BusyError)) throw e;
    busy = true;
  }
  if (lookup) {
    try {
      const found = pickByName(album, await lookup(`${title} ${album.artist.name}`));
      if (found) return { status: 'matched', album: found, by: 'lidarr' };
    } catch { busy = true; }
  }
  return { status: busy ? 'busy' : 'not_found' };
}

/** Finds an artist through one of their albums, which tells apart artists who share a name. */
export async function matchArtist(deezer: Deezer, mb: MusicBrainz, artistId: number, lookup?: Lookup): Promise<{ status: 'matched'; mbid: string } | { status: 'not_found' | 'busy' }> {
  let busy = false;
  try {
    const [artist, albums] = await Promise.all([deezer.artist(artistId), deezer.artistAlbums(artistId)]);
    const main = albums.sort((a, b) => Number(b.record_type === 'album') - Number(a.record_type === 'album') || b.fans - a.fans).slice(0, 4);
    for (const a of main) {
      const r = await matchAlbum(deezer, mb, a.id, lookup);
      if (r.status === 'matched' && r.album.artistMbid && sameArtist(artist.name, r.album.artist)) return { status: 'matched', mbid: r.album.artistMbid };
      if (r.status === 'busy') { busy = true; break; }
    }
  } catch (e) {
    if (e instanceof BusyError) busy = true;
    else if (!(e instanceof NotFoundError)) throw e;
  }
  return { status: busy ? 'busy' : 'not_found' };
}
