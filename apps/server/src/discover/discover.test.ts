import { expect, test, vi } from 'vitest';
import { fakeDeezer, testApp } from '../testing.ts';
import { createFreshReleases } from './discover.ts';

const release = (artist: string, id: string, title: string, o: object = {}) => ({ artist_credit_name: artist, artist_mbids: [id], release_name: title, release_date: '2026-12-10', release_group_primary_type: 'Album', ...o });

test('new releases are ranked by how many people listen to the artist, one each', async () => {
  let t = 0;
  let broken = false;
  let calls = 0;
  const fetch_ = (async (url: string) => {
    calls++;
    if (broken) return new Response('', { status: 500 });
    return Response.json(url.includes('/popularity/') ? [{ artist_mbid: 'small', total_user_count: 5 }, { artist_mbid: 'big', total_user_count: 900 }, { artist_mbid: 'none', total_user_count: null }]
      : { payload: { releases: [release('Small', 'small', 'S'), release('None', 'none', 'N'), release('Big', 'big', 'B1'), release('Big', 'big', 'B2', { release_date: '2026-12-20' }), release('Big', 'big', 'Live', { release_group_secondary_type: 'Live' }),
        release('X', 'x', 'One', { release_group_primary_type: 'Single' }), release('Various', '89ad4ac3-39f7-470e-963a-56509c546377', 'V'), { odd: true }] } });
  }) as unknown as typeof fetch;
  const fresh = createFreshReleases({ fetch: fetch_, now: () => t });
  const [list] = await Promise.all([fresh(), fresh()]);
  expect(list.map((r) => r.title)).toEqual(['B2', 'S', 'N']);
  expect(calls).toBe(2);
  // An outage later keeps the old list.
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
  t = 7 * 3_600_000;
  broken = true;
  expect(await fresh()).toEqual(list);
  await vi.waitFor(() => expect(quiet).toHaveBeenCalled());
  expect(await fresh()).toEqual(list);
  expect(calls).toBe(3);
  quiet.mockRestore();
});

test('the page shows charts, genres and matched releases with their status', async () => {
  const deezer = fakeDeezer({ albums: async (q: string) => (q.includes('Kid A') ? [{ id: 2, title: 'Kid A', record_type: 'album', artist: { id: 9, name: 'Radiohead' } }] : [{ id: 7, title: 'Something Else', record_type: 'album', artist: { id: 9, name: 'Radiohead' } }]) });
  const t = await testApp({ deezer, releases: [{ artist: 'Radiohead', title: 'Unknown', date: '' }, { artist: 'Radiohead', title: 'Kid A', date: '' }] });
  await t.addUser('a@x.io');
  const headers = await t.as('a@x.io');
  const get = async (url: string) => t.app.inject({ url, headers });
  await t.app.inject({ method: 'POST', url: '/api/requests', headers, payload: { kind: 'album', id: 2 } });
  const home = (await get('/api/discover')).json();
  expect(home.albums.map((a: { title: string; status: string }) => [a.title, a.status])).toEqual([['In Rainbows', null], ['Kid A', 'pending']]);
  expect(home.genres.length).toBeGreaterThan(10);
  expect((await get('/api/discover/new')).json().albums).toMatchObject([{ id: 2, status: 'pending' }]);
  expect((await get('/api/discover/genres/152')).json()).toMatchObject({ name: 'Rock', artists: [{ name: 'Radiohead' }] });
  expect((await get('/api/discover/genres/999')).statusCode).toBe(404);
});
