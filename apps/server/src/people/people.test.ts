import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, test } from 'vitest';
import { openDb } from '../db.ts';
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
  const invite = async (role = 'user', by = 'admin@x.io') => (await go(by, 'POST', '/api/invites', { role, note: 'Kim' })).json().token as string;
  const join_ = (token: string, email = 'new@x.io') => go(null, 'POST', '/api/links/use', { token, name: 'Kim', email, password: NEW });
  return { ...t, ids, go, invite, join: join_ };
}

function memory() {
  let t = 1_800_000_000_000;
  const db = openDb(':memory:');
  db.exec("INSERT INTO user(email,name,password_hash,role,created_at) VALUES('a','A','h','admin',0),('b','B','h','user',0),('c','C','h','admin',0)");
  return { db, people: createPeople(db, () => t), now: () => t, pass: (ms: number) => { t += ms; } };
}

describe('invites', () => {
  test('sign the person in once, with the role and the new-member rules', async () => {
    const t = await app();
    await t.go('admin@x.io', 'PUT', '/api/settings/new-member', { autoApprove: 'albums', limitCount: 3, limitDays: 30 });
    const token = await t.invite('manager');
    expect((await t.go('admin@x.io', 'GET', '/api/people')).json().invites).toMatchObject([{ role: 'manager', note: 'Kim' }]);
    expect((await t.go(null, 'POST', '/api/links/check', { token })).json()).toEqual({ kind: 'invite' });
    const joined = await t.join(token, 'New@X.io');
    expect(joined.statusCode).toBe(200);
    expect(joined.cookies[0]).toMatchObject({ httpOnly: true });
    const list = (await t.go('admin@x.io', 'GET', '/api/people')).json();
    expect(list.people.find((p: { email: string }) => p.email === 'new@x.io')).toMatchObject({ role: 'manager', autoApprove: 'albums', limitCount: 3, limitDays: 30 });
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
  test('stop working after a week, or when the admin who made them loses that role', () => {
    const m = memory();
    const token = m.people.invite(3, 'admin', '');
    const other = m.people.invite(1, 'user', '');
    m.pass(7 * DAY - 1);
    expect(m.people.checkLink(token)).toEqual({ kind: 'invite', role: 'admin' });
    m.db.exec("UPDATE user SET role='user' WHERE id=3");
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
  test('is for admins only', async () => {
    const t = await app();
    const id = t.ids['a@x.io'];
    const calls: [Method, string, object?][] = [['GET', '/api/people'], ['PATCH', `/api/people/${id}`, { role: 'admin' }], ['DELETE', `/api/people/${id}`], ['POST', `/api/people/${id}/reset`], ['POST', '/api/invites', { role: 'admin' }],
      ['PUT', '/api/settings/new-member', {}], ['GET', '/api/activity'], ['GET', '/api/settings/notifications'], ['PUT', '/api/settings/notifications/discord', {}], ['POST', '/api/settings/notifications/discord/test', {}]];
    for (const who of ['boss@x.io', 'a@x.io']) for (const [m, u, b] of calls) expect((await t.go(who, m, u, b)).statusCode, `${who} ${m} ${u}`).toBe(403);
    for (const [m, u, b] of calls) expect((await t.go(null, m, u, b)).statusCode, `nobody ${m} ${u}`).toBe(401);
  });
  test('an admin cannot lock themselves out', async () => {
    const t = await app();
    const me = `/api/people/${t.ids['admin@x.io']}`;
    expect((await t.go('admin@x.io', 'PATCH', me, { role: 'user' })).statusCode).toBe(409);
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

test('a database from before this version keeps its accounts and requests', () => {
  const dir = mkdtempSync(join(tmpdir(), 'encorr-'));
  try {
    const path = join(dir, 'encorr.db');
    // Undo the newest step to get back to the earlier shape.
    openDb(path).close();
    const old = new DatabaseSync(path);
    old.exec(`DROP TABLE link; DROP TABLE outbox; ${['auto_approve', 'limit_count', 'limit_days', 'options'].map((c) => `ALTER TABLE user DROP COLUMN ${c};`).join('')} PRAGMA user_version=2;
      INSERT INTO user(email,name,role,created_at) VALUES('a','A','admin',0);`);
    old.close();
    const db = openDb(path);
    expect(createPeople(db).list()).toMatchObject([{ email: 'a', autoApprove: 'none', limitCount: null, limitDays: 7, options: {} }]);
    db.close();
  } finally { rmSync(dir, { recursive: true }); }
});
