import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { fold } from '../../../../packages/shared/src/fold.ts';
import type { Spend } from '../app.ts';
import type {} from '../auth/routes.ts';
import type { Deezer } from '../metadata/deezer.ts';
import type { Genres } from './genres.ts';
import type { Suggested, SuggestionsFor } from './suggestions.ts';
import { requestState, type ItemStatus, type Library } from '../requests/library.ts';
import type { Requests } from '../requests/store.ts';
import { findOnDeezer, GENRES, toAlbum, toArtist, type DiscoverAlbum, type DiscoverArtist, type FreshReleases } from './discover.ts';

type With<T> = T & { status: ItemStatus };
export interface DiscoverData { albums: With<DiscoverAlbum>[]; artists: With<DiscoverArtist>[] }
/** `credit` is set when the choice of artists comes from MusicBrainz. */
export interface GenreData extends DiscoverData { name: string; credit: boolean }
/** Null when this person has not requested anything yet. */
export type ForYouData = { albums: With<Suggested<DiscoverAlbum>>[]; artists: With<Suggested<DiscoverArtist>>[]; basedOn: string[]; updating: boolean } | null;
const Id = z.object({ id: z.coerce.number().int() });

/** Adds what is already owned or requested. */
export const albumStatuses = (requests: Requests, library: Library) => <T extends DiscoverAlbum>(albums: T[]): With<T>[] => {
  const open = requests.openStatuses('album');
  return albums.map((a) => ({ ...a, status: requestState(open.get(a.id)) ?? library.find(a.title, a.artist) }));
};

export function registerDiscover(app: FastifyInstance, { deezer, requests, library, fresh, genres, suggestions, spend }: { deezer: Deezer; requests: Requests; library: Library; fresh: FreshReleases; genres: Genres; suggestions: SuggestionsFor; spend: Spend }) {
  const albumsWithStatus = albumStatuses(requests, library);
  const artistsWithStatus = <T extends DiscoverArtist>(artists: T[]) => {
    const open = requests.openStatuses('artist');
    return artists.map((a) => ({ ...a, status: requestState(open.get(a.id)) }));
  };
  async function charts(genre: number, count: number): Promise<DiscoverData> {
    const [albums, artists] = await Promise.all([deezer.chartAlbums(genre, count), deezer.chartArtists(genre, count)]);
    return { albums: albumsWithStatus(albums.map(toAlbum)), artists: artistsWithStatus(artists.map(toArtist)) };
  }
  app.get('/api/discover', { preHandler: spend(2) }, async () => ({ ...(await charts(0, 20)), genres: GENRES }));
  /** Apart from the artist page itself, which works without it. */
  app.get('/api/artists/:id/similar', { preHandler: spend(1) }, async (req, reply) => {
    const p = Id.safeParse(req.params);
    if (!p.success || p.data.id < 1) return reply.code(404).send({ error: 'That artist does not exist.' });
    return { artists: artistsWithStatus((await deezer.related(p.data.id)).map(toArtist)) };
  });
  /** Made from this person's own requests, and never shown to anyone else. */
  app.get('/api/discover/for-you', { preHandler: spend(4) }, async (req, reply) => {
    const { id } = req.session!.user;
    const s = await suggestions(id);
    if (!s) return reply.send({ suggestions: null });
    const asked = new Set(requests.taste(id).map((t) => fold(t.artist)));
    // Anything requested since the list was made is no longer a suggestion.
    const fresh = <T extends { status: ItemStatus }>(items: T[], artist: (i: T) => string) => items.filter((i) => !i.status && !asked.has(fold(artist(i))));
    return { suggestions: { ...s, albums: fresh(albumsWithStatus(s.albums), (a) => a.artist), artists: fresh(artistsWithStatus(s.artists), (a) => a.name) } satisfies ForYouData };
  });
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
