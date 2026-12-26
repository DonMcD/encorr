import { expect, test } from 'vitest';
import { openDb } from '../db.ts';
import { createDeezer } from '../metadata/deezer.ts';
import { BusyError } from '../metadata/limit.ts';
import { fakeDeezer, testApp } from '../testing.ts';
import { createReleaseCheck } from './check.ts';
import { createFollows, MOST_FOLLOWED } from './store.ts';

const DAY = 86_400_000;
const START = Date.UTC(2026, 5, 10, 12);
const album = (id: number, release_date: string, title = `Album ${id}`, record_type = 'album') => ({ id, title, record_type, release_date, fans: 1 });

function setup() {
  const s = { t: START, albums: [album(1, '2020-01-01')], busy: false, checked: [] as number[] };
  const db = openDb(':memory:');
  db.exec("INSERT INTO user(email,name,group_id,created_at) VALUES('a','A',3,0),('b','B',3,0)");
  const follows = createFollows(db, () => s.t);
  const check = createReleaseCheck({ follows, take: async () => {}, deezer: { allAlbums: async (id) => { s.checked.push(id); if (s.busy) throw new BusyError('x'); return s.albums; } } });
  return { s, db, follows, check, follow: (user: number, id = 9) => follows.follow(user, { id, name: `Artist ${id}`, image: '' }, s.albums), titles: (user: number) => follows.news(user).map((a) => a.title) };
}

test('albums and EPs that come out after following are news; singles, old and future ones are not', async () => {
  const { s, check, follow, titles } = setup();
  s.albums.push(album(2, '2026-06-10', 'Out this morning'));
  follow(1);
  expect(titles(1)).toEqual([]);
  s.t += DAY;
  s.albums.push(album(3, '2026-06-11', 'New'), album(4, '2026-06-11', 'New EP', 'ep'), album(5, '2026-06-11', 'Hit', 'single'), album(6, '2026-06-20', 'Later'), album(7, '2026-06-01', 'Added late'), album(8, '1999-01-01', 'Reissue'));
  await check();
  expect(titles(1).sort()).toEqual(['New', 'New EP']);
  s.t += 10 * DAY;
  await check();
  expect(titles(1)[0]).toBe('Later');
});

test('two people who follow at different times each get their own news', async () => {
  const { s, check, follow, follows, titles } = setup();
  follow(1);
  s.t += DAY;
  s.albums.push(album(3, '2026-06-11', 'New'));
  // Following also finds it for the person who was already waiting.
  follow(2);
  s.t += 1000;
  expect([titles(1), titles(2)]).toEqual([['New'], []]);
  s.t += DAY;
  s.albums.push(album(4, '2026-06-12', 'Newer'));
  await check();
  expect([titles(1), titles(2)]).toEqual([['Newer', 'New'], ['Newer']]);
  follows.unfollow(1, 9);
  expect([titles(1), titles(2)]).toEqual([[], ['Newer']]);
});

test('editions of one album, and one album by two followed artists, are listed once', async () => {
  const { s, check, follow, titles } = setup();
  follow(1);
  follow(1, 10);
  s.t += DAY;
  s.albums.push(album(3, '2026-06-11', 'New'), album(4, '2026-06-11', 'New (Deluxe Edition)'));
  await check();
  expect(titles(1)).toEqual(['New']);
});

test('each artist is checked once a day, sooner after a failure, and not at all when nobody follows', async () => {
  const { s, check, follow, follows } = setup();
  follow(1);
  await check();
  expect(s.checked).toEqual([]);
  s.t += DAY;
  s.busy = true;
  await check();
  await check();
  expect(s.checked).toEqual([9]);
  s.busy = false;
  s.t += 3_600_000;
  await check();
  s.t += 3_600_000;
  await check();
  expect(s.checked).toEqual([9, 9]);
  follows.unfollow(1, 9);
  s.t += 5 * DAY;
  await check();
  expect(s.checked).toEqual([9, 9]);
});

test('news is counted until seen, lasts 60 days and never comes back', async () => {
  const { s, check, follow, follows, titles } = setup();
  follow(1);
  s.t += DAY;
  s.albums.push(album(3, '2026-06-11', 'New'));
  await check();
  expect(follows.news(1)[0]).toMatchObject({ isNew: true });
  follows.seen(1, follows.news(1)[0]!.foundAt);
  expect(follows.news(1)[0]).toMatchObject({ isNew: false });
  for (let i = 0; i < 65; i++) { s.t += DAY; await check(); follows.tidy(); }
  expect(titles(1)).toEqual([]);
});

test('the list has a limit, and following twice changes nothing', () => {
  const { s, follow, follows } = setup();
  for (let i = 1; i <= MOST_FOLLOWED; i++) expect(follow(1, i)).toBe(true);
  expect(follow(1, 9999)).toBe(false);
  s.t += DAY;
  expect(follow(1, 5)).toBe(true);
  expect(follows.list(1)).toHaveLength(MOST_FOLLOWED);
});

test('following is private, and goes when the account does', async () => {
  const t = await testApp({ deezer: fakeDeezer() });
  await t.addUser('a@x.io');
  await t.addUser('b@x.io');
  const [ha, hb] = [await t.as('a@x.io'), await t.as('b@x.io')];
  const put = await t.app.inject({ method: 'PUT', url: '/api/me/following/9', headers: ha });
  expect(put.statusCode).toBe(200);
  const list = async (headers: typeof ha) => (await t.app.inject({ url: '/api/me/following', headers })).json().artists;
  expect(await list(ha)).toEqual([{ id: 9, name: 'Radiohead', image: '' }]);
  expect(await list(hb)).toEqual([]);
  const today = new Date().toISOString().slice(0, 10);
  t.db.prepare('INSERT INTO artist_release VALUES(9,77,?,?,?,?,?)').run('Brand New', 'album', '', today, Date.now() + 5);
  await new Promise((r) => setTimeout(r, 10));
  const news = (await t.app.inject({ url: '/api/me/news', headers: ha })).json().albums;
  expect(news).toMatchObject([{ id: 77, title: 'Brand New', artist: 'Radiohead', status: null, isNew: true }]);
  const count = async (headers: typeof ha) => (await t.app.inject({ url: '/api/me/news/count', headers })).json().unseen;
  expect([await count(ha), await count(hb)]).toEqual([1, 0]);
  await t.app.inject({ method: 'POST', url: '/api/me/news/seen', headers: ha, payload: { until: news[0].foundAt } });
  expect(await count(ha)).toBe(0);
  t.db.prepare('DELETE FROM user WHERE email=?').run('a@x.io');
  expect(t.db.prepare('SELECT count(*) AS n FROM follow').get()!.n).toBe(0);
});

test('every page of a long list of albums is read', async () => {
  const asked: string[] = [];
  const d = createDeezer({ fetch: async (u) => { asked.push(String(u)); const from = Number(new URL(String(u)).searchParams.get('index') ?? 0); return Response.json({ data: Array.from({ length: from ? 3 : 200 }, (_, i) => ({ id: from + i + 1, title: 'x' })) }); } });
  expect(await d.allAlbums(9)).toHaveLength(203);
  expect(asked).toHaveLength(2);
});
