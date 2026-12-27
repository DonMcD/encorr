import { describe, expect, test } from 'vitest';
import { openDb } from '../db.ts';
import { fakeLidarr } from '../lidarr/fake.ts';
import { createLidarrSettings, type Defaults } from '../lidarr/settings.ts';
import { BusyError } from '../metadata/limit.ts';
import type { AlbumFinder } from '../metadata/musicbrainz.ts';
import { createPeople } from '../people/store.ts';
import { createSecrets } from '../secrets.ts';
import { fakeDeezer, testApp } from '../testing.ts';
import { createLibrary } from './library.ts';
import { createRequests, LimitError, type NewRequest } from './store.ts';
import { createWorker } from './worker.ts';

const URL_ = 'http://lidarr:8686';
const defaults: Defaults = { qualityProfileId: 1, metadataProfileId: 1, rootFolder: '/music', tagIds: [1], monitorNewItems: 'none', searchOnAdd: true, tagRequester: false };
const MINUTE = 60_000;

function setup(o: { connect?: boolean; defaults?: Partial<Defaults> } = {}) {
  let t = 1_800_000_000_000;
  const db = openDb(':memory:');
  db.exec("INSERT INTO user(email,name,group_id,created_at) VALUES('a','Ana María',1,0),('b','Bo',3,0)");
  const lidarr = fakeLidarr();
  const settings = createLidarrSettings(db, createSecrets(Buffer.alloc(32, 1)), lidarr.fetch);
  if (o.connect !== false) settings.save(URL_, 'good-key', { ...defaults, ...o.defaults });
  const requests = createRequests(db, () => t);
  const mb = { mode: 'ok' as 'ok' | 'busy' | 'none' };
  const names: Record<string, [string, string]> = { 1: ['rain', 'In Rainbows'], 2: ['kida', 'Kid A'] };
  const musicBrainz: AlbumFinder = {
    byBarcode: async (upc) => {
      if (mb.mode === 'busy') throw new BusyError('busy');
      const n = names[upc.at(-1)!];
      return n && mb.mode === 'ok' ? [{ mbid: n[0], title: n[1], artist: 'Radiohead', artistMbid: 'rh', type: 'Album', secondary: [] }] : [];
    },
    byName: async () => [],
  };
  const library = createLibrary();
  const people = createPeople(db);
  const told: string[] = [];
  const notifier = { add: (event: string, r: { title: string }) => { told.push(`${event}: ${r.title}`); }, flush: async () => {} };
  const worker = createWorker({ requests, settings, library, deezer: fakeDeezer(), musicBrainz, people, notifier, now: () => t });
  const ask = (c: Partial<NewRequest> = {}, user = 1) => requests.create(user, { kind: 'album', deezerId: 1, title: 'x', artist: 'y', image: '', monitor: 'album', options: {}, approved: true, ...c }).request.id;
  return { lidarr, settings, requests, library, worker, mb, ask, db, people, told, pass: (ms: number) => { t += ms; } };
}

