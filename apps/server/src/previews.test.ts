import { expect, test } from 'vitest';
import { isClip, readRange } from './previews.ts';
import { fakeDeezer, testApp } from './testing.ts';

const GOOD = 'https://cdnt-preview.dzcdn.net/a.mp3?x=1';

test('only addresses on the clip servers are loaded', () => {
  expect(isClip(GOOD)).toBe(true);
  for (const bad of ['', 'http://cdnt-preview.dzcdn.net/a.mp3', 'https://dzcdn.net.evil.test/a', 'https://evildzcdn.net/a', 'https://x.dzcdn.net:8443/a', 'https://a@127.0.0.1/x.dzcdn.net', 'file:///etc/passwd']) expect(isClip(bad), bad).toBe(false);
});

test('reads the part a browser asks for', () => {
  expect(readRange(undefined, 10)).toBeNull();
  expect(readRange('bytes=0-1', 10)).toEqual({ from: 0, to: 1 });
  expect(readRange('bytes=4-', 10)).toEqual({ from: 4, to: 9 });
  expect(readRange('bytes=-3', 10)).toEqual({ from: 7, to: 9 });
  expect(readRange('bytes=0-99', 10)).toEqual({ from: 0, to: 9 });
  expect(readRange('bytes=10-', 10)).toBe('bad');
  expect(readRange('bytes=-0', 10)).toBe('bad');
  expect(readRange('bytes=0-1,4-5', 10)).toBeNull();
});

test('clips are passed on whole or in parts, and loaded once', async () => {
  let calls = 0;
  let type = 'audio/mpeg';
  let url = GOOD;
  const t = await testApp({ deezer: fakeDeezer({ preview: async () => url }), fetch: async () => { calls++; return new Response('0123456789', { headers: { 'content-type': type } }); } });
  await t.addUser('a@x.io');
  const headers = await t.as('a@x.io');
  const get = (id: number | string, range?: string) => t.app.inject({ url: `/api/previews/${id}`, headers: { ...headers, ...(range ? { range } : {}) } });
  const whole = await get(5);
  expect([whole.statusCode, whole.body, whole.headers['content-type'], whole.headers['accept-ranges']]).toEqual([200, '0123456789', 'audio/mpeg', 'bytes']);
  const part = await get(5, 'bytes=0-1');
  expect([part.statusCode, part.body, part.headers['content-range']]).toEqual([206, '01', 'bytes 0-1/10']);
  expect((await get(5, 'bytes=50-')).statusCode).toBe(416);
  expect(calls).toBe(1);
  type = 'text/html';
  expect((await get(6)).statusCode).toBe(404);
  url = 'http://127.0.0.1/secret';
  expect((await get(7)).statusCode).toBe(404);
  expect((await get('x')).statusCode).toBe(404);
  expect(calls).toBe(2);
});

test('albums and songs say which have a clip', async () => {
  const t = await testApp({ deezer: fakeDeezer({ tracks: async () => ['https://x.dzcdn.net/a', ''].map((preview, i) => ({ id: i, title: `Creep ${i}`, rank: 1, preview, artist: { id: 9, name: 'Radiohead' }, album: { id: 1, title: 'x' } })) }) });
  await t.addUser('a@x.io');
  const headers = await t.as('a@x.io');
  expect((await t.app.inject({ url: '/api/albums/1', headers })).json().tracks[0]).toMatchObject({ preview: true });
  const songs = (await t.app.inject({ url: '/api/search?q=creep', headers })).json().songs as { id: number; preview: boolean }[];
  expect(Object.fromEntries(songs.map((s) => [s.id, s.preview]))).toEqual({ 0: true, 1: false });
});

test('similar artists come with their status', async () => {
  const t = await testApp({ deezer: fakeDeezer({ related: async () => [{ id: 9, name: 'Radiohead', nb_fan: 1 }, { id: 50, name: 'Blur', nb_fan: 1 }] }) });
  await t.addUser('a@x.io');
  const headers = await t.as('a@x.io');
  await t.app.inject({ method: 'POST', url: '/api/requests', headers, payload: { kind: 'artist', id: 9, monitor: 'all' } });
  expect((await t.app.inject({ url: '/api/artists/7/similar', headers })).json().artists).toEqual([{ id: 9, name: 'Radiohead', image: '', status: 'pending' }, { id: 50, name: 'Blur', image: '', status: null }]);
  expect((await t.app.inject({ url: '/api/artists/x/similar', headers })).statusCode).toBe(404);
});
