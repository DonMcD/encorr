import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { MIGRATIONS, openDb } from '../db.ts';
import { PASSWORD, sameSite, testApp } from '../testing.ts';
import { createPeople, DAY } from './store.ts';

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
const NEW = 'another long password';

async function app() {
  const t = await testApp();
  const ids: Record<string, number> = {};
  for (const [e, r] of [['admin@x.io', 'admin'], ['boss@x.io', 'manager'], ['a@x.io', 'user']] as const) ids[e] = (await t.addUser(e, r)).id;
  const cookies: Record<string, Record<string, string>> = {};
  const go = async (who: string | null, method: Method, url: string, payload?: object) =>
    t.app.inject({ method, url, headers: who ? (cookies[who] ??= await t.as(who)) : sameSite, ...(payload ? { payload } : {}) });
  const invite = async (groupId = 3, by = 'admin@x.io') => (await go(by, 'POST', '/api/invites', { groupId, note: 'Kim' })).json().token as string;
  const join_ = (token: string, email = 'new@x.io') => go(null, 'POST', '/api/links/use', { token, name: 'Kim', email, password: NEW });
  return { ...t, ids, go, invite, join: join_ };
}

function memory() {
  let t = 1_800_000_000_000;
  const db = openDb(':memory:');
  db.exec("INSERT INTO user(email,name,password_hash,group_id,created_at) VALUES('a','A','h',1,0),('b','B','h',3,0),('c','C','h',1,0)");
  return { db, people: createPeople(db, () => t), now: () => t, pass: (ms: number) => { t += ms; } };
}

describe('invites', () => {
  test('sign the person in once, in the chosen group', async () => {
    const t = await app();
    const token = await t.invite(2);
    expect((await t.go('admin@x.io', 'GET', '/api/people')).json().invites).toMatchObject([{ group: 'Managers', note: 'Kim' }]);
    expect((await t.go(null, 'POST', '/api/links/check', { token })).json()).toEqual({ kind: 'invite' });
    const joined = await t.join(token, 'New@X.io');
    expect(joined.statusCode).toBe(200);
    expect(joined.cookies[0]).toMatchObject({ httpOnly: true });
    const list = (await t.go('admin@x.io', 'GET', '/api/people')).json();
    expect(list.people.find((p: { email: string }) => p.email === 'new@x.io')).toMatchObject({ group: 'Managers', limit: { mode: 'group' }, admin: false });
    expect(list.invites).toEqual([]);
    expect((await t.join(token, 'again@x.io')).statusCode).toBe(410);
    expect((await t.login('new@x.io', NEW)).statusCode).toBe(200);
  });
  test('two people using one link at once make one account', async () => {
    const t = await app();
    const token = await t.invite();
    const codes = (await Promise.all([t.join(token, 'one@x.io'), t.join(token, 'two@x.io')])).map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 410]);
  });
  test('a taken email or bad password leaves the link working', async () => {
    const t = await app();
    const token = await t.invite();
    expect((await t.join(token, 'A@x.io')).statusCode).toBe(409);
    expect((await t.go(null, 'POST', '/api/links/use', { token, name: 'K', email: 'k@x.io', password: 'short' })).statusCode).toBe(400);
    expect((await t.join(token)).statusCode).toBe(200);
  });
  test('can be cancelled, are never stored as text, and guessing is limited', async () => {
    const t = await app();
    const token = await t.invite();
    const row = t.db.prepare('SELECT * FROM link').get()!;
    expect(JSON.stringify({ ...row, token_hash: Buffer.from(row.token_hash as Uint8Array).toString('latin1') })).not.toContain(token);
    expect(JSON.stringify(t.db.prepare('SELECT * FROM audit').all())).not.toContain(token);
    expect((await t.go('admin@x.io', 'DELETE', `/api/invites/${row.id}`)).statusCode).toBe(200);
    expect((await t.join(token)).statusCode).toBe(410);
    for (let i = 0; i < 30; i++) await t.go(null, 'POST', '/api/links/check', { token: `x${i}` });
    expect((await t.go(null, 'POST', '/api/links/check', { token })).statusCode).toBe(429);
  });
  test('stop working after a week, or when the admin who made them loses that power', () => {
    const m = memory();
    const token = m.people.invite(3, 1, '');
    const other = m.people.invite(1, 3, '');
    m.pass(7 * DAY - 1);
    expect(m.people.checkLink(token)).toEqual({ kind: 'invite', groupId: 1 });
    m.db.exec("UPDATE user SET group_id=3 WHERE id=3");
    expect(m.people.checkLink(token)).toBeNull();
    expect(m.people.invites()).toHaveLength(1);
    m.pass(1);
    expect(m.people.checkLink(other)).toBeNull();
    expect(m.people.invites()).toEqual([]);
  });
});