describe('sending an album', () => {
  test('monitors that album only, with the chosen defaults, then follows it to the end', async () => {
    const s = setup();
    const id = s.ask();
    await s.worker.sendDue();
    expect(s.lidarr.monitored()).toEqual(['In Rainbows']);
    expect(s.lidarr.artists[0]).toMatchObject({ monitored: true, monitorNewItems: 'none', qualityProfileId: 1, rootFolderPath: '/music', tags: [1] });
    expect(s.requests.get(id)).toMatchObject({ status: 'sent', mbid: 'rain', title: 'In Rainbows', artist: 'Radiohead' });
    await s.worker.checkActive();
    await s.worker.checkActive();
    const album = s.lidarr.albums[0]!;
    expect(s.lidarr.commands).toEqual([{ name: 'AlbumSearch', albumIds: [album.id] }]);
    s.lidarr.queue = [{ albumId: album.id, artistId: album.artistId }];
    await s.worker.checkActive();
    expect(s.requests.get(id)!.status).toBe('downloading');
    s.lidarr.queue = [];
    s.lidarr.finish('In Rainbows', 50);
    await s.worker.checkActive();
    expect(s.requests.get(id)!.status).toBe('partial');
    s.lidarr.finish('In Rainbows');
    await s.worker.checkActive();
    expect(s.requests.get(id)!.status).toBe('available');
  });
  test('an album Lidarr already lists is switched on, and the artist keeps its own settings', async () => {
    const s = setup({ defaults: { qualityProfileId: 2 } });
    s.lidarr.seed(true, ['Kid A']);
    s.ask();
    await s.worker.sendDue();
    expect(s.lidarr.monitored()).toEqual(['In Rainbows', 'Kid A']);
    expect(s.lidarr.artists[0]!.qualityProfileId).toBe(1);
    expect(s.lidarr.calls).toEqual(['PUT album/monitor']);
  });
  test("waking a switched-off artist does not wake the artist's other albums", async () => {
    const s = setup();
    s.lidarr.seed(false, ['Kid A', 'OK Computer']);
    s.ask();
    await s.worker.sendDue();
    expect(s.lidarr.artists[0]).toMatchObject({ monitored: true, monitorNewItems: 'none' });
    expect(s.lidarr.monitored()).toEqual(['In Rainbows']);
  });
  test('options on the request win over the defaults, and the requester can be tagged', async () => {
    const s = setup({ defaults: { tagRequester: true } });
    s.ask({ options: { qualityProfileId: 2, tagIds: [] } });
    await s.worker.sendDue();
    expect(s.lidarr.artists[0]).toMatchObject({ qualityProfileId: 2, tags: [2] });
    expect(s.lidarr.tags[1]).toEqual({ id: 2, label: 'encorr-ana-maria' });
  });
  test('no search when that is switched off', async () => {
    const s = setup({ defaults: { searchOnAdd: false } });
    s.ask();
    await s.worker.sendDue();
    await s.worker.checkActive();
    expect(s.lidarr.commands).toEqual([]);
  });
});

describe('when things go wrong', () => {
  test('Lidarr down: waits longer each time, then succeeds', async () => {
    const s = setup();
    const id = s.ask();
    s.lidarr.down = true;
    await s.worker.sendDue();
    expect(s.requests.get(id)).toMatchObject({ status: 'approved', attempts: 1 });
    expect(s.requests.get(id)!.note).toContain('Waiting for Lidarr');
    await s.worker.sendDue();
    expect(s.requests.get(id)!.attempts).toBe(1);
    s.pass(MINUTE);
    await s.worker.sendDue();
    expect(s.requests.get(id)!.attempts).toBe(2);
    s.lidarr.down = false;
    s.pass(2 * MINUTE);
    await s.worker.sendDue();
    expect(s.requests.get(id)).toMatchObject({ status: 'sent', note: '' });
  });
  test('gives up after a week', async () => {
    const s = setup();
    const id = s.ask();
    s.lidarr.down = true;
    s.pass(8 * 24 * 60 * MINUTE);
    await s.worker.sendDue();
    expect(s.requests.get(id)!.status).toBe('failed');
  });
  test('MusicBrainz busy: Lidarr is asked instead, and otherwise it waits', async () => {
    const s = setup();
    s.mb.mode = 'busy';
    const found = s.ask();
    const unknown = s.ask({ deezerId: 3 });
    await s.worker.sendDue();
    expect(s.requests.get(found)!.status).toBe('sent');
    expect(s.requests.get(unknown)).toMatchObject({ status: 'approved', attempts: 1 });
  });
  test('no match anywhere needs a person', async () => {
    const s = setup();
    s.mb.mode = 'none';
    const id = s.ask({ deezerId: 3 });
    await s.worker.sendDue();
    expect(s.requests.get(id)!.status).toBe('needs_match');
    expect(s.lidarr.albums).toEqual([]);
  });
  test('Lidarr not connected, or a default was deleted: waits without counting, and wakes on saving', async () => {
    const s = setup({ connect: false });
    const id = s.ask();
    await s.worker.sendDue();
    expect(s.requests.get(id)).toMatchObject({ status: 'approved', attempts: 0, note: 'Waiting for an admin to connect Lidarr.' });
    s.settings.save(URL_, 'good-key', { ...defaults, qualityProfileId: 99 });
    s.requests.wake();
    await s.worker.sendDue();
    expect(s.requests.get(id)!.note).toContain('quality profile no longer exists');
    expect(s.lidarr.albums).toEqual([]);
    s.settings.save(URL_, 'good-key', defaults);
    s.requests.wake();
    await s.worker.sendDue();
    expect(s.requests.get(id)!.status).toBe('sent');
  });
  test('removed from Lidarr later: it can be requested again', async () => {
    const s = setup();
    const id = s.ask();
    await s.worker.sendDue();
    s.lidarr.finish('In Rainbows');
    await s.worker.checkActive();
    s.lidarr.albums = [];
    await s.worker.scanLibrary();
    expect(s.requests.get(id)!.status).toBe('failed');
    expect(s.told).toEqual(['available: In Rainbows']);
    expect(s.ask()).not.toBe(id);
  });
  test('removed from Lidarr while people wait for it: they are told', async () => {
    const s = setup();
    s.ask();
    await s.worker.sendDue();
    s.lidarr.albums = [];
    await s.worker.checkActive();
    expect(s.told).toEqual([]);
    s.pass(11 * MINUTE);
    await s.worker.checkActive();
    expect(s.told).toEqual(['problem: In Rainbows']);
  });
});

