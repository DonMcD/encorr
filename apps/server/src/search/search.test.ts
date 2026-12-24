import { expect, test } from 'vitest';
import type { Deezer } from '../metadata/deezer.ts';
import { BusyError } from '../metadata/limit.ts';
import { distance } from './rank.ts';
import { search } from './search.ts';

const album = (id: number, title: string, artist: string, record_type = 'album') => ({ id, title, record_type, artist: { id: 1, name: artist } });
const fake = (o: Partial<Deezer>) => ({ artists: async () => [], albums: async () => [], tracks: async () => [], ...o }) as unknown as Deezer;

test('distance counts swapped letters once', () => {
  expect(distance('bjrok', 'bjork', 2)).toBe(1);
  expect(distance('abc', 'xyz', 1)).toBe(2);
});
test('a famous artist beats an unknown one with a closer spelling', async () => {
  const r = await search(fake({ artists: async () => [{ id: 1, name: 'BeatELS', nb_fan: 1 }, { id: 2, name: 'The Beatles', nb_fan: 8_000_000 }] }), 'the beatels');
  expect(r.top?.id).toBe(2);
});
test('editions of one album are shown once', async () => {
  const r = await search(fake({ albums: async () => [album(1, 'In Rainbows', 'Radiohead'), album(2, 'In Rainbows (Deluxe Edition)', 'Radiohead'), album(3, 'In Rainbows', 'Someone')] }), 'in rainbows');
  expect(r.albums.map((a) => a.id)).toEqual([1, 3]);
});
test('a song carries the album to request', async () => {
  const r = await search(fake({ tracks: async () => [{ id: 9, title: 'Nude', rank: 800_000, artist: { id: 1, name: 'Radiohead' }, album: { id: 5, title: 'In Rainbows' } }] }), 'nude');
  expect(r.songs[0]).toMatchObject({ id: 9, albumId: 5, albumTitle: 'In Rainbows' });
});
test('a guest credit does not push the original song down', async () => {
  const t = (id: number, title: string, artist: string, rank: number) => ({ id, title, rank, artist: { id, name: artist }, album: { id, title: 'X' } });
  const r = await search(fake({ tracks: async () => [t(1, 'Get Lucky', 'Karen Souza', 500_000), t(2, 'Get Lucky (feat. Pharrell Williams and Nile Rodgers)', 'Daft Punk', 900_000)] }), 'get lucky');
  expect(r.songs[0]?.id).toBe(2);
});
test('unrelated filler is left out', async () => {
  const r = await search(fake({ artists: async () => [{ id: 1, name: "Israel Kamakawiwo'ole", nb_fan: 900_000 }], albums: async () => [album(2, 'In Rainbows', 'Radiohead')] }), 'radiohed in rainbow');
  expect([r.artists.length, r.albums.length]).toEqual([0, 1]);
});
test('names in another script are kept, in the order Deezer gives', async () => {
  const r = await search(fake({ artists: async () => [{ id: 1, name: 'Sheena Ringo', nb_fan: 10 }, { id: 2, name: 'Ringo Sheena', nb_fan: 0 }], albums: async () => [album(3, '椎名林檎', 'Tribute')] }), '椎名林檎');
  expect(r.artists.map((a) => a.id)).toEqual([1, 2]);
});
test('one busy section still shows the others; all busy is an error', async () => {
  const busy = async () => { throw new BusyError('x'); };
  const r = await search(fake({ tracks: busy, artists: async () => [{ id: 1, name: 'Muse', nb_fan: 9 }] }), 'muse');
  expect(r).toMatchObject({ partial: true, artists: [{ id: 1 }] });
  await expect(search(fake({ artists: busy, albums: busy, tracks: busy }), 'muse')).rejects.toBeInstanceOf(BusyError);
});
test.each(['', '  ', '"', '::'])('%j never reaches Deezer', async (q) => {
  const boom = async () => { throw new Error('called'); };
  expect((await search(fake({ artists: boom, albums: boom, tracks: boom }), q)).top).toBeNull();
});
