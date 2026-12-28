import { describe, expect, test } from 'vitest';
import { openDb } from '../db.ts';
import { PASSWORD, sameSite, testApp } from '../testing.ts';
import { hashPassword, verifyPassword } from './passwords.ts';
import { createStore, LastAdminError } from './store.ts';
import { createThrottle } from './throttle.ts';

describe('passwords', () => {
  test('verify, and differ each time', async () => {
    const [a, b] = await Promise.all([hashPassword('pässword 123'), hashPassword('pässword 123')]);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword('pässword 123', a)).toBe(true);
    expect(await verifyPassword('wrong', a)).toBe(false);
    expect(await verifyPassword('anything', null)).toBe(false);
  });
  test('many at once all finish', async () => {
    const h = await hashPassword('x');
    expect(await Promise.all(Array.from({ length: 12 }, () => verifyPassword('x', h)))).toEqual(Array(12).fill(true));
  });
});

describe('throttle', () => {
  test('allows the limit, then says how long to wait', () => {
    let t = 0;
    const th = createThrottle(2, 10_000, () => t);
    expect([th.hit('a'), th.hit('a'), th.hit('a'), th.hit('b')]).toEqual([0, 0, 10, 0]);
    t = 10_001;
    expect(th.hit('a')).toBe(0);
  });
});

describe('setup', () => {
  const body = { name: 'Sam', email: 'Sam@X.io ', password: PASSWORD };
  const post = (t: Awaited<ReturnType<typeof testApp>>, payload: object, remoteAddress = '10.0.0.1') =>
    t.app.inject({ method: 'POST', url: '/api/setup', payload, headers: sameSite, remoteAddress });

  test('makes the first person the admin, signs them in and closes', async () => {
    const t = await testApp();
    expect((await t.app.inject('/api/status')).json()).toEqual({ setupNeeded: true, user: null, plex: false, oidc: null });
    const ok = await post(t, body);
    expect(ok.json().user).toMatchObject({ email: 'sam@x.io', admin: true });
    expect(ok.cookies[0]).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
    expect((await post(t, { ...body, email: 'late@x.io' })).statusCode).toBe(409);
    expect((await t.login('late@x.io')).statusCode).toBe(401);
    expect((await t.app.inject('/api/status')).json().setupNeeded).toBe(false);
  });
  test('two at once create one admin', async () => {
    const t = await testApp();
    const codes = (await Promise.all([post(t, body), post(t, { ...body, email: 'other@x.io' })])).map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 409]);
  });
  test('another website cannot do it through the browser of someone at home', async () => {
    const t = await testApp();
    for (const headers of [{ 'sec-fetch-site': 'cross-site' }, { origin: 'https://evil.test' }, {}]) expect((await t.app.inject({ method: 'POST', url: '/api/setup', payload: body, headers })).statusCode).toBe(403);
    expect((await t.app.inject('/api/status')).json().setupNeeded).toBe(true);
  });
  test('repeated tries are limited', async () => {
    const t = await testApp();
    for (let i = 0; i < 60; i++) await post(t, { ...body, email: 'nope' });
    expect((await post(t, body)).statusCode).toBe(429);
  });
  test('explains what is wrong', async () => {
    const t = await testApp();
    expect((await post(t, { ...body, password: 'short' })).json().error).toContain('10 characters');
    expect((await post(t, { ...body, email: 'nope' })).json().error).toContain('valid email');
  });
});

