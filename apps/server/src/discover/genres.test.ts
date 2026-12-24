import { expect, test, vi } from 'vitest';
import { BusyError } from '../metadata/limit.ts';
import type { TaggedArtist } from '../metadata/musicbrainz.ts';
import { fakeDeezer, testApp } from '../testing.ts';
import { createGenres } from './genres.ts';

const NAMES = ['shoegaze', 'hip hop', 'jazz', 'jazz fusion', 'free jazz', 'bossa nova', 'black metal', 'r&b'];
const artist = (id: string, name: string, votes: number, topVotes = votes): TaggedArtist => ({ id, name, votes, topVotes });
function setup(tagged: TaggedArtist[], listeners: Record<string, number> | null) {
  const looked: string[] = [];
  const deezer = fakeDeezer({ artists: async (q: string) => { looked.push(q); return q === 'Missing' ? [] : [{ id: 100 + looked.length, name: q, nb_fan: 1 }, { id: 1, name: `${q} Tribute`, nb_fan: 99 }]; } });
  const genres = createGenres({
    musicBrainz: { genres: async () => NAMES, artistsTagged: async () => tagged }, deezer,
    fetch: async () => (listeners ? Response.json(Object.entries(listeners).map(([artist_mbid, total_user_count]) => ({ artist_mbid, total_user_count }))) : new Response('<html>')),
  });
  return { genres, looked };
}

test('typing a genre finds it, however it is written', async () => {
  const { genres } = setup([], {});
  expect(genres.find('jazz').map((g) => g.id)).toEqual([129]);
  await genres.load();
  const names = (q: string) => genres.find(q).map((g) => g.name);
  expect(names('jazz')).toEqual(['Jazz', 'Jazz fusion', 'Free jazz']);
  // Deezer's own version of a genre is not listed twice.
  expect(genres.find('Hip Hop')).toEqual([{ id: 116, name: 'Hip-hop' }]);
  for (const q of ['shoeg', 'Shoegaze music', 'shoegaze albums', 'shoegase']) expect(names(q), q).toEqual(['Shoegaze']);
  for (const q of ['', 'j', 'radiohead', 'azz']) expect(names(q), q).toEqual([]);
});

test('artists known for the genre come before famous ones that only touch it', async () => {
  const { genres, looked } = setup([artist('n', 'Nirvana', 1, 30), artist('s', 'Slowdive', 26), artist('m', 'Missing', 9), artist('z', 'Nobody Voted', 0, 1), artist('r', 'Ride', 10)], { n: 900_000, s: 90_000, r: 30_000, m: 5, z: 1 });
  const page = (await genres.open('Shoegaze'))!;
  expect(looked).toEqual(['Slowdive', 'Ride', 'Missing', 'Nirvana']);
  expect(page.name).toBe('Shoegaze');
  expect(page.artists.map((a) => a.name)).toEqual(['Slowdive', 'Ride', 'Nirvana']);
  expect(page.albums[0]).toMatchObject({ title: 'In Rainbows', artist: 'Slowdive' });
  expect(await genres.open('not a genre')).toBeNull();
});

test('a shared first word is not the same artist, and editions of one album count once', async () => {
  const album = (id: number, title: string, fans: number) => ({ id, title, record_type: 'album', fans, release_date: '' });
  const deezer = fakeDeezer({ artists: async () => [{ id: 1, name: 'Alex Warren', nb_fan: 99 }, { id: 3, name: 'Alex G', nb_fan: 50 }, { id: 2, name: 'The Alex', nb_fan: 1 }], artistAlbums: async () => [album(1, 'One (Deluxe Edition)', 5), album(2, 'One', 9), album(3, 'Two', 1)] });
  const genres = createGenres({ musicBrainz: { genres: async () => NAMES, artistsTagged: async () => [artist('a', 'ALEX', 5)] }, deezer, fetch: async () => Response.json([]) });
  const page = (await genres.open('shoegaze'))!;
  expect(page.artists.map((a) => a.name)).toEqual(['The Alex']);
  expect(page.albums.map((a) => a.title)).toEqual(['One', 'Two']);
});

test('still works when listener numbers are missing', async () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { genres } = setup([artist('a', 'Few', 2), artist('b', 'Many', 20)], null);
  expect((await genres.open('shoegaze'))!.artists.map((a) => a.name)).toEqual(['Many', 'Few']);
  quiet.mockRestore();
});

test('search offers genres, and their pages show what is already requested', async () => {
  const t = await testApp({ deezer: fakeDeezer({ artists: async () => [{ id: 9, name: 'Radiohead', nb_fan: 5 }] }) });
  await t.addUser('a@x.io');
  const headers = await t.as('a@x.io');
  const get = (url: string) => t.app.inject({ url, headers });
  await t.app.inject({ method: 'POST', url: '/api/requests', headers, payload: { kind: 'album', id: 2 } });
  const page = (await get('/api/discover/genre-names/shoegaze')).json();
  expect(page).toMatchObject({ name: 'Shoegaze', credit: true, artists: [{ id: 9, status: null }], albums: [{ id: 1, status: null }, { id: 2, status: 'pending' }] });
  expect((await get('/api/search?q=shoegaze')).json().genres).toEqual([{ id: 'shoegaze', name: 'Shoegaze' }]);
  expect((await get('/api/discover/genre-names/nope')).statusCode).toBe(404);
});

test('a list that could not be loaded is asked for again soon, and is not mistaken for a missing genre', async () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
  let t = 1;
  let busy = true;
  const genres = createGenres({ musicBrainz: { genres: async () => { if (busy) throw new BusyError('503'); return NAMES; }, artistsTagged: async () => [] }, deezer: fakeDeezer(), now: () => t });
  await expect(genres.open('shoegaze')).rejects.toThrow(BusyError);
  expect(genres.find('rock').map((g) => g.name)).toEqual(['Rock']);
  busy = false;
  t += 30_000;
  expect(await genres.open('shoegaze')).toMatchObject({ artists: [], albums: [] });
  quiet.mockRestore();
});