describe('password reset links', () => {
  test('set a new password and sign out every device', async () => {
    const t = await app();
    const old = await t.as('a@x.io');
    const token = (await t.go('admin@x.io', 'POST', `/api/people/${t.ids['a@x.io']}/reset`)).json().token;
    expect((await t.go(null, 'POST', '/api/links/check', { token })).json()).toEqual({ kind: 'reset', email: 'a@x.io' });
    const used = await t.go(null, 'POST', '/api/links/use', { token, password: NEW });
    expect(used.statusCode).toBe(200);
    expect((await t.app.inject({ url: '/api/me/requests', headers: old })).statusCode).toBe(401);
    expect((await t.login('a@x.io')).statusCode).toBe(401);
    expect((await t.login('a@x.io', NEW)).statusCode).toBe(200);
    expect((await t.go(null, 'POST', '/api/links/use', { token, password: PASSWORD })).statusCode).toBe(410);
  });
  test('only the newest works, for a day, and not for a disabled account', () => {
    const m = memory();
    const first = m.people.resetLink(1, 2);
    const second = m.people.resetLink(1, 2);
    expect(m.people.checkLink(first)).toBeNull();
    expect(m.people.checkLink(second)).toMatchObject({ kind: 'reset', userId: 2 });
    m.db.exec('UPDATE user SET disabled=1 WHERE id=2');
    expect(m.people.checkLink(second)).toBeNull();
    m.db.exec('UPDATE user SET disabled=0 WHERE id=2');
    m.pass(DAY);
    expect(m.people.checkLink(second)).toBeNull();
  });
});