describe('sign-in', () => {
  test('gives the same answer for unknown email, wrong password and disabled account', async () => {
    const t = await testApp();
    await t.addUser('admin@x.io', 'admin');
    await t.addUser('a@x.io');
    const off = await t.addUser('off@x.io');
    t.store.updateUser(off.id, { disabled: true });
    const answers = await Promise.all([t.login('nobody@x.io'), t.login('a@x.io', 'wrong'), t.login('off@x.io')]);
    expect(new Set(answers.map((r) => `${r.statusCode} ${r.body}`)).size).toBe(1);
    expect(answers[0]!.statusCode).toBe(401);
    expect((await t.login('A@X.IO')).statusCode).toBe(200);
  });
  test('stops repeated guesses at an account, wherever they come from', async () => {
    const t = await testApp();
    await t.addUser('a@x.io');
    await t.addUser('b@x.io');
    for (let i = 0; i < 10; i++) expect((await t.login('a@x.io', 'wrong', `10.0.0.${i}`, { 'x-forwarded-for': `1.1.1.${i}` })).statusCode).toBe(401);
    const res = await t.login('a@x.io', PASSWORD, '10.0.1.1', { 'x-forwarded-for': '9.9.9.9' });
    expect(res.statusCode).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect((await t.login('b@x.io')).statusCode).toBe(200);
  });
  test('a stranger cannot lock someone out of a device they have used', async () => {
    const t = await testApp();
    await t.addUser('a@x.io');
    await t.addUser('b@x.io');
    const device = async (email: string) => { const c = (await t.login(email)).cookies.find((x) => x.name === 'encorr-device')!; return { cookie: `${c.name}=${c.value}` }; };
    const [mine, other] = [await device('a@x.io'), await device('b@x.io')];
    for (let i = 0; i < 10; i++) await t.login('a@x.io', 'wrong');
    expect((await t.login('a@x.io')).statusCode).toBe(429);
    // Knowing a different account, or making the cookie up, does not help.
    expect((await t.login('a@x.io', PASSWORD, '10.0.0.1', other)).statusCode).toBe(429);
    expect((await t.login('a@x.io', PASSWORD, '10.0.0.1', { cookie: 'encorr-device=1.made-up' })).statusCode).toBe(429);
    // The cookie alone gives no access, and has a limit of its own.
    expect((await t.app.inject({ url: '/api/me/sessions', headers: mine })).statusCode).toBe(401);
    expect((await t.login('a@x.io', PASSWORD, '10.0.0.1', mine)).statusCode).toBe(200);
    for (let i = 0; i < 9; i++) await t.login('a@x.io', 'wrong', '10.0.0.1', mine);
    expect((await t.login('a@x.io', PASSWORD, '10.0.0.1', mine)).statusCode).toBe(429);
  });
  test('guessing across many accounts is limited too', async () => {
    const t = await testApp();
    const codes = (await Promise.all(Array.from({ length: 61 }, (_, i) => t.login(`n${i}@x.io`, 'wrong')))).map((r) => r.statusCode);
    expect(codes.filter((c) => c === 429)).toHaveLength(1);
  });
  test('shows the real address behind a proxy at home, and ignores claims from the internet', async () => {
    const t = await testApp();
    await t.addUser('a@x.io');
    const seen = async (from: string, forwarded: string) => { await t.login('a@x.io', PASSWORD, from, { 'x-forwarded-for': forwarded }); return t.db.prepare('SELECT ip FROM session ORDER BY rowid DESC').get()?.ip; };
    expect(await seen('172.18.0.2', '6.6.6.6, 7.7.7.7')).toBe('7.7.7.7');
    expect(await seen('8.8.8.8', '6.6.6.6')).toBe('8.8.8.8');
  });
  test('cookies are secure over HTTPS and still work over home HTTP', async () => {
    // One install, opened both ways: through a proxy with HTTPS, and at its own address at home.
    const t = await testApp();
    await t.addUser('a@x.io');
    const home = (await t.login('a@x.io')).cookies[0]!;
    expect(home.name).toBe('encorr');
    // A browser drops a secure cookie on plain HTTP without a word, so the person would never be signed in.
    expect(home.secure).toBeFalsy();
    const away = (await t.login('a@x.io', PASSWORD, '172.18.0.2', { 'x-forwarded-proto': 'https' })).cookies[0]!;
    expect(away).toMatchObject({ name: '__Host-encorr', secure: true, httpOnly: true, path: '/' });
    const user = async (headers: Record<string, string>) => (await t.app.inject({ url: '/api/status', remoteAddress: '172.18.0.2', headers })).json().user;
    expect(await user({ cookie: `${home.name}=${home.value}` })).toMatchObject({ email: 'a@x.io' });
    expect(await user({ cookie: `${away.name}=${away.value}`, 'x-forwarded-proto': 'https' })).toMatchObject({ email: 'a@x.io' });
  });
  test('the database never holds a usable token', async () => {
    const t = await testApp();
    await t.addUser('a@x.io');
    const token = (await t.login('a@x.io')).cookies[0]!.value;
    expect(JSON.stringify(t.db.prepare('SELECT id, hex(token_hash) h FROM session').all())).not.toContain(token);
  });
});

