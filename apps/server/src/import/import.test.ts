import { expect, test } from 'vitest';
import type { Song } from '../../../../packages/shared/src/playlist.ts';
import { BusyError } from '../metadata/limit.ts';
import { fakeDeezer, testApp } from '../testing.ts';
import { createImports } from './jobs.ts';
import { isArtist, matchSongs, songName } from './match.ts';
import { playlistId, songFromVideo } from './youtube.ts';

const track = (title: string, artist: string, albumId: number, album: string) => ({ id: albumId * 10, title, rank: 1, artist: { id: 1, name: artist }, album: { id: albumId, title: album } });
const found = (id: number, title: string, artist: string) => ({ id, title, record_type: 'album', artist: { id: 1, name: artist } });
const KEY = 'AIzaSyA-1234567890_abcdefghijklmnop';

test('song names lose what services add, but keep what makes another recording', () => {
  for (const [from, to] of [['One More Time (Official Video)', 'One More Time'], ['Heroes - 2017 Remaster', 'Heroes'], ['Stay (feat. Mikky Ekko)', 'Stay'], ['Creep [Official Audio]', 'Creep'], ['Alive (Live)', 'Alive (Live)'], ['(Official)', '(Official)'], ['Semi-Charmed Life', 'Semi-Charmed Life'], ['Song ft. Someone', 'Song']] as const) expect(songName(from)).toBe(to);
});

test('artists match by whole words, with or without guests', () => {
  expect(isArtist('Rihanna;Mikky Ekko', 'Rihanna')).toBe(true);
  expect(isArtist('Tyler, The Creator', 'Tyler, The Creator')).toBe(true);
  expect(isArtist('Beyonce', 'Beyoncé')).toBe(true);
  expect(isArtist('Eve', 'Evergreen')).toBe(false);
  expect(isArtist('', 'Anyone')).toBe(false);
});

test('links and video titles are read the way people write them', () => {
  for (const ok of ['https://www.youtube.com/playlist?list=PLabc_1-2', 'music.youtube.com/playlist?list=PLabc_1-2&si=x', 'https://youtu.be/xyz?list=PLabc_1-2', 'https://www.youtube.com/watch?v=x&list=PLabc_1-2']) expect(playlistId(ok), ok).toBe('PLabc_1-2');
  for (const bad of ['', 'https://youtube.com/watch?v=x', 'https://evil.test/?list=PLabc', 'https://youtube.com.evil.test/?list=PLabc', 'https://youtube.com/?list=a%26key%3Db']) expect(playlistId(bad), bad).toBeNull();
  expect(songFromVideo('Creep', 'Radiohead - Topic')).toEqual({ title: 'Creep', artist: 'Radiohead' });
  expect(songFromVideo('Blur - Song 2', 'EmiMusic')).toMatchObject({ title: 'Song 2', artist: 'Blur', other: { title: 'Blur', artist: 'Song 2' } });
  expect(songFromVideo('Hello', 'TaylorSwiftVEVO')).toEqual({ title: 'Hello', artist: 'Taylor Swift' });
});