describe('whole artists', () => {
  test('all albums', async () => {
    const s = setup();
    const id = s.ask({ kind: 'artist', deezerId: 9, title: 'Radiohead', monitor: 'all' });
    await s.worker.sendDue();
    expect(s.lidarr.monitored()).toHaveLength(3);
    expect(s.requests.get(id)).toMatchObject({ status: 'sent', mbid: 'rh' });
  });
  test('future only leaves existing albums alone', async () => {
    const s = setup();
    s.lidarr.seed(false, ['Kid A']);
    const id = s.ask({ kind: 'artist', deezerId: 9, title: 'Radiohead', monitor: 'future' });
    await s.worker.sendDue();
    expect(s.lidarr.monitored()).toEqual([]);
    expect(s.lidarr.artists[0]).toMatchObject({ monitored: true, monitorNewItems: 'new' });
    expect(s.requests.get(id)!.status).toBe('available');
  });
});

describe('people and notifications', () => {
  test("options apply in order: the request, the person's own, then everyone's", async () => {
    const s = setup();
    s.people.update(2, { options: { qualityProfileId: 2, tagIds: [] } });
    s.ask({}, 2);
    await s.worker.sendDue();
    expect(s.lidarr.artists[0]).toMatchObject({ qualityProfileId: 2, metadataProfileId: 1, tags: [] });
    const other = setup();
    other.people.update(2, { options: { qualityProfileId: 2 } });
    other.ask({ options: { qualityProfileId: 1 } }, 2);
    await other.worker.sendDue();
    expect(other.lidarr.artists[0]).toMatchObject({ qualityProfileId: 1 });
  });
  test('tells people once when music arrives, and when something needs help', async () => {
    const s = setup();
    s.ask();
    await s.worker.sendDue();
    s.lidarr.finish('In Rainbows');
    await s.worker.checkActive();
    await s.worker.checkActive();
    s.mb.mode = 'none';
    s.ask({ deezerId: 3, title: 'Obscure Tape' });
    await s.worker.sendDue();
    expect(s.told).toEqual(['available: In Rainbows', 'problem: Obscure Tape']);
  });
  test('limits count recent requests that are still wanted', () => {
    const s = setup();
    const limit = { count: 2, days: 7 };
    const ask = (deezerId: number) => s.requests.create(2, { kind: 'album', deezerId, title: 'x', artist: 'y', image: '', monitor: 'album', options: {}, approved: false }, limit);
    const first = ask(1).request.id;
    ask(2);
    expect(() => ask(3)).toThrow(LimitError);
    expect(ask(1).joined).toBe(true);
    s.requests.decide(first, 'declined', {});
    ask(3);
    expect(() => ask(4)).toThrow(LimitError);
    s.pass(7 * 24 * 60 * MINUTE);
    ask(4);
    s.ask({ deezerId: 5 }, 1);
    ask(5);
    expect(() => ask(6)).toThrow(LimitError);
  });
});

