import { fold } from '../../../../packages/shared/src/fold.ts';
import type { LidarrAlbum } from '../lidarr/client.ts';
import { withoutEdition } from '../metadata/match.ts';
import type { RequestStatus } from './store.ts';

/** What someone browsing needs to know. Null means it can be requested. */
export type ItemStatus = 'available' | 'partial' | 'downloading' | 'requested' | 'pending' | null;

export function albumState(a: Pick<LidarrAlbum, 'statistics' | 'monitored'>): 'available' | 'partial' | 'requested' | null {
  const s = a.statistics;
  if (s && s.trackFileCount > 0) return s.percentOfTracks >= 100 ? 'available' : 'partial';
  return a.monitored ? 'requested' : null;
}
export const requestState = (s: RequestStatus | undefined): ItemStatus =>
  !s || s === 'declined' || s === 'failed' ? null : s === 'approved' || s === 'needs_match' || s === 'sent' ? 'requested' : s;

/** A copy of what Lidarr has, looked up by name because search results have no MusicBrainz ID. */
export function createLibrary() {
  let byName = new Map<string, 'available' | 'partial' | 'requested'>();
  const key = (title: string, artist: string) => `${fold(withoutEdition(title))}|${fold(artist)}`;
  return {
    load(albums: LidarrAlbum[]) {
      const next: typeof byName = new Map();
      for (const a of albums) {
        const state = albumState(a);
        if (state && a.artist) next.set(key(a.title, a.artist.artistName), state);
      }
      byName = next;
    },
    find: (title: string, artist: string) => byName.get(key(title, artist)) ?? null,
  };
}
export type Library = ReturnType<typeof createLibrary>;
