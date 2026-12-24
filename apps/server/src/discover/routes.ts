import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Spend } from '../app.ts';
import type {} from '../auth/routes.ts';
import type { Deezer } from '../metadata/deezer.ts';
import type { Genres } from './genres.ts';
import { requestState, type ItemStatus, type Library } from '../requests/library.ts';
import type { Requests } from '../requests/store.ts';
import { findOnDeezer, GENRES, toAlbum, toArtist, type DiscoverAlbum, type DiscoverArtist, type FreshReleases } from './discover.ts';

type With<T> = T & { status: ItemStatus };
export interface DiscoverData { albums: With<DiscoverAlbum>[]; artists: With<DiscoverArtist>[] }
/** `credit` is set when the choice of artists comes from MusicBrainz. */
export interface GenreData extends DiscoverData { name: string; credit: boolean }
const Id = z.object({ id: z.coerce.number().int() });

export function registerDiscover(app: FastifyInstance, { deezer, requests, library, fresh, genres, spend }: { deezer: Deezer; requests: Requests; library: Library; fresh: FreshReleases; genres: Genres; spend: Spend }) {
  const albumsWithStatus = (albums: DiscoverAlbum[]) => {
    const open = requests.openStatuses('album');
    return albums.map((a) => ({ ...a, status: requestState(open.get(a.id)) ?? library.find(a.title, a.artist) }));
  };
  const artistsWithStatus = (artists: DiscoverArtist[]) => {
    const open = requests.openStatuses('artist');
    return artists.map((a) => ({ ...a, status: requestState(open.get(a.id)) }));
  };
  async function charts(genre: number, count: number): Promise<DiscoverData> {
    const [albums, artists] = await Promise.all([deezer.chartAlbums(genre, count), deezer.chartArtists(genre, count)]);
    return { albums: albumsWithStatus(albums.map(toAlbum)), artists: artistsWithStatus(artists.map(toArtist)) };
  }
  app.get('/api/discover', { preHandler: spend(2) }, async () => ({ ...(await charts(0, 20)), genres: GENRES }));
  app.get('/api/discover/new', async () => ({ albums: albumsWithStatus(await findOnDeezer(deezer, await fresh())) }));
  app.get('/api/discover/genre-names/:name', { preHandler: spend(6) }, async (req, reply) => {
    const p = z.object({ name: z.string().max(100) }).safeParse(req.params);
    const found = p.success ? await genres.open(p.data.name) : null;
    if (!found) return reply.code(404).send({ error: 'That genre does not exist.' });
    return { name: found.name, credit: true, artists: artistsWithStatus(found.artists), albums: albumsWithStatus(found.albums) } satisfies GenreData;
  });
  app.get('/api/discover/genres/:id', { preHandler: spend(2) }, async (req, reply) => {
    const p = Id.safeParse(req.params);
    const genre = p.success ? GENRES.find((g) => g.id === p.data.id) : undefined;
    if (!genre) return reply.code(404).send({ error: 'That genre does not exist.' });
    return { name: genre.name, credit: false, ...(await charts(genre.id, 48)) } satisfies GenreData;
  });
}