describe('through the web address', () => {
  const lidarrBody = { url: `${URL_}/`, key: 'good-key', defaults };
  async function app(o: Parameters<typeof testApp>[0] = {}) {
    const lidarr = fakeLidarr();
    const t = await testApp({ lidarrFetch: lidarr.fetch, ...o });
    for (const [e, r] of [['admin@x.io', 'admin'], ['boss@x.io', 'manager'], ['a@x.io', 'user'], ['b@x.io', 'user']] as const) await t.addUser(e, r);
    const go = async (who: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
      t.app.inject({ method, url, headers: await t.as(who), ...(payload ? { payload } : {}) });
    return { ...t, lidarr, go };
  }
  test('settings are for admins, show real options, and never reveal the key', async () => {
    const t = await app();
    for (const [m, u] of [['GET', ''], ['PUT', ''], ['POST', '/test']] as const) expect((await t.go('boss@x.io', m, `/api/settings/lidarr${u}`, m === 'GET' ? undefined : {})).statusCode).toBe(403);
    const tried = await t.go('admin@x.io', 'POST', '/api/settings/lidarr/test', lidarrBody);
    expect(tried.json().options).toMatchObject({ qualityProfiles: [{ name: 'Any' }, { name: 'Lossless' }], metadataProfiles: [{ name: 'Standard', types: ['Album'] }], rootFolders: [{ path: '/music', qualityProfileId: 2, tagIds: [1] }], tags: [{ label: 'family' }] });
    expect((await t.go('admin@x.io', 'POST', '/api/settings/lidarr/test', { ...lidarrBody, key: 'bad' })).json().error).toContain('API key');
    expect((await t.go('admin@x.io', 'PUT', '/api/settings/lidarr', lidarrBody)).statusCode).toBe(200);
    const shown = await t.go('admin@x.io', 'GET', '/api/settings/lidarr');
    expect(shown.json().saved.url).toBe(URL_);
    expect(shown.body).not.toContain('good-key');
    expect(JSON.stringify(t.db.prepare('SELECT * FROM setting').all())).not.toContain('good-key');
    t.lidarr.quality = [{ id: 2, name: 'Lossless' }];
    expect((await t.go('admin@x.io', 'GET', '/api/settings/lidarr')).json().problems[0]).toContain('quality profile');
  });
  test('the saved key is not sent to a new address', async () => {
    const t = await app();
    await t.go('admin@x.io', 'PUT', '/api/settings/lidarr', lidarrBody);
    const moved = { ...lidarrBody, url: 'http://evil.test', key: undefined };
    expect((await t.go('admin@x.io', 'POST', '/api/settings/lidarr/test', moved)).statusCode).toBe(422);
    expect((await t.go('admin@x.io', 'PUT', '/api/settings/lidarr', moved)).statusCode).toBe(422);
    expect((await t.go('admin@x.io', 'PUT', '/api/settings/lidarr', { ...lidarrBody, key: undefined })).statusCode).toBe(200);
    for (const url of ['file:///etc/passwd', 'http://u:p@x', 'nope']) expect((await t.go('admin@x.io', 'POST', '/api/settings/lidarr/test', { url, key: 'k' })).statusCode).toBe(400);
  });
  test('members wait for approval, share a request, and see only their own', async () => {
    const t = await app();
    const first = await t.go('a@x.io', 'POST', '/api/requests', { kind: 'album', id: 1 });
    expect(first.json()).toMatchObject({ joined: false, request: { status: 'pending', title: 'In Rainbows', requestedBy: [], mine: true } });
    expect((await t.go('b@x.io', 'GET', '/api/requests')).json().requests).toEqual([]);
    expect((await t.go('b@x.io', 'POST', '/api/requests', { kind: 'album', id: 1 })).json().joined).toBe(true);
    expect((await t.go('boss@x.io', 'GET', '/api/requests')).json().requests[0].requestedBy).toEqual(['a@x.io', 'b@x.io']);
    const id = first.json().request.id;
    expect((await t.go('a@x.io', 'DELETE', `/api/requests/${id}`)).statusCode).toBe(200);
    expect((await t.go('a@x.io', 'DELETE', `/api/requests/${id}`)).statusCode).toBe(404);
    expect((await t.go('b@x.io', 'GET', '/api/requests')).json().requests).toHaveLength(1);
    expect((await t.go('boss@x.io', 'POST', '/api/requests', { kind: 'album', id: 1 })).json().request.status).toBe('approved');
    expect((await t.go('b@x.io', 'GET', '/api/albums/1')).json()).toMatchObject({ status: 'requested', tracks: [{ title: '15 Step', seconds: 237 }] });
  });
  test('members cannot choose options, see server notes, retry or match', async () => {
    const t = await app();
    expect((await t.go('a@x.io', 'POST', '/api/requests', { kind: 'album', id: 1, options: { qualityProfileId: 2 } })).statusCode).toBe(403);
    expect((await t.go('a@x.io', 'GET', '/api/request-options')).statusCode).toBe(403);
    const id = (await t.go('a@x.io', 'POST', '/api/requests', { kind: 'album', id: 1 })).json().request.id;
    t.requests.update(id, { status: 'needs_match', note: 'http://10.0.0.5 is down' });
    expect((await t.go('a@x.io', 'GET', '/api/requests')).body).not.toContain('10.0.0.5');
    expect((await t.go('a@x.io', 'POST', `/api/requests/${id}/retry`)).statusCode).toBe(403);
    expect((await t.go('a@x.io', 'POST', `/api/requests/${id}/match`, { link: 'x' })).statusCode).toBe(403);
  });
  test('available albums cannot be requested, and search shows what is there', async () => {
    const t = await app();
    t.library.load([{ id: 1, title: 'In Rainbows', foreignAlbumId: 'rain', artistId: 1, monitored: true, statistics: { trackFileCount: 10, totalTrackCount: 10, percentOfTracks: 100 }, artist: { artistName: 'Radiohead', foreignArtistId: 'rh' } }]);
    expect((await t.go('a@x.io', 'POST', '/api/requests', { kind: 'album', id: 1 })).statusCode).toBe(409);
    expect((await t.go('a@x.io', 'GET', '/api/search?q=in%20rainbows')).json().albums[0].status).toBe('available');
    expect((await t.go('a@x.io', 'GET', '/api/artists/9')).json().albums.map((a: { status: string }) => a.status)).toEqual(['available', null]);
  });
  test('a pasted link must be a release group Lidarr knows', async () => {
    const t = await app();
    await t.go('admin@x.io', 'PUT', '/api/settings/lidarr', lidarrBody);
    const id = (await t.go('admin@x.io', 'POST', '/api/requests', { kind: 'album', id: 3 })).json().request.id;
    t.requests.update(id, { status: 'needs_match' });
    const mbid = '6e335887-60ba-38f0-95af-fae7774336bf';
    const match = (link: string) => t.go('boss@x.io', 'POST', `/api/requests/${id}/match`, { link });
    expect((await match(`https://musicbrainz.org/release/${mbid}`)).statusCode).toBe(400);
    expect((await match('hello')).statusCode).toBe(400);
    expect((await match(`https://musicbrainz.org/release-group/${mbid}`)).statusCode).toBe(422);
  });
  test('waiting requests are approved or declined once, by a manager', async () => {
    const t = await app();
    const ask = async (id: number) => (await t.go('a@x.io', 'POST', '/api/requests', { kind: 'album', id })).json().request.id as number;
    const [one, two] = [await ask(1), await ask(2)];
    expect((await t.go('a@x.io', 'POST', `/api/requests/${one}/approve`)).statusCode).toBe(403);
    expect((await t.go('a@x.io', 'POST', `/api/requests/${two}/decline`, {})).statusCode).toBe(403);
    expect((await t.go('boss@x.io', 'GET', '/api/me/requests')).json()).toEqual({ limit: null, waiting: 2 });
    expect((await t.go('boss@x.io', 'POST', `/api/requests/${one}/approve`, { options: { qualityProfileId: 2 } })).statusCode).toBe(200);
    expect(t.requests.get(one)).toMatchObject({ status: 'approved', options: { qualityProfileId: 2 } });
    expect((await t.go('admin@x.io', 'POST', `/api/requests/${one}/decline`, {})).statusCode).toBe(409);
    expect((await t.go('boss@x.io', 'GET', '/api/requests?waiting=1')).json().requests.map((r: { id: number }) => r.id)).toEqual([two]);
    await t.go('boss@x.io', 'POST', `/api/requests/${two}/decline`, { reason: 'We have the deluxe one.' });
    expect((await t.go('a@x.io', 'GET', '/api/requests')).json().requests[0]).toMatchObject({ status: 'declined', note: 'We have the deluxe one.' });
    expect(await ask(2)).not.toBe(two);
  });
  test('auto-approve covers albums, or everything', async () => {
    const t = await app();
    const id = t.store.findLogin('a@x.io')!.user.id;
    const status = async (payload: object) => (await t.go('a@x.io', 'POST', '/api/requests', payload)).json().request.status;
    await t.go('admin@x.io', 'PATCH', `/api/people/${id}`, { exceptions: { 'auto.albums': true } });
    expect(await status({ kind: 'album', id: 1 })).toBe('approved');
    expect(await status({ kind: 'artist', id: 9, monitor: 'all' })).toBe('pending');
    await t.go('admin@x.io', 'PATCH', `/api/people/${id}`, { exceptions: { 'auto.albums': true, 'auto.artists': true } });
    expect(await status({ kind: 'artist', id: 9, monitor: 'all' })).toBe('approved');
  });
  test('limits hold against double clicks, are shown, and skip managers unless set for them', async () => {
    const t = await app();
    const limit = { mode: 'own', count: 1, days: 7 };
    const set = (e: string) => t.go('admin@x.io', 'PATCH', `/api/people/${t.store.findLogin(e)!.user.id}`, { limit });
    await set('a@x.io');
    expect((await t.go('a@x.io', 'GET', '/api/me/requests')).json()).toEqual({ limit: { count: 1, days: 7, left: 1 }, waiting: 0 });
    const codes = (await Promise.all([1, 2].map((id) => t.go('a@x.io', 'POST', '/api/requests', { kind: 'album', id })))).map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 429]);
    expect((await t.go('a@x.io', 'GET', '/api/me/requests')).json().limit.left).toBe(0);
    for (const id of [1, 2]) expect((await t.go('boss@x.io', 'POST', '/api/requests', { kind: 'album', id })).statusCode).toBe(200);
    await set('boss@x.io');
    expect((await t.go('boss@x.io', 'POST', '/api/requests', { kind: 'album', id: 3 })).statusCode).toBe(429);
  });
  test("a waiting request starts from that person's own defaults", async () => {
    const t = await app();
    await t.go('admin@x.io', 'PUT', '/api/settings/lidarr', lidarrBody);
    await t.go('admin@x.io', 'PATCH', `/api/people/${t.store.findLogin('a@x.io')!.user.id}`, { options: { qualityProfileId: 2 } });
    const id = (await t.go('a@x.io', 'POST', '/api/requests', { kind: 'album', id: 1 })).json().request.id;
    expect((await t.go('boss@x.io', 'GET', '/api/request-options')).json().defaults.qualityProfileId).toBe(1);
    expect((await t.go('boss@x.io', 'GET', `/api/request-options?request=${id}`)).json().defaults.qualityProfileId).toBe(2);
  });
  describe('undo', () => {
    const undoMs = 10_000;
    const ask = (t: Awaited<ReturnType<typeof app>>, who: string) => t.go(who, 'POST', '/api/requests', { kind: 'album', id: 1 });
    test('a new request waits before it is sent, and undoing it leaves nothing behind', async () => {
      const t = await app({ undoMs });
      const made = (await ask(t, 'boss@x.io')).json();
      expect(made).toMatchObject({ undo: true, request: { status: 'approved' } });
      expect(t.requests.due()).toEqual([]);
      expect((await t.go('boss@x.io', 'POST', `/api/requests/${made.request.id}/undo`)).statusCode).toBe(200);
      expect(t.requests.get(made.request.id)).toBeNull();
      expect((await t.go('boss@x.io', 'GET', '/api/albums/1')).json().status).toBeNull();
    });
    test('is refused once the request may be on its way', async () => {
      const t = await app({ undoMs });
      const { id } = (await ask(t, 'boss@x.io')).json().request;
      t.requests.wake();
      expect(t.requests.due()).toHaveLength(1);
      const late = await t.go('boss@x.io', 'POST', `/api/requests/${id}/undo`);
      expect(late.statusCode).toBe(409);
      expect(late.json().error).toContain('too late');
      expect(t.requests.get(id)).not.toBeNull();
    });
    test('takes only that person off, even for a manager, and joining has no undo', async () => {
      const t = await app({ undoMs });
      const { id } = (await ask(t, 'boss@x.io')).json().request;
      expect((await ask(t, 'a@x.io')).json()).toMatchObject({ joined: true, undo: false });
      expect((await t.go('b@x.io', 'POST', `/api/requests/${id}/undo`)).statusCode).toBe(404);
      expect((await t.go('boss@x.io', 'POST', `/api/requests/${id}/undo`)).statusCode).toBe(200);
      expect(t.requests.get(id)!.requestedBy.map((p) => p.name)).toEqual(['a@x.io']);
    });
    test('admins are not told about a request that was undone, and the limit is given back', async () => {
      const sent: string[] = [];
      const t = await app({ undoMs, notifyFetch: async (_u, init) => { sent.push(String(init!.body)); return new Response(null, { status: 204 }); } });
      t.notifier.save('webhook', 'https://hook.test/x', ['pending']);
      const queued = () => t.db.prepare('SELECT * FROM outbox').all();
      const { id } = (await ask(t, 'a@x.io')).json().request;
      await t.notifier.flush();
      expect(sent).toEqual([]);
      expect(queued()).toHaveLength(1);
      await t.go('a@x.io', 'POST', `/api/requests/${id}/undo`);
      expect(queued()).toEqual([]);
      expect(t.requests.recent(t.db.prepare("SELECT id FROM user WHERE email='a@x.io'").get()!.id as number, 7)).toBe(0);
      // Kept in the database, so a restart does not lose it.
      await ask(t, 'a@x.io');
      t.db.prepare('UPDATE outbox SET next_try_at=0').run();
      await t.notifier.flush();
      expect(sent).toHaveLength(1);
      expect(JSON.parse(sent[0]!)).toMatchObject({ event: 'pending', title: 'In Rainbows' });
      expect(JSON.parse(sent[0]!)).not.toHaveProperty('requestId');
    });
  });
});