describe('managing people', () => {
  test('is closed to members and managers', async () => {
    const t = await app();
    const id = t.ids['a@x.io'];
    const calls: [Method, string, object?][] = [['GET', '/api/people'], ['PATCH', `/api/people/${id}`, { groupId: 1 }], ['DELETE', `/api/people/${id}`], ['POST', `/api/people/${id}/reset`], ['POST', '/api/invites', { groupId: 1 }],
      ['POST', '/api/groups', {}], ['PUT', '/api/groups/3', {}], ['DELETE', '/api/groups/3'], ['PUT', '/api/settings/default-group', { id: 2 }], ['GET', '/api/settings/sign-in'], ['PUT', '/api/settings/sign-in/plex', {}], ['PUT', '/api/settings/sign-in/oidc', {}], ['DELETE', '/api/settings/sign-in/oidc'], ['GET', '/api/activity'], ['GET', '/api/settings/notifications'], ['PUT', '/api/settings/notifications/discord', {}], ['POST', '/api/settings/notifications/discord/test', {}]];
    for (const who of ['boss@x.io', 'a@x.io']) for (const [m, u, b] of calls) expect((await t.go(who, m, u, b)).statusCode, `${who} ${m} ${u}`).toBe(403);
    for (const [m, u, b] of calls) expect((await t.go(null, m, u, b)).statusCode, `nobody ${m} ${u}`).toBe(401);
  });
  test('an admin cannot lock themselves out', async () => {
    const t = await app();
    const me = `/api/people/${t.ids['admin@x.io']}`;
    expect((await t.go('admin@x.io', 'PATCH', me, { groupId: 3 })).statusCode).toBe(409);
    expect((await t.go('admin@x.io', 'PATCH', me, { disabled: true })).statusCode).toBe(409);
    expect((await t.go('admin@x.io', 'DELETE', me)).statusCode).toBe(409);
    expect((await t.go('admin@x.io', 'PATCH', me, { options: { qualityProfileId: 2 } })).statusCode).toBe(200);
  });
  test('disabling signs the person out, and unknown fields are refused', async () => {
    const t = await app();
    const url = `/api/people/${t.ids['a@x.io']}`;
    expect((await t.go('a@x.io', 'GET', '/api/me/requests')).statusCode).toBe(200);
    expect((await t.go('admin@x.io', 'PATCH', url, { disabled: true })).statusCode).toBe(200);
    expect((await t.go('a@x.io', 'GET', '/api/me/requests')).statusCode).toBe(401);
    expect((await t.go('admin@x.io', 'POST', `${url}/reset`)).statusCode).toBe(409);
    expect((await t.go('admin@x.io', 'PATCH', url, { password_hash: 'x' })).statusCode).toBe(400);
    expect((await t.go('admin@x.io', 'PATCH', '/api/people/999', {})).statusCode).toBe(404);
  });
  test('deleting removes their waiting requests, but not shared or sent ones', async () => {
    const t = await app();
    await t.addUser('b@x.io');
    for (const id of [1, 2, 3]) await t.go('a@x.io', 'POST', '/api/requests', { kind: 'album', id });
    await t.go('b@x.io', 'POST', '/api/requests', { kind: 'album', id: 2 });
    t.requests.update(3, { status: 'sent' });
    expect((await t.go('admin@x.io', 'DELETE', `/api/people/${t.ids['a@x.io']}`)).statusCode).toBe(200);
    expect(t.requests.list({ limit: 10 }).map((r) => [r.id, r.requestedBy.map((p) => p.name)])).toEqual([[3, []], [2, ['b@x.io']]]);
    expect((await t.go('admin@x.io', 'GET', '/api/activity')).json().activity[0]).toMatchObject({ action: 'person_deleted', name: 'admin@x.io', detail: { name: 'a@x.io' } });
  });
  test('activity comes in pages and is kept for 180 days', async () => {
    const m = memory();
    for (let i = 0; i < 5; i++) m.db.prepare("INSERT INTO audit(at,action,detail,ip) VALUES(?,'login','{}','')").run(m.now() - (i < 2 ? 181 : 1) * DAY);
    m.people.tidy();
    expect(m.people.activity(Number.MAX_SAFE_INTEGER, 2).map((a) => a.id)).toEqual([5, 4]);
    expect(m.people.activity(4, 2).map((a) => a.id)).toEqual([3]);
  });
});

