import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { artworkPath } from '../artwork.ts';
import type {} from '../auth/routes.ts';
import type { Store } from '../auth/store.ts';
import { createThrottle } from '../auth/throttle.ts';
import { LidarrError } from '../lidarr/client.ts';
import { Overrides, type LidarrSettings } from '../lidarr/settings.ts';
import type { Deezer } from '../metadata/deezer.ts';
import type { SearchResult } from '../search/search.ts';
import { requestState, type ItemStatus, type Library } from './library.ts';
import type { MusicRequest, Requests } from './store.ts';

const Id = z.object({ id: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER) });
const Create = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('album'), id: Id.shape.id, options: Overrides.default({}) }),
  z.object({ kind: z.literal('artist'), id: Id.shape.id, monitor: z.enum(['all', 'future']), options: Overrides.default({}) }),
]);
const List = z.object({ before: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(50).default(20) });
const MBID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
const Match = z.object({ link: z.string().max(500) });

export interface AlbumCard { id: number; title: string; type: string; year: string; image: string; status: ItemStatus }
export interface AlbumPageData {
  id: number; title: string; artist: string; artistId: number; type: string; date: string; image: string; status: ItemStatus; request: RequestView | null;
  tracks: { id: number; title: string; seconds: number }[];
}
export interface ArtistPageData { id: number; name: string; image: string; status: ItemStatus; request: RequestView | null; albums: AlbumCard[] }
/** Folder and profile choices are left out: people see what they asked for, not how the server is set up. */
export type RequestView = Pick<MusicRequest, 'id' | 'kind' | 'status' | 'deezerId' | 'title' | 'artist' | 'image' | 'monitor' | 'note' | 'createdAt'> & { requestedBy: string[]; mine: boolean };

export interface RequestRouteOptions { requests: Requests; library: Library; deezer: Deezer; settings: LidarrSettings; store: Store; onChange: () => void }

/** Adds what is already owned or requested to search results. */
export function addStatuses(r: SearchResult, requests: Requests, library: Library) {
  const albums = requests.openStatuses('album');
  const artists = requests.openStatuses('artist');
  const add = <T extends SearchResult['albums'][number]>(i: T) => ({
    ...i,
    status: i.kind === 'artist' ? requestState(artists.get(i.id)) : (requestState(albums.get(i.albumId!)) ?? library.find(i.albumTitle, i.artist)),
  });
  return { ...r, top: r.top && add(r.top), artists: r.artists.map(add), albums: r.albums.map(add), songs: r.songs.map(add) };
}