test('songs are grouped by album, wrong matches are refused and the rest is listed', async () => {
  const asked: string[] = [];
  const songs: Song[] = [
    { title: '15 Step', artist: 'Radiohead', album: 'In Rainbows (Deluxe Edition)' }, { title: 'Nude', artist: 'Radiohead', album: 'In Rainbows (Deluxe Edition)' },
    { title: 'Song 2 (Official Video)', artist: 'Blur' }, { title: 'Stay', artist: 'Rihanna;Mikky Ekko', album: 'Unknown Album' }, { title: 'Hello', artist: 'Adele' }, { title: 'Blur', artist: 'Beetlebum', other: { title: 'Beetlebum', artist: 'Blur' } },
  ];
  const r = await matchSongs(songs, {
    take: async () => {},
    deezer: {
      albums: async (q: string) => { asked.push(q); return [found(5, 'Rainbows', 'Radiohead'), found(6, 'In Rainbows', 'Karaoke Kings'), found(1, 'In Rainbows', 'Radiohead')]; },
      tracks: async (q: string) => { asked.push(q); return [track('Hello Goodbye', 'Adele', 90, 'x'), track('Song 2', 'Blur', 2, 'Blur'), track('Beetlebum', 'Blur', 2, 'Blur'), track('Stay (feat. Mikky Ekko)', 'Rihanna', 3, 'Unapologetic')]; },
    },
  });
  expect(r.albums).toEqual([
    { id: 1, title: 'In Rainbows', artist: 'Radiohead', image: '', songs: ['15 Step', 'Nude'] }, { id: 2, title: 'Blur', artist: 'Blur', image: '', songs: ['Song 2 (Official Video)', 'Blur'] }, { id: 3, title: 'Unapologetic', artist: 'Rihanna', image: '', songs: ['Stay'] },
  ]);
  expect(r.missing).toEqual([{ title: 'Hello', artist: 'Adele' }]);
  expect(asked.filter((q) => q.includes('In Rainbows'))).toHaveLength(1);
});

test('a busy service is tried again, and an outage says so instead of calling songs missing', async () => {
  let fails = 2;
  const deezer = { albums: async () => [], tracks: async () => { if (fails-- > 0) throw new BusyError('x'); return [track('Creep', 'Radiohead', 4, 'Pablo Honey')]; } };
  const imports = createImports({ deezer, take: async () => {}, retryMs: 1 });
  const run = async () => { imports.start(1, [{ title: 'Creep', artist: 'Radiohead' }], { hidden: 0, cut: false }); while (imports.get(1)!.state === 'working') await new Promise((r) => setTimeout(r, 2)); return imports.get(1)!; };
  expect(await run()).toMatchObject({ state: 'ready', done: 1, albums: [{ id: 4 }] });
  fails = 99;
  expect(await run()).toMatchObject({ state: 'failed', missing: [] });
  expect(imports.get(2)).toBeNull();
});

async function importer(o: Parameters<typeof testApp>[0] = {}) {
  const t = await testApp({ deezer: fakeDeezer({ albums: async (q: string) => [found(Number(q.at(-1)), `Album ${q.at(-1)}`, 'Blur')] }), ...o });
  await t.addUser('a@x.io');
  const headers = await t.as('a@x.io');
  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object, h = headers) => t.app.inject({ method, url, headers: h, ...(payload ? { payload } : {}) });
  const ready = async () => { for (;;) { const { job } = (await call('GET', '/api/import')).json(); if (job?.state !== 'working') return job; await new Promise((r) => setTimeout(r, 2)); } };
  const songs = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `Song ${i + 1}`, artist: 'Blur', album: `Album ${i + 1}` }));
  return { ...t, headers, call, ready, songs };
}

test('chosen albums are requested, up to the limit, with one message for the admin', async () => {
  const t = await importer();
  t.notifier.save('webhook', 'http://hook.test/', ['pending']);
  t.db.exec("UPDATE user SET limit_mode='own', limit_count=3, limit_days=7 WHERE email='a@x.io'");
  expect((await t.call('POST', '/api/import/file', { songs: t.songs(5) })).statusCode).toBe(200);
  const job = await t.ready();
  expect(job.albums.map((a: { id: number }) => a.id).sort()).toEqual([1, 2, 3, 4, 5]);
  const r = (await t.call('POST', '/api/import/request', { albums: [1, 2, 3, 4, 999] })).json();
  expect(r).toEqual({ requested: 3, problem: 'You have reached your limit of 3 requests every 7 days.' });
  const { job: after } = (await t.call('GET', '/api/import')).json();
  expect(after.albums.filter((a: { status: string }) => a.status === 'pending')).toHaveLength(3);
  const sent = t.db.prepare('SELECT message FROM outbox').all().map((m) => JSON.parse(m.message as string));
  expect(sent).toMatchObject([{ event: 'pending', kind: 'import', title: '3 albums from a playlist', requestedBy: ['a@x.io'] }]);
});