describe('groups and permissions', () => {
  const group = { name: 'Friends', permissions: ['request.albums', 'auto.albums'], limit: { count: 5, days: 30 }, options: { qualityProfileId: 2 } };
  test('a group sets what its people can do, and exceptions win for one person', async () => {
    const t = await app();
    const { id } = (await t.go('admin@x.io', 'POST', '/api/groups', group)).json();
    const a = `/api/people/${t.ids['a@x.io']}`;
    const status = async () => (await t.go('a@x.io', 'GET', '/api/status')).json().user;
    expect((await t.go('admin@x.io', 'PATCH', a, { groupId: id })).statusCode).toBe(200);
    expect(await status()).toMatchObject({ group: 'Friends', admin: false, permissions: ['request.albums', 'auto.albums'] });
    expect((await t.go('a@x.io', 'POST', '/api/requests', { kind: 'artist', id: 9, monitor: 'all' })).statusCode).toBe(403);
    expect((await t.go('a@x.io', 'POST', '/api/requests', { kind: 'album', id: 1 })).json().request.status).toBe('approved');
    expect((await t.go('a@x.io', 'GET', '/api/me/requests')).json()).toEqual({ limit: { count: 5, days: 30, left: 4 }, waiting: 0 });
    await t.go('admin@x.io', 'PATCH', a, { exceptions: { 'request.artists': true, 'auto.albums': false, 'activity.view': true }, limit: { mode: 'none' } });
    expect((await status()).permissions).toEqual(['request.albums', 'request.artists', 'activity.view']);
    expect((await t.go('a@x.io', 'GET', '/api/activity')).statusCode).toBe(200);
    expect((await t.go('a@x.io', 'GET', '/api/me/requests')).json().limit).toBeNull();
    // Changing the group reaches people who are already signed in.
    await t.go('admin@x.io', 'PUT', `/api/groups/${id}`, { ...group, permissions: ['requests.manage'] });
    expect((await status()).permissions).toEqual(['request.artists', 'requests.view', 'requests.manage', 'activity.view']);
  });
  test('people options fall back to the group', async () => {
    const t = await app();
    const { id } = (await t.go('admin@x.io', 'POST', '/api/groups', group)).json();
    const a = t.ids['a@x.io']!;
    await t.go('admin@x.io', 'PATCH', `/api/people/${a}`, { groupId: id, options: { metadataProfileId: 3 } });
    expect(t.people.options(a)).toEqual({ qualityProfileId: 2, metadataProfileId: 3 });
  });
  test('nobody can give or take over more access than they have', async () => {
    const t = await app();
    const helper = (await t.go('admin@x.io', 'POST', '/api/groups', { name: 'Helpers', permissions: ['request.albums', 'request.artists', 'people.manage'], limit: null, options: {} })).json().id;
    await t.addUser('h@x.io');
    const h = t.store.findLogin('h@x.io')!.user.id;
    await t.go('admin@x.io', 'PATCH', `/api/people/${h}`, { groupId: helper });
    const [a, boss, admin] = ['a@x.io', 'boss@x.io', 'admin@x.io'].map((e) => `/api/people/${t.ids[e]}`);
    expect((await t.go('h@x.io', 'PATCH', a!, { limit: { mode: 'own', count: 1, days: 7 } })).statusCode).toBe(200);
    for (const c of [{ groupId: 1 }, { groupId: 2 }, { exceptions: { 'requests.manage': true } }]) expect((await t.go('h@x.io', 'PATCH', a!, c)).statusCode, JSON.stringify(c)).toBe(403);
    for (const who of [boss!, admin!]) {
      expect((await t.go('h@x.io', 'PATCH', who, { disabled: true })).statusCode).toBe(403);
      expect((await t.go('h@x.io', 'POST', `${who}/reset`)).statusCode).toBe(403);
      expect((await t.go('h@x.io', 'DELETE', who)).statusCode).toBe(403);
    }
    expect((await t.go('h@x.io', 'PATCH', `/api/people/${h}`, { exceptions: { 'settings.manage': true } })).statusCode).toBe(409);
    expect((await t.go('h@x.io', 'POST', '/api/invites', { groupId: 1 })).statusCode).toBe(403);
    expect((await t.go('h@x.io', 'POST', '/api/groups', group)).statusCode).toBe(403);
    // A reset link stops working once its target has more access than its maker.
    const token = (await t.go('h@x.io', 'POST', `${a}/reset`)).json().token;
    expect(t.people.checkLink(token)).toMatchObject({ kind: 'reset' });
    await t.go('admin@x.io', 'PATCH', a!, { groupId: 1 });
    expect(t.people.checkLink(token)).toBeNull();
  });
  test('people who may only invite see their own invites and nobody else', async () => {
    const t = await app();
    await t.invite();
    await t.go('admin@x.io', 'PATCH', `/api/people/${t.ids['a@x.io']}`, { exceptions: { 'people.invite': true } });
    const token = await t.invite(3, 'a@x.io');
    const seen = (await t.go('a@x.io', 'GET', '/api/people')).json();
    expect(seen).toMatchObject({ people: [], invites: [{ group: 'Members' }] });
    expect(seen.invites).toHaveLength(1);
    expect(seen.groups.filter((g: { usable: boolean }) => g.usable).map((g: { name: string }) => g.name)).toEqual(['Members']);
    await t.go('admin@x.io', 'PATCH', `/api/people/${t.ids['a@x.io']}`, { exceptions: {} });
    expect((await t.join(token)).statusCode).toBe(410);
  });
  test('the Admins group, the default group and groups in use are protected', async () => {
    const t = await app();
    const codes = async (id: number) => [(await t.go('admin@x.io', 'PUT', `/api/groups/${id}`, group)).statusCode, (await t.go('admin@x.io', 'DELETE', `/api/groups/${id}`)).statusCode];
    expect(await codes(1)).toEqual([409, 409]);
    expect((await t.go('admin@x.io', 'DELETE', '/api/groups/2')).statusCode).toBe(409);
    const { id } = (await t.go('admin@x.io', 'POST', '/api/groups', group)).json();
    expect((await t.go('admin@x.io', 'POST', '/api/groups', { ...group, name: 'friends' })).statusCode).toBe(409);
    expect((await t.go('admin@x.io', 'POST', '/api/groups', { ...group, name: 'X', permissions: ['everything'] })).statusCode).toBe(400);
    expect((await t.go('admin@x.io', 'PUT', '/api/settings/default-group', { id: 1 })).statusCode).toBe(400);
    expect((await t.go('admin@x.io', 'PUT', '/api/settings/default-group', { id })).statusCode).toBe(200);
    expect((await t.go('admin@x.io', 'DELETE', `/api/groups/${id}`)).statusCode).toBe(409);
    await t.go('admin@x.io', 'PUT', '/api/settings/default-group', { id: 3 });
    expect((await t.go('admin@x.io', 'DELETE', `/api/groups/${id}`)).statusCode).toBe(200);
  });
});