describe('sessions', () => {
  test('signing out ends the session on the server', async () => {
    const t = await testApp();
    await t.addUser('a@x.io');
    const headers = await t.as('a@x.io');
    await t.app.inject({ method: 'POST', url: '/api/auth/logout', headers });
    expect((await t.app.inject({ url: '/api/me/sessions', headers })).statusCode).toBe(401);
  });
  test('changing the password signs out other devices only', async () => {
    const t = await testApp();
    await t.addUser('a@x.io');
    const [here, there] = [await t.as('a@x.io'), await t.as('a@x.io')];
    const change = (current: string) => t.app.inject({ method: 'POST', url: '/api/me/password', headers: here, payload: { current, password: 'a brand new one' } });
    expect((await change('wrong')).statusCode).toBe(403);
    expect((await change(PASSWORD)).statusCode).toBe(200);
    expect((await t.app.inject({ url: '/api/me/sessions', headers: here })).json().sessions).toHaveLength(1);
    expect((await t.app.inject({ url: '/api/me/sessions', headers: there })).statusCode).toBe(401);
    expect((await t.login('a@x.io', 'a brand new one')).statusCode).toBe(200);
  });
  test("nobody can end someone else's session", async () => {
    const t = await testApp();
    await t.addUser('a@x.io');
    const b = await t.addUser('b@x.io');
    const [a] = [await t.as('a@x.io'), await t.as('b@x.io')];
    const target = t.store.listSessions(b.id)[0]!.id;
    expect((await t.app.inject({ method: 'DELETE', url: `/api/me/sessions/${target}`, headers: a })).statusCode).toBe(404);
    expect(t.store.listSessions(b.id)).toHaveLength(1);
  });
  test('expire when unused, and after 180 days regardless', () => {
    const DAY = 86_400_000;
    let t = 1_800_000_000_000;
    const store = createStore(openDb(':memory:'), () => t);
    const u = store.createUser({ email: 'a@x.io', name: 'A', passwordHash: null, groupId: 3 });
    const idle = store.createSession(u.id, '', '');
    t += 31 * DAY;
    expect(store.useSession(idle)).toBeNull();
    const busy = store.createSession(u.id, '', '');
    let days = 0;
    while (store.useSession(busy)) { t += 10 * DAY; days += 10; }
    expect(days).toBe(180);
  });
  test('disabling an account signs it out, and the last admin is protected', async () => {
    const t = await testApp();
    const admin = await t.addUser('admin@x.io', 'admin');
    const u = await t.addUser('a@x.io');
    const headers = await t.as('a@x.io');
    t.store.updateUser(u.id, { disabled: true });
    expect((await t.app.inject({ url: '/api/me/sessions', headers })).statusCode).toBe(401);
    expect(() => t.store.updateUser(admin.id, { groupId: 3 })).toThrow(LastAdminError);
    expect(() => t.store.updateUser(admin.id, { disabled: true })).toThrow(LastAdminError);
    await t.addUser('admin2@x.io', 'admin');
    expect(() => t.store.updateUser(admin.id, { groupId: 3 })).not.toThrow();
  });
});
