import { fold } from '../../../../packages/shared/src/fold.ts';
import { textScore } from '../search/rank.ts';
import type { Deezer } from './deezer.ts';
import { BusyError } from './limit.ts';
import type { AlbumMatch, MusicBrainz } from './musicbrainz.ts';

export type MatchResult =
  | { status: 'matched'; album: AlbumMatch; by: 'barcode' | 'name' }
  | { status: 'not_found' }
  /** Not an answer yet. The caller should try again later. */
  | { status: 'busy' };

const EDITION = /\s*[([][^()[\]]*\b(?:deluxe|remaster(?:ed)?|edition|expanded|explicit|anniversary|bonus|reissue|special|version originale|mono|stereo)\b[^()[\]]*[)\]]/gi;
/** "In Rainbows (Deluxe Edition)" and "In Rainbows" are the same album in Lidarr. */
export const withoutEdition = (title: string) => title.replace(EDITION, '').trim() || title;

const similar = (a: string, b: string) => textScore(fold(a).split(' '), { title: b, artist: '' });
const sameArtist = (a: string, b: string) => fold(a) === fold(b) || fold(b).includes(fold(a)) || similar(a, b) > 0.85;

/** Finds the MusicBrainz album that Lidarr needs for an album picked from Deezer. */
export async function matchAlbum(deezer: Deezer, mb: MusicBrainz, deezerId: number): Promise<MatchResult> {
  try {
    const album = await deezer.album(deezerId);
    const title = withoutEdition(album.title);
    const barcode = (await mb.byBarcode(album.upc)).find((m) => sameArtist(album.artist.name, m.artist) || similar(title, m.title) > 0.85);
    if (barcode) return { status: 'matched', album: barcode, by: 'barcode' };

    const wanted = album.record_type === 'single' ? 'Single' : album.record_type === 'ep' ? 'EP' : 'Album';
    const best = (await mb.byName(title, album.artist.name))
      .filter((m) => sameArtist(album.artist.name, m.artist))
      .map((m) => ({ m, s: similar(title, m.title) - (m.type === wanted ? 0 : 0.05) - (m.secondary.length ? 0.1 : 0) }))
      .sort((a, b) => b.s - a.s)[0];
    // A wrong download is worse than asking, so a weak match counts as none.
    return best && best.s >= 0.8 ? { status: 'matched', album: best.m, by: 'name' } : { status: 'not_found' };
  } catch (e) {
    if (e instanceof BusyError) return { status: 'busy' };
    throw e;
  }
}