test('an import belongs to one person, and needs the permission to request albums', async () => {
  const t = await importer();
  await t.addUser('b@x.io');
  const b = await t.as('b@x.io');
  await t.call('POST', '/api/import/file', { songs: t.songs(1) });
  await t.ready();
  expect((await t.call('GET', '/api/import', undefined, b)).json().job).toBeNull();
  expect((await t.call('POST', '/api/import/request', { albums: [1] }, b)).statusCode).toBe(409);
  t.db.exec(`UPDATE user SET exceptions='{"request.albums":false}' WHERE email='b@x.io'`);
  expect((await t.call('GET', '/api/import', undefined, b)).statusCode).toBe(403);
  for (const bad of [{}, { songs: [] }, { songs: [{ title: 'x' }] }, { songs: t.songs(501) }]) expect((await t.call('POST', '/api/import/file', bad)).statusCode).toBe(400);
  await t.call('DELETE', '/api/import');
  expect((await t.call('GET', '/api/import')).json().job).toBeNull();
});

test('YouTube: the key is tried before it is saved, kept secret, and every page is read', async () => {
  const calls: { url: URL; key: string | null }[] = [];
  let answer = 200;
  let reason = '';
  const t = await importer({
    deezer: fakeDeezer({ tracks: async () => [track('Creep', 'Radiohead', 4, 'Pablo Honey')] }),
    youtubeFetch: async (u, init) => {
      const url = new URL(String(u));
      calls.push({ url, key: new Headers(init?.headers).get('x-goog-api-key') });
      if (answer !== 200) return Response.json({ error: { errors: [{ reason }] } }, { status: answer });
      return Response.json(url.searchParams.get('pageToken') ? { items: [{ snippet: { title: 'Private video' } }] } : { nextPageToken: 'p2', items: [{ snippet: { title: 'Creep', videoOwnerChannelTitle: 'Radiohead - Topic' } }] });
    },
  });
  const link = { link: 'https://www.youtube.com/playlist?list=PLabc' };
  expect((await t.call('POST', '/api/import/youtube', link)).json().error).toContain('admin needs to turn on');
  expect((await t.call('PUT', '/api/settings/youtube', { key: KEY })).statusCode).toBe(403);
  await t.addUser('admin@x.io', 'admin');
  const admin = await t.as('admin@x.io');
  answer = 400;
  expect((await t.call('PUT', '/api/settings/youtube', { key: KEY }, admin)).statusCode).toBe(422);
  expect((await t.call('GET', '/api/import')).json().youtube).toBe(false);
  answer = 200;
  expect((await t.call('PUT', '/api/settings/youtube', { key: KEY }, admin)).statusCode).toBe(200);
  expect((await t.call('GET', '/api/settings/youtube', undefined, admin)).body).toBe('{"on":true}');
  expect(JSON.stringify(t.db.prepare('SELECT * FROM setting').all())).not.toContain(KEY);
  expect((await t.call('POST', '/api/import/youtube', link)).statusCode).toBe(200);
  expect(await t.ready()).toMatchObject({ state: 'ready', hidden: 1, cut: false, albums: [{ id: 4, songs: ['Creep'] }] });
  expect(calls.every((c) => c.key === KEY && !c.url.href.includes(KEY))).toBe(true);
  for (const [status, why, says] of [[404, 'playlistNotFound', 'public or unlisted'], [403, 'quotaExceeded', 'tomorrow'], [403, 'playlistItemsNotAccessible', 'public or unlisted'], [500, '', 'had a problem']] as const) {
    [answer, reason] = [status, why];
    expect((await t.call('POST', '/api/import/youtube', link)).json().error).toContain(says);
  }
  expect((await t.call('DELETE', '/api/settings/youtube', undefined, admin)).statusCode).toBe(200);
  expect((await t.call('GET', '/api/import')).json().youtube).toBe(false);
});