export function registerRequests(app: FastifyInstance, { requests, library, deezer, settings, store, onChange }: RequestRouteOptions) {
  const canManage = (role: string) => role === 'admin' || role === 'manager';
  const view = (r: MusicRequest, me: { id: number; role: string }): RequestView => ({
    id: r.id, kind: r.kind, status: r.status, deezerId: r.deezerId, title: r.title, artist: r.artist, image: r.image, monitor: r.monitor, createdAt: r.createdAt,
    // Notes can name server problems, which only matter to those who can fix them.
    note: canManage(me.role) || r.status === 'declined' ? r.note : '',
    requestedBy: canManage(me.role) ? r.requestedBy.map((p) => p.name) : [], mine: r.requestedBy.some((p) => p.id === me.id),
  });
  const creations = createThrottle(30, 60_000);

  app.get('/api/albums/:id', async (req, reply) => {
    const p = Id.safeParse(req.params);
    if (!p.success) return reply.code(404).send({ error: 'That album does not exist.' });
    const a = await deezer.album(p.data.id);
    const open = requests.open('album', a.id);
    return {
      id: a.id, title: a.title, artist: a.artist.name, artistId: a.artist.id, type: a.record_type, date: a.release_date, image: artworkPath(a.cover_medium),
      status: requestState(open?.status) ?? library.find(a.title, a.artist.name), request: open && view(open, req.session!.user),
      tracks: a.tracks.data.map((t) => ({ id: t.id, title: t.title, seconds: t.duration })),
    } satisfies AlbumPageData;
  });

  app.get('/api/artists/:id', async (req, reply) => {
    const p = Id.safeParse(req.params);
    if (!p.success) return reply.code(404).send({ error: 'That artist does not exist.' });
    const [artist, albums] = await Promise.all([deezer.artist(p.data.id), deezer.artistAlbums(p.data.id)]);
    const open = requests.open('artist', artist.id);
    const statuses = requests.openStatuses('album');
    return {
      id: artist.id, name: artist.name, image: artworkPath(artist.picture_medium), status: requestState(open?.status), request: open && view(open, req.session!.user),
      albums: albums.sort((a, b) => b.release_date.localeCompare(a.release_date)).map((a) => ({
        id: a.id, title: a.title, type: a.record_type, year: a.release_date.slice(0, 4), image: artworkPath(a.cover_medium),
        status: requestState(statuses.get(a.id)) ?? library.find(a.title, artist.name),
      })),
    } satisfies ArtistPageData;
  });

  app.post('/api/requests', async (req, reply) => {
    const { user } = req.session!;
    const body = Create.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'That request is not valid.' });
    const wait = creations.hit(String(user.id));
    if (wait) return reply.code(429).header('retry-after', wait).send({ error: `You are requesting very quickly. Try again in ${wait} seconds.` });
    const manage = canManage(user.role);
    if (!manage && Object.keys(body.data.options).length) return reply.code(403).send({ error: 'Your account cannot choose these options.' });
    // Names come from Deezer, never from the browser.
    let item: { title: string; artist: string; image: string };
    if (body.data.kind === 'album') {
      const a = await deezer.album(body.data.id);
      if (!requests.open('album', a.id) && library.find(a.title, a.artist.name) === 'available') return reply.code(409).send({ error: 'This album is already available.' });
      item = { title: a.title, artist: a.artist.name, image: artworkPath(a.cover_medium) };
    } else {
      const a = await deezer.artist(body.data.id);
      item = { title: a.name, artist: a.name, image: artworkPath(a.picture_medium) };
    }
    const { request, joined } = requests.create(user.id, {
      kind: body.data.kind, deezerId: body.data.id, ...item, monitor: body.data.kind === 'album' ? 'album' : body.data.monitor, options: body.data.options, approved: manage,
    });
    store.audit('request', req.ip, user.id, { request: request.id, joined });
    onChange();
    return { request: view(request, user), joined };
  });

  app.get('/api/requests', async (req, reply) => {
    const { user } = req.session!;
    const q = List.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: 'That page is not valid.' });
    const rows = requests.list({ ...(canManage(user.role) ? {} : { userId: user.id }), ...(q.data.before ? { before: q.data.before } : {}), limit: q.data.limit + 1 });
    return { requests: rows.slice(0, q.data.limit).map((r) => view(r, user)), next: rows.length > q.data.limit ? rows[q.data.limit - 1]!.id : null };
  });

  app.delete('/api/requests/:id', async (req, reply) => {
    const { user } = req.session!;
    const p = Id.safeParse(req.params);
    const r = p.success ? requests.get(p.data.id) : null;
    const mine = r?.requestedBy.some((x) => x.id === user.id);
    if (!r || (!mine && !canManage(user.role))) return reply.code(404).send({ error: 'That request does not exist.' });
    if (canManage(user.role)) requests.remove(r.id);
    else if (['pending', 'approved', 'needs_match'].includes(r.status)) requests.withdraw(r.id, user.id);
    else return reply.code(409).send({ error: 'This has already been sent, so it cannot be cancelled.' });
    store.audit('request_removed', req.ip, user.id, { request: r.id });
    return { ok: true };
  });

  const manager = { config: { roles: ['admin' as const, 'manager' as const] } };
  app.post('/api/requests/:id/retry', manager, async (req, reply) => {
    const p = Id.safeParse(req.params);
    const r = p.success ? requests.get(p.data.id) : null;
    if (!r) return reply.code(404).send({ error: 'That request does not exist.' });
    if (!['approved', 'needs_match', 'failed'].includes(r.status)) return reply.code(409).send({ error: 'This request does not need another try.' });
    const other = requests.open(r.kind, r.deezerId);
    if (other && other.id !== r.id) return reply.code(409).send({ error: 'There is already a newer request for this.' });
    requests.update(r.id, { status: 'approved', note: '', attempts: 0, nextTryAt: 0, searched: false });
    onChange();
    return { ok: true };
  });

  /** For albums that could not be found: an admin pastes the right MusicBrainz link. */
  app.post('/api/requests/:id/match', manager, async (req, reply) => {
    const p = Id.safeParse(req.params);
    const body = Match.safeParse(req.body);
    const r = p.success ? requests.get(p.data.id) : null;
    if (!r) return reply.code(404).send({ error: 'That request does not exist.' });
    if (r.status !== 'needs_match' || r.kind !== 'album') return reply.code(409).send({ error: 'This request does not need a link.' });
    const mbid = body.success ? MBID.exec(body.data.link.toLowerCase())?.[0] : undefined;
    if (!mbid || (body.data!.link.includes('/') && !body.data!.link.includes('release-group/'))) {
      return reply.code(400).send({ error: 'Paste the address of a MusicBrainz release group. It contains “release-group/”.' });
    }
    try {
      const found = (await settings.client()?.lookup(`lidarr:${mbid}`))?.[0];
      if (!found) return reply.code(422).send({ error: 'Lidarr does not know that album yet. New albums can take a while to appear.' });
      requests.update(r.id, { status: 'approved', mbid: found.mbid, artistMbid: found.artistMbid, title: found.title, artist: found.artist, note: '', attempts: 0, nextTryAt: 0 });
    } catch (e) {
      if (e instanceof LidarrError) return reply.code(422).send({ error: e.message });
      throw e;
    }
    onChange();
    return { ok: true };
  });
}
