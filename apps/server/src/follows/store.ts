import { fold } from '../../../../packages/shared/src/fold.ts';
import { artworkPath } from '../artwork.ts';
import { transaction, type Db } from '../db.ts';
import type { DiscoverAlbum, DiscoverArtist } from '../discover/discover.ts';
import type { DeezerArtistAlbum } from '../metadata/deezer.ts';
import { withoutEdition } from '../metadata/match.ts';

const DAY = 86_400_000;
const KEEP = 60 * DAY;
export const MOST_FOLLOWED = 500;

export type News = DiscoverAlbum & { foundAt: number; isNew: boolean };
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);

export function createFollows(db: Db, now: () => number = Date.now) {
  const store = {
    list: (userId: number): DiscoverArtist[] => db.prepare('SELECT artist_id, name, image FROM follow WHERE user_id=? ORDER BY name COLLATE NOCASE').all(userId)
      .map((r) => ({ id: r.artist_id as number, name: r.name as string, image: r.image as string })),

    /** `albums` is what the artist has today. None of it is news to this person. Returns false when the list is full. */
    follow(userId: number, artist: DiscoverArtist, albums: DeezerArtistAlbum[]): boolean {
      return transaction(db, () => {
        const has = db.prepare('SELECT 1 FROM follow WHERE user_id=? AND artist_id=?').get(userId, artist.id);
        if (has) return true;
        if ((db.prepare('SELECT count(*) AS n FROM follow WHERE user_id=?').get(userId)!.n as number) >= MOST_FOLLOWED) return false;
        store.record(artist.id, albums);
        db.prepare('INSERT INTO follow VALUES(?,?,?,?,?)').run(userId, artist.id, artist.name, artist.image, now());
        db.prepare('INSERT INTO followed_artist VALUES(?,?) ON CONFLICT DO UPDATE SET next_check_at=excluded.next_check_at').run(artist.id, now() + DAY);
        return true;
      });
    },
    unfollow: (userId: number, artistId: number) => { db.prepare('DELETE FROM follow WHERE user_id=? AND artist_id=?').run(userId, artistId); },

    /** Saves recent albums and EPs that are out. One that is known already keeps the time it was first found. */
    record(artistId: number, albums: DeezerArtistAlbum[]) {
      const add = db.prepare('INSERT OR IGNORE INTO artist_release VALUES(?,?,?,?,?,?,?)');
      for (const a of albums) {
        if (!['album', 'ep'].includes(a.record_type) || a.release_date > dayOf(now()) || a.release_date < dayOf(now() - KEEP)) continue;
        add.run(artistId, a.id, a.title, a.record_type, artworkPath(a.cover_medium), a.release_date, now());
      }
    },
    /** Followed artists whose turn it is. */
    due: (limit: number): number[] => db.prepare('SELECT artist_id FROM followed_artist a WHERE next_check_at<=? AND EXISTS(SELECT 1 FROM follow f WHERE f.artist_id=a.artist_id) ORDER BY next_check_at LIMIT ?')
      .all(now(), limit).map((r) => r.artist_id as number),
    checkAgain: (artistId: number, inMs: number) => { db.prepare('UPDATE followed_artist SET next_check_at=? WHERE artist_id=?').run(now() + inMs, artistId); },

    /** What came out after this person followed each artist, newest first. */
    news(userId: number): News[] {
      const seen = db.prepare('SELECT news_seen_at AS t FROM user WHERE id=?').get(userId)?.t as number | undefined;
      const known = new Set<string | number>();
      return db.prepare(`SELECT r.*, f.name FROM follow f JOIN artist_release r ON r.artist_id=f.artist_id
        WHERE f.user_id=? AND r.found_at>f.since AND r.found_at>? AND r.date>=date(f.since/1000,'unixepoch') ORDER BY r.found_at, r.album_id`).all(userId, now() - KEEP)
        // One album can be listed in several editions, or under two followed artists.
        .filter((r) => { const name = `${r.artist_id}|${fold(withoutEdition(r.title as string))}`; const first = !known.has(name) && !known.has(r.album_id as number); known.add(name).add(r.album_id as number); return first; })
        .map((r) => ({ id: r.album_id as number, title: r.title as string, artist: r.name as string, type: r.type as string, image: r.image as string, date: r.date as string, foundAt: r.found_at as number, isNew: (r.found_at as number) > (seen ?? 0) }))
        .sort((a, b) => b.date.localeCompare(a.date) || b.foundAt - a.foundAt).map(({ date: _, ...a }) => a);
    },
    /** Everything found up to `until` has been looked at. */
    seen: (userId: number, until: number) => { db.prepare('UPDATE user SET news_seen_at=max(news_seen_at, ?) WHERE id=?').run(Math.min(until, now()), userId); },
    tidy() {
      // A day longer than news lasts, so nothing is found a second time.
      db.prepare('DELETE FROM artist_release WHERE found_at<? OR NOT EXISTS(SELECT 1 FROM follow f WHERE f.artist_id=artist_release.artist_id)').run(now() - KEEP - DAY);
      db.prepare('DELETE FROM followed_artist WHERE NOT EXISTS(SELECT 1 FROM follow f WHERE f.artist_id=followed_artist.artist_id)').run();
    },
  };
  return store;
}
export type Follows = ReturnType<typeof createFollows>;