test('upgrading from roles keeps what everyone could do', () => {
  const dir = mkdtempSync(join(tmpdir(), 'encorr-'));
  try {
    const path = join(dir, 'encorr.db');
    const old = openDb(path, MIGRATIONS.slice(0, 3));
    old.exec(`INSERT INTO user(email,name,password_hash,role,created_at,auto_approve,limit_count,limit_days,options) VALUES
        ('a','A','h','admin',0,'none',NULL,7,'{}'),('b','B','h','manager',0,'none',NULL,7,'{}'),('c','C','h','user',0,'albums',3,30,'{"qualityProfileId":2}'),('d','D','h','user',0,'none',NULL,7,'{}');
      INSERT INTO setting VALUES('new_member','{"autoApprove":"all","limitCount":4,"limitDays":14}');
      INSERT INTO session VALUES('s',x'01',3,0,0,9e15,'','');
      INSERT INTO link VALUES('l',x'02','invite','manager','',NULL,1,0,9000000000000000);`.replace('9e15', '9000000000000000'));
    old.close();
    const db = openDb(path);
    const people = createPeople(db);
    const [a, b, c, d] = people.list();
    expect(a).toMatchObject({ admin: true, group: 'Admins' });
    expect(b).toMatchObject({ group: 'Managers', limit: { mode: 'group' } });
    expect(b!.permissions).toEqual(['request.albums', 'request.artists', 'request.options', 'auto.albums', 'auto.artists', 'requests.view', 'requests.manage']);
    expect(c).toMatchObject({ permissions: ['request.albums', 'request.artists', 'auto.albums'], limit: { mode: 'own', count: 3, days: 30 }, options: { qualityProfileId: 2 }, lastSeenAt: 0 });
    expect(d).toMatchObject({ permissions: ['request.albums', 'request.artists'], limit: { mode: 'none' } });
    expect(people.defaultGroup()).toMatchObject({ name: 'Members', permissions: ['request.albums', 'request.artists', 'auto.albums', 'auto.artists'], limit: { count: 4, days: 14 } });
    expect(people.invites()).toMatchObject([{ group: 'Managers' }]);
    db.close();
  } finally { rmSync(dir, { recursive: true }); }
});
