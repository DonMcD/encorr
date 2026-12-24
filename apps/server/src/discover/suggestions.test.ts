import { expect, test } from 'vitest';
import { BusyError } from '../metadata/limit.ts';
import type { ItemStatus } from '../requests/library.ts';
import type { Taste } from '../requests/store.ts';
import { fakeDeezer, testApp } from '../testing.ts';
import { createSuggestions, favourites } from './suggestions.ts';

const DAY = 86_400_000;
const NOW = 20_000 * DAY;
const ask = (artist: string, id: number, o: Partial<Taste> = {}): Taste => ({ kind: 'artist', deezerId: id, artist, at: NOW, ...o });
const artist = (id: number, name = `A${id}`) => ({ id, name, nb_fan: 1 });

function setup(taste: Taste[], related: Record<number, ReturnType<typeof artist>[]>, status: (title: string) => ItemStatus = () => null) {
  const s = { t: NOW, taste, calls: 0, busy: false };
  const deezer = fakeDeezer({
    related: async (id: number) => { s.calls++; if (s.busy) throw new BusyError('x'); return related[id] ?? []; },
    album: (async (id: number) => ({ id, title: 'x', artist: { id: id / 10, name: 'x' } })) as never,
    artistAlbums: async (id: number) => [{ id: id * 100, title: `Best of ${id} (Deluxe Edition)`, record_type: 'album', fans: 9, release_date: '' }, { id: id * 100 + 1, title: `Second ${id}`, record_type: 'album', fans: 5, release_date: '' }, { id: id * 100 + 2, title: 'Hit', record_type: 'single', fans: 99, release_date: '' }],
  });
  return { s, suggest: createSuggestions({ deezer, requests: { taste: () => s.taste }, albumStatus: (a) => status(a.title), take: async () => {}, now: () => s.t }) };
}

test('favourites: recent and repeated requests count more, and one artist cannot drown out the rest', () => {
  const list = favourites([ask('Old', 1, { at: NOW - 365 * DAY }), ask('New', 2), ask('Album', 30, { kind: 'album' }), ask('album', 31, { kind: 'album' }), ask('Álbum', 32, { kind: 'album' }), ask('Various Artists', 5)], NOW);
  expect(list.map((f) => f.name)).toEqual(['Album', 'New', 'Old']);
  expect(list[0]!.weight / list[1]!.weight).toBeLessThan(1.5);
});

test('artists close to several favourites come first, with the reason, and never ones already requested', async () => {
  const { suggest } = setup([ask('One', 1), ask('Two', 20, { kind: 'album' })], { 1: [artist(2, 'Two'), artist(50), artist(60)], 2: [artist(70), artist(50), artist(1, 'ONE')] });
  const r = (await suggest(1))!;
  expect(r.artists[0]).toMatchObject({ id: 50, because: 'One' });
  expect(r.artists.map((a) => a.id).sort()).toEqual([50, 60, 70]);
  expect(r.albums.find((a) => a.id === 5000)).toMatchObject({ title: 'Best of 50', artist: 'A50' });
  expect(r.basedOn).toEqual(['One', 'Two']);
});

test('albums that are owned or requested are skipped for the next best one', async () => {
  const { suggest } = setup([ask('One', 1)], { 1: [artist(50)] }, (title) => (title.startsWith('Best') ? 'available' : null));
  expect((await suggest(1))!.albums.map((a) => a.title)).toEqual(['Second 50']);
});

test('nothing without requests; a new request updates the list in the background; outages keep the old one', async () => {
  const { s, suggest } = setup([], { 1: [artist(50)], 2: [artist(60)] });
  expect(await suggest(1)).toBeNull();
  s.taste = [ask('One', 1)];
  await Promise.all([suggest(1), suggest(1)]);
  expect(s.calls).toBe(1);
  expect(await suggest(1)).toMatchObject({ updating: false });
  s.taste = [ask('Two', 2), ...s.taste];
  s.busy = true;
  expect(await suggest(1)).toMatchObject({ updating: true, artists: [{ id: 50 }] });
  await new Promise((r) => setTimeout(r, 5));
  s.busy = false;
  expect(await suggest(1)).toMatchObject({ updating: true });
  await new Promise((r) => setTimeout(r, 5));
  const next = (await suggest(1))!;
  expect(next.updating).toBe(false);
  expect(next.artists.map((a) => a.id).sort()).toEqual([50, 60]);
  await expect((() => { const x = setup([ask('One', 1)], {}); x.s.busy = true; return x.suggest(1); })()).rejects.toThrow(BusyError);
});

test('each person only gets suggestions from their own requests', async () => {
  const t = await testApp({ deezer: fakeDeezer({ related: async () => [artist(50, 'Blur'), artist(9, 'Radiohead')], artistAlbums: async () => [{ id: 500, title: 'Parklife', record_type: 'album', fans: 1, release_date: '' }] }) });
  await t.addUser('a@x.io');
  await t.addUser('b@x.io');
  const [a, b] = [await t.as('a@x.io'), await t.as('b@x.io')];
  const get = async (headers: typeof a) => (await t.app.inject({ url: '/api/discover/for-you', headers })).json().suggestions;
  await t.app.inject({ method: 'POST', url: '/api/requests', headers: a, payload: { kind: 'album', id: 2 } });
  expect(await get(a)).toMatchObject({ basedOn: ['Radiohead'], artists: [{ name: 'Blur', because: 'Radiohead', status: null }], albums: [{ title: 'Parklife' }] });
  expect(await get(b)).toBeNull();
});
