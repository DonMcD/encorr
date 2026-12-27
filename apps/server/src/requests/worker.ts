import { fold } from '../../../../packages/shared/src/fold.ts';
import { LidarrError, type AddOptions, type Lidarr } from '../lidarr/client.ts';
import { problemsWith, type LidarrSettings } from '../lidarr/settings.ts';
import type { Deezer } from '../metadata/deezer.ts';
import type { Notifier } from '../notifications/notify.ts';
import type { People } from '../people/store.ts';
import { matchAlbum, matchArtist } from '../metadata/match.ts';
import type { AlbumFinder } from '../metadata/musicbrainz.ts';
import { albumState, type Library } from './library.ts';
import type { MusicRequest, Requests } from './store.ts';

const MINUTE = 60_000;
const GIVE_UP_AFTER = 7 * 24 * 60 * MINUTE;
const SETTLE = 10 * MINUTE;

export interface WorkerOptions {
  requests: Requests; settings: LidarrSettings; library: Library; deezer: Deezer; musicBrainz: AlbumFinder;
  people: Pick<People, 'options'>; notifier: Pick<Notifier, 'add' | 'flush'>; now?: () => number;
}

export function createWorker({ requests, settings, library, deezer, musicBrainz, people, notifier, now = Date.now }: WorkerOptions) {
  /** Saves a new status and tells people about the ones that matter. */
  function become(r: MusicRequest, status: MusicRequest['status'], c: Parameters<Requests['update']>[1] = {}) {
    requests.update(r.id, { ...c, status });
    const event = status === 'available' ? 'available' : status === 'needs_match' || status === 'failed' ? 'problem' : null;
    const saved = event && requests.get(r.id);
    if (saved) { notifier.add(event, saved); void notifier.flush(); }
  }
  /** Waits longer after every failure, and gives up after a week. */
  function later(r: MusicRequest, note: string) {
    if (now() - r.createdAt > GIVE_UP_AFTER) return become(r, 'failed', { note: `Gave up after a week. ${note}` });
    requests.update(r.id, { note, attempts: r.attempts + 1, nextTryAt: now() + Math.min(MINUTE * 2 ** r.attempts, 60 * MINUTE) });
  }
  /** Waits for an admin to fix something, which does not count as a failure. */
  const hold = (r: MusicRequest, note: string) => requests.update(r.id, { note, nextTryAt: now() + 5 * MINUTE });

  async function addOptions(r: MusicRequest, lidarr: Lidarr): Promise<AddOptions & { searchOnAdd: boolean } | string> {
    const { defaults } = settings.get()!;
    const chosen = { ...defaults, ...people.options(r.requestedBy[0]?.id), ...r.options };
    const problems = problemsWith(chosen, await settings.options(MINUTE));
    if (problems.length) return `${problems.join(' ')} An admin needs to choose another under Server → Lidarr.`;
    const tagIds = [...chosen.tagIds];
    const name = fold(r.requestedBy[0]?.name ?? '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (defaults.tagRequester && name) tagIds.push(await lidarr.tagId(`encorr-${name}`));
    return { ...chosen, tagIds: [...new Set(tagIds)] };
  }

  async function findMbid(r: MusicRequest, lidarr: Lidarr): Promise<{ mbid: string; artistMbid: string } | null> {
    if (r.mbid && r.artistMbid) return { mbid: r.mbid, artistMbid: r.artistMbid };
    if (r.kind === 'artist') {
      const m = await matchArtist(deezer, musicBrainz, r.deezerId, lidarr.lookup);
      if (m.status === 'busy') { later(r, 'Finding this artist. MusicBrainz is busy, so Encorr will try again.'); return null; }
      if (m.status !== 'matched') { become(r, 'needs_match', { note: 'Encorr could not find this artist in MusicBrainz.' }); return null; }
      requests.update(r.id, { mbid: m.mbid, artistMbid: m.mbid });
      return { mbid: m.mbid, artistMbid: m.mbid };
    }
    const m = await matchAlbum(deezer, musicBrainz, r.deezerId, lidarr.lookup);
    if (m.status === 'busy') { later(r, 'Finding this album. MusicBrainz is busy, so Encorr will try again.'); return null; }
    if (m.status === 'not_found') { become(r, 'needs_match', { note: 'Encorr could not find this album in MusicBrainz.' }); return null; }
    requests.update(r.id, { mbid: m.album.mbid, artistMbid: m.album.artistMbid, title: m.album.title, artist: m.album.artist });
    return m.album;
  }

  async function sendAlbum(mbid: string, artistMbid: string, lidarr: Lidarr, add: AddOptions) {
    const artist = (await lidarr.artists()).find((a) => a.foreignArtistId === artistMbid);
    let album = await lidarr.albumByMbid(mbid);
    if (artist && !artist.monitored) {
      // Lidarr ignores every album of a switched-off artist. Switching the artist on would wake
      // all of them, so the others are switched off first.
      const others = (await lidarr.albumsOf(artist.id)).filter((a) => a.monitored && a.foreignAlbumId !== mbid);
      await lidarr.monitorAlbums(others.map((a) => a.id), false);
      await lidarr.updateArtist(artist, { monitored: true, monitorNewItems: 'none' });
    }
    if (!album) {
      try {
        await lidarr.addAlbum(mbid, artistMbid, add);
      } catch (e) {
        // It may have been added in the meantime, by a person or by an earlier try that was cut off.
        album = await lidarr.albumByMbid(mbid);
        if (!album) throw e;
      }
    }
    if (album && !album.monitored) await lidarr.monitorAlbums([album.id], true);
  }

  async function sendArtist(r: MusicRequest, mbid: string, lidarr: Lidarr, add: AddOptions & { searchOnAdd: boolean }) {
    const existing = (await lidarr.artists()).find((a) => a.foreignArtistId === mbid);
    const monitorNewItems = add.monitorNewItems === 'none' ? 'new' : add.monitorNewItems;
    if (!existing) return lidarr.addArtist(mbid, r.title, r.monitor === 'all' ? 'all' : 'future', add.searchOnAdd, { ...add, monitorNewItems });
    const albums = await lidarr.albumsOf(existing.id);
    if (r.monitor === 'all') await lidarr.monitorAlbums(albums.filter((a) => !a.monitored).map((a) => a.id), true);
    else if (!existing.monitored) await lidarr.monitorAlbums(albums.filter((a) => a.monitored).map((a) => a.id), false);
    await lidarr.updateArtist(existing, { monitored: true, monitorNewItems });
    if (r.monitor === 'all' && add.searchOnAdd) await lidarr.searchArtist(existing.id);
  }

  async function send(r: MusicRequest) {
    const lidarr = settings.client();
    if (!lidarr) return hold(r, 'Waiting for an admin to connect Lidarr.');
    try {
      const found = await findMbid(r, lidarr);
      if (!found) return;
      const add = await addOptions(r, lidarr);
      if (typeof add === 'string') return hold(r, add);
      if (r.kind === 'album') await sendAlbum(found.mbid, found.artistMbid, lidarr, add);
      else await sendArtist(r, found.mbid, lidarr, add);
      const following = r.kind === 'artist' && r.monitor === 'future';
      requests.update(r.id, { status: following ? 'available' : 'sent', note: following ? 'New releases will be added.' : '', sentAt: now(), attempts: 0 });
    } catch (e) {
      if (!(e instanceof LidarrError)) console.error(e);
      later(r, `Waiting for Lidarr. ${e instanceof LidarrError ? e.message : 'Something went wrong.'}`);
    }
  }

  async function check(r: MusicRequest, lidarr: Lidarr, queue: Awaited<ReturnType<Lidarr['queue']>>) {
    const settling = now() - (r.sentAt ?? 0) < SETTLE;
    const gone = () => { if (!settling) become(r, 'failed', { note: 'This was removed from Lidarr.' }); };
    if (r.kind === 'artist') {
      const artist = (await lidarr.artists()).find((a) => a.foreignArtistId === r.mbid);
      if (!artist) return gone();
      const s = artist.statistics;
      const status = s && s.trackFileCount > 0 && s.percentOfTracks >= 100 ? 'available' : queue.artists.has(artist.id) ? 'downloading' : s && s.trackFileCount > 0 ? 'partial' : 'sent';
      if (status !== r.status) become(r, status);
      return;
    }
    const album = await lidarr.albumByMbid(r.mbid!);
    if (!album) return gone();
    // Lidarr can lose the setting while it first loads an artist. Later on, a person may have switched it off on purpose.
    if (!album.monitored && settling) await lidarr.monitorAlbums([album.id], true);
    const state = albumState(album);
    if (!r.searched && state !== 'available' && album.statistics && album.statistics.totalTrackCount > 0) {
      if (settings.get()!.defaults.searchOnAdd) await lidarr.searchAlbum(album.id);
      requests.update(r.id, { searched: true });
    }
    const status = state === 'available' ? 'available' : queue.albums.has(album.id) ? 'downloading' : state === 'partial' ? 'partial' : 'sent';
    if (status !== r.status) become(r, status);
  }

  /** Runs `work` alone: a slow round is never joined by a second one. */
  function alone(work: () => Promise<void>) {
    let running: Promise<void> | null = null;
    return () => (running ??= work().catch((e) => { if (!(e instanceof LidarrError)) console.error(e); }).finally(() => { running = null; }));
  }
  const sendDue = alone(async () => { for (const r of requests.due()) await send(r); });
  const checkActive = alone(async () => {
    const active = requests.active();
    const lidarr = settings.client();
    if (!active.length || !lidarr) return;
    const queue = await lidarr.queue();
    for (const r of active) await check(r, lidarr, queue);
  });
  const scanLibrary = alone(async () => {
    const lidarr = settings.client();
    if (!lidarr) return;
    const albums = await lidarr.albums();
    library.load(albums);
    const known = new Set(albums.map((a) => a.foreignAlbumId));
    // Quiet, because nobody is waiting for these. Clearing out Lidarr would otherwise send hundreds of messages.
    for (const r of requests.finished()) {
      if (r.kind === 'album' && !known.has(r.mbid!)) requests.update(r.id, { status: 'failed', note: 'This was removed from Lidarr.' });
    }
  });

  let timers: NodeJS.Timeout[] = [];
  return {
    sendDue, checkActive, scanLibrary,
    start() {
      void scanLibrary();
      timers = [setInterval(sendDue, 5_000), setInterval(checkActive, 30_000), setInterval(scanLibrary, 15 * MINUTE), setInterval(() => { if (settings.get()) settings.options(0).catch(() => {}); }, 60 * MINUTE)];
    },
    stop() { timers.forEach(clearInterval); },
  };
}
export type Worker = ReturnType<typeof createWorker>;
