import { describe, expect, test } from 'vitest';
import { createDeezer, type Deezer } from './deezer.ts';
import { BusyError, createCache, createLimiter } from './limit.ts';
import { matchAlbum, withoutEdition } from './match.ts';
import { createMusicBrainz, type AlbumMatch, type AlbumFinder } from './musicbrainz.ts';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

test('limiter spaces calls out and refuses long waits', async () => {
  const take = createLimiter(2, 100, 150);
  const start = Date.now();
  await Promise.all([take(), take(), take()]);
  expect(Date.now() - start).toBeGreaterThanOrEqual(95);
  const slow = createLimiter(1, 1000, 10);
  await slow();
  await expect(slow()).rejects.toBeInstanceOf(BusyError);
});
test('cache shares calls and forgets failures', async () => {
  let n = 0;
  const cached = createCache<number>(1000, 10);
  const load = async () => { if (++n === 1) throw new Error('x'); return n; };
  await expect(cached('a', load)).rejects.toThrow();
  expect(await Promise.all([cached('a', load), cached('a', load)])).toEqual([2, 2]);
});

describe('deezer', () => {
  test('its over-limit reply counts as busy', async () => {
    const d = createDeezer({ fetch: async () => json({ error: { code: 4, message: 'Quota limit exceeded' } }) });
    await expect(d.artists('x')).rejects.toBeInstanceOf(BusyError);
  });
  test('skips malformed entries', async () => {
    const d = createDeezer({ fetch: async () => json({ data: [{ id: 'bad' }, { id: 1, name: 'Muse', nb_fan: 5 }] }) });
    expect((await d.artists('muse')).map((a) => a.name)).toEqual(['Muse']);
  });
});

describe('musicbrainz', () => {
  test('retries when busy, then gives up as busy', async () => {
    let n = 0;
    const ok = createMusicBrainz({ gapMs: 1, retryMs: 1, attempts: 3, fetch: async () => (++n < 3 ? json({}, 503) : json({ 'release-groups': [] })) });
    expect(await ok.byName('a', 'b')).toEqual([]);
    expect(n).toBe(3);
    const down = createMusicBrainz({ gapMs: 1, retryMs: 1, fetch: async () => json({}, 503) });
    await expect(down.byName('a', 'b')).rejects.toBeInstanceOf(BusyError);
  });
  test('names cannot change the search', async () => {
    let url = '';
    const mb = createMusicBrainz({ gapMs: 1, fetch: async (u) => { url = String(u); return json({}); } });
    await mb.byName('x" OR artist:"y', 'z');
    expect(new URL(url).searchParams.get('query')).toBe('releasegroup:"x\\" OR artist:\\"y" AND artist:"z"');
  });
});

describe('matching', () => {
  const album = (title: string, artist: string, upc = '') =>
    ({ album: async () => ({ id: 1, title, upc, release_date: '', record_type: 'album', artist: { id: 1, name: artist } }) }) as unknown as Deezer;
  const m = (mbid: string, title: string, artist: string, secondary: string[] = []): AlbumMatch => ({ mbid, title, artist, artistMbid: 'a', type: 'Album', secondary });
  const mb = (barcode: AlbumMatch[], name: AlbumMatch[] = []): AlbumFinder => ({ byBarcode: async () => barcode, byName: async () => name });

  test('barcode comes first', async () => {
    expect(await matchAlbum(album('Weezer (Blue Album)', 'Weezer', '1'), mb([m('g', 'Weezer', 'Weezer')]), 1)).toMatchObject({ status: 'matched', by: 'barcode', album: { mbid: 'g' } });
  });
  test('name match ignores edition and prefers the studio album', async () => {
    const r = await matchAlbum(album('Alive (Deluxe Edition)', 'Daft Punk'), mb([], [m('live', 'Alive', 'Daft Punk', ['Live']), m('studio', 'Alive', 'Daft Punk')]), 1);
    expect(r).toMatchObject({ status: 'matched', by: 'name', album: { mbid: 'studio' } });
  });
  test('a different artist or album is not accepted', async () => {
    expect(await matchAlbum(album('Discovery', 'Daft Punk'), mb([], [m('x', 'Discovery', 'Someone Else'), m('y', 'Homework', 'Daft Punk')]), 1)).toEqual({ status: 'not_found' });
  });
  test('busy is reported as busy, not as missing', async () => {
    const down = { byBarcode: async () => { throw new BusyError('x'); } } as unknown as AlbumFinder;
    expect(await matchAlbum(album('A', 'B', '1'), down, 1)).toEqual({ status: 'busy' });
  });
  test('only edition notes are removed from titles', () => {
    expect(withoutEdition('OK Computer (Remastered 2017)')).toBe('OK Computer');
    expect(withoutEdition("1989 (Taylor's Version)")).toBe("1989 (Taylor's Version)");
    expect(withoutEdition('Alive 2007 (Live)')).toBe('Alive 2007 (Live)');
  });
});
