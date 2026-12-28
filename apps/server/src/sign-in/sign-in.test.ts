import { createHash, generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto';
import { describe, expect, test, vi } from 'vitest';
import { PASSWORD, sameSite, testApp } from '../testing.ts';
import { groupFrom } from './oidc.ts';

const ISSUER = 'https://id.example';
const b64 = (v: string | Buffer) => Buffer.from(v).toString('base64url');
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const strangers = generateKeyPairSync('rsa', { modulusLength: 2048 });

/** An OpenID Connect service that checks PKCE and really signs its tokens. */
function fakeOidc() {
  const s = { issuer: ISSUER, algs: ['RS256'], user: { sub: 'u1', email: 'kim@x.io', name: 'Kim', groups: [] as string[] } as Record<string, unknown>, claims: {} as Record<string, unknown>, key: keys.privateKey as KeyObject, seen: [] as string[] };
  const codes = new Map<string, { nonce: string; challenge: string }>();
  const fetch_ = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    s.seen.push(`${url} ${init.body ?? ''} ${new Headers(init.headers).get('authorization') ?? ''}`);
    if (url.pathname === `${new URL(s.issuer).pathname.replace(/\/$/, '')}/.well-known/openid-configuration`) {
      return Response.json({ issuer: s.issuer, authorization_endpoint: `${ISSUER}/auth`, token_endpoint: `${ISSUER}/token`, jwks_uri: `${ISSUER}/keys`, userinfo_endpoint: `${ISSUER}/me`, response_types_supported: ['code'], id_token_signing_alg_values_supported: s.algs, scopes_supported: ['openid', 'groups'] });
    }
    if (url.pathname === '/keys') return Response.json({ keys: [{ ...keys.publicKey.export({ format: 'jwk' }), kid: 'k', alg: 'RS256', use: 'sig' }] });
    if (url.pathname === '/me') return Response.json(s.user);
    const body = new URLSearchParams(String(init.body));
    const code = codes.get(body.get('code')!);
    codes.delete(body.get('code')!);
    if (!code || createHash('sha256').update(body.get('code_verifier')!).digest('base64url') !== code.challenge) return Response.json({ error: 'invalid_grant' }, { status: 400 });
    const now = Math.floor(Date.now() / 1000);
    const part = `${b64(JSON.stringify({ alg: 'RS256', kid: 'k' }))}.${b64(JSON.stringify({ iss: s.issuer, aud: 'encorr', sub: s.user.sub, iat: now, exp: now + 300, nonce: code.nonce, ...s.claims }))}`;
    return Response.json({ access_token: 'at', token_type: 'Bearer', id_token: `${part}.${sign('sha256', Buffer.from(part), s.key).toString('base64url')}` });
  }) as unknown as typeof fetch;
  /** What the browser brings back after signing in there. */
  const approve = (address: string) => {
    const q = new URL(address).searchParams;
    const code = randomUUID();
    codes.set(code, { nonce: q.get('nonce')!, challenge: q.get('code_challenge')! });
    return `?${new URLSearchParams({ code, state: q.get('state')!, iss: s.issuer })}`;
  };
  return { ...s, state: s, fetch: fetch_, approve };
}

/** Plex with two accounts. Only the owner and friends can reach the server. */
function fakePlex() {
  const s = { token: 'friend' as string | null, account: { id: 42, email: 'kim@x.io', username: 'kim' } as object, servers: [{ name: 'Home', clientIdentifier: 'srv', provides: 'server', owned: false }] as object[], seen: [] as { url: string; token: string | null }[] };
  const fetch_ = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname.replace('/api/v2', '');
    s.seen.push({ url, token: new Headers(init.headers).get('x-plex-token') });
    if (path === '/pins') return Response.json({ id: 7, code: 'pincode' }, { status: 201 });
    if (path === '/pins/7') return Response.json({ id: 7, code: 'pincode', authToken: s.token });
    return Response.json(path === '/user' ? s.account : s.servers);
  }) as unknown as typeof fetch;
  return { s, fetch: fetch_ };
}

async function setup() {
  const idp = fakeOidc();
  const plex = fakePlex();
  const t = await testApp({ oidcFetch: idp.fetch, plexFetch: plex.fetch });
  await t.addUser('admin@x.io', 'admin');
  await t.addUser('a@x.io');
  type Headers_ = Record<string, string>;
  const post = (url: string, payload: object, headers: Headers_ = sameSite) => t.app.inject({ method: 'POST', url, payload, headers });
  const withCookies = (headers: Headers_, r: { cookies: { name: string; value: string }[] }) => ({ ...headers, cookie: [headers.cookie, ...r.cookies.filter((c) => c.value).map((c) => `${c.name}=${c.value}`)].filter(Boolean).join('; ') });
  const start = async (provider: string, body: object = { for: 'signin' }, headers: Headers_ = sameSite) => { const r = await post(`/api/sign-in/${provider}/start`, body, headers); return { r, headers: withCookies(headers, r) }; };
  /** The whole trip: out to the service and back. */
  const go = async (provider: 'plex' | 'oidc', body: object = { for: 'signin' }, headers: Headers_ = sameSite) => {
    const s = await start(provider, body, headers);
    if (s.r.statusCode !== 200) return s.r;
    return post('/api/sign-in/finish', { search: provider === 'oidc' ? idp.approve(s.r.json().url) : '' }, s.headers);
  };
  const oidcSettings = { name: 'My Login', issuer: ISSUER, clientId: 'encorr', allowNew: true, groupsClaim: 'groups', groups: [] as { theirs: string; ours: number }[] };
  const save = async (c: object = {}, secret: string | undefined = 'hush') => t.app.inject({ method: 'PUT', url: '/api/settings/sign-in/oidc', headers: await t.as('admin@x.io'), payload: { settings: { ...oidcSettings, ...c }, ...(secret ? { secret } : {}) } });
  const savePlex = (c: object = {}) => t.plex.save({ serverId: 'srv', serverName: 'Home', allowNew: true, ...c });
  const who = async (r: { cookies: { name: string; value: string }[] }) => (await t.app.inject({ url: '/api/status', headers: withCookies({}, r) })).json().user;
  return { ...t, idp, plexState: plex.s, post, start, go, save, savePlex, who };
}

describe('single sign-on', () => {
  test('signs a new person up once, then recognises them even after their email changes', async () => {
    const t = await setup();
    expect((await t.save()).statusCode).toBe(200);
    const first = await t.go('oidc');
    expect(first.json()).toEqual({ next: '/' });
    expect(await t.who(first)).toMatchObject({ name: 'Kim', email: 'kim@x.io', group: 'Members' });
    t.idp.state.user = { sub: 'u1', email: 'other@x.io', name: 'Kim Two' };
    expect(await t.who(await t.go('oidc'))).toMatchObject({ email: 'kim@x.io' });
    expect(t.people.list()).toHaveLength(3);
  });
  test('a matching email never opens an existing account', async () => {
    const t = await setup();
    await t.save();
    t.idp.state.user = { sub: 'evil', email: 'ADMIN@x.io', name: 'Mallory' };
    const r = await t.go('oidc');
    expect(r.statusCode).toBe(409);
    expect(r.cookies.filter((c) => c.name === 'encorr')).toEqual([]);
  });
  test('answers that were forged, replayed, or meant for others are refused', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = await setup();
    await t.save();
    for (const claims of [{ nonce: 'x' }, { aud: 'someone-else' }, { iss: 'https://evil.example' }, { exp: 1 }]) {
      t.idp.state.claims = claims;
      expect((await t.go('oidc')).statusCode, JSON.stringify(claims)).toBe(422);
    }
    t.idp.state.claims = {};
    t.idp.state.key = strangers.privateKey;
    expect((await t.go('oidc')).statusCode).toBe(422);
    t.idp.state.key = keys.privateKey;
    // Wrong state, then the same browser cookie again, then somebody else's browser.
    const s = await t.start('oidc');
    const good = t.idp.approve(s.r.json().url);
    expect((await t.post('/api/sign-in/finish', { search: good.replace(/state=[^&]+/, 'state=x') }, s.headers)).statusCode).toBe(422);
    expect((await t.post('/api/sign-in/finish', { search: good }, s.headers)).statusCode).toBe(410);
    const other = await t.start('oidc');
    expect((await t.post('/api/sign-in/finish', { search: t.idp.approve(other.r.json().url) })).statusCode).toBe(410);
    expect(t.people.list()).toHaveLength(2);
    quiet.mockRestore();
  });
  test('groups there decide the group here, except for accounts that existed before', async () => {
    const t = await setup();
    await t.save({ groups: [{ theirs: 'bosses', ours: 1 }, { theirs: 'staff', ours: 2 }] });
    t.idp.state.user = { sub: 'u1', email: 'kim@x.io', name: 'Kim', groups: ['staff', 'x'] };
    expect(await t.who(await t.go('oidc'))).toMatchObject({ group: 'Managers' });
    t.idp.state.user.groups = ['x'];
    expect(await t.who(await t.go('oidc'))).toMatchObject({ group: 'Members' });
    t.idp.state.user = { sub: 'u2', email: 'z@x.io', name: 'Z', groups: [] };
    const admin = await t.as('admin@x.io');
    expect((await t.go('oidc', { for: 'connect', password: PASSWORD }, admin)).json()).toEqual({ next: '/account' });
    expect(await t.who(await t.go('oidc'))).toMatchObject({ email: 'admin@x.io', admin: true });
    expect(groupFrom({ groups: [{ theirs: 'a', ours: 5 }], groupsClaim: 'roles' }, { roles: 'a' })).toBe(5);
    expect(groupFrom({ groups: [], groupsClaim: 'groups' }, { groups: ['a'] })).toBeNull();
  });
  test('new people need an invite when that is chosen, and disabled people stay out', async () => {
    const t = await setup();
    await t.save({ allowNew: false });
    expect((await t.go('oidc')).statusCode).toBe(403);
    const invite = t.people.invite(1, 2, '');
    expect(await t.who(await t.go('oidc', { for: 'join', invite }))).toMatchObject({ group: 'Managers' });
    expect((await t.go('oidc', { for: 'join', invite })).statusCode).toBe(410);
    t.store.updateUser(3, { disabled: true });
    expect((await t.go('oidc')).statusCode).toBe(403);
  });
  test('works with Authentik, whose issuer ends in a slash, however the address is pasted', async () => {
    const t = await setup();
    t.idp.state.issuer = `${ISSUER}/application/o/encorr/`;
    for (const issuer of ['', '/', '/.well-known/openid-configuration'].map((end) => `${ISSUER}/application/o/encorr${end}`)) {
      expect((await t.save({ issuer })).statusCode, issuer).toBe(200);
      expect((await t.go('oidc')).json(), issuer).toEqual({ next: '/' });
    }
  });
  test('an address that belongs to another issuer is still refused', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = await setup();
    expect((await t.save({ issuer: 'https://other.example' })).statusCode).toBe(422);
    quiet.mockRestore();
  });
  test('says what to change when the service has no signing key', async () => {
    const t = await setup();
    t.idp.state.algs = ['HS256'];
    const r = await t.save();
    expect(r.statusCode).toBe(422);
    expect(r.json().error).toContain('signing key');
    expect(t.oidc.get()).toBeNull();
  });
  test('settings keep the secret, only for the same address, and need HTTPS', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = await setup();
    await t.save();
    const shown = await t.app.inject({ url: '/api/settings/sign-in', headers: await t.as('admin@x.io') });
    expect(shown.json()).toMatchObject({ oidc: { name: 'My Login' }, plex: null });
    expect(shown.body + JSON.stringify(t.db.prepare('SELECT * FROM setting').all())).not.toContain('hush');
    expect((await t.save({ name: 'New' }, '')).statusCode).toBe(200);
    expect((await t.save({ issuer: 'https://evil.example' }, '')).statusCode).toBe(400);
    expect(t.idp.seen.join()).not.toContain('evil.example');
    expect((await t.save({ issuer: 'http://id.example' })).statusCode).toBe(400);
    expect((await t.app.inject('/api/status')).json()).toMatchObject({ oidc: 'New', plex: false });
    t.oidc.turnOff();
    expect((await t.start('oidc')).r.statusCode).toBe(404);
    quiet.mockRestore();
  });
});

describe('Plex', () => {
  test('lets in people who can reach the server, and forgets their token', async () => {
    const t = await setup();
    t.savePlex();
    const s = await t.start('plex');
    const q = new URLSearchParams(new URL(s.r.json().url).hash.slice(2));
    expect(q.get('code')).toBe('pincode');
    expect(q.get('forwardUrl')).toMatch(/\/signed-in$/);
    expect(await t.who(await t.go('plex'))).toMatchObject({ name: 'kim', group: 'Members' });
    expect(t.plexState.seen.at(-1)!.token).toBe('friend');
    for (const table of ['user', 'identity', 'setting', 'audit', 'session']) expect(JSON.stringify(t.db.prepare(`SELECT * FROM ${table}`).all())).not.toContain('friend');
  });
  test('keeps out people without the server, every time, and unfinished sign-ins', async () => {
    const t = await setup();
    t.savePlex();
    expect((await t.go('plex')).statusCode).toBe(200);
    t.plexState.servers = [{ name: 'Other', clientIdentifier: 'other', provides: 'server', owned: true }, { name: 'Player', clientIdentifier: 'srv', provides: 'player' }];
    expect((await t.go('plex')).statusCode).toBe(403);
    t.plexState.token = null;
    expect((await t.go('plex')).json().error).toContain('not finished');
  });
  test('only an admin can list servers to choose from', async () => {
    const t = await setup();
    t.plexState.servers = [{ name: 'Mine', clientIdentifier: 'm', provides: 'client,server', owned: true }, { name: 'Theirs', clientIdentifier: 'x', provides: 'server' }];
    expect((await t.start('plex', { for: 'setup' }, await t.as('a@x.io'))).r.statusCode).toBe(403);
    expect((await t.start('plex', { for: 'setup' })).r.statusCode).toBe(403);
    expect((await t.go('plex', { for: 'setup' }, await t.as('admin@x.io'))).json().servers).toEqual([{ id: 'm', name: 'Mine' }]);
  });
});

describe('connecting accounts', () => {
  test('needs the password, then either way works, and one outside account belongs to one person', async () => {
    const t = await setup();
    t.savePlex({ allowNew: false });
    const mine = await t.as('a@x.io');
    expect((await t.go('plex', { for: 'connect', password: 'wrong' }, mine)).statusCode).toBe(403);
    expect((await t.go('plex', { for: 'connect', password: PASSWORD })).statusCode).toBe(401);
    expect((await t.go('plex', { for: 'connect', password: PASSWORD }, mine)).json()).toEqual({ next: '/account' });
    expect(await t.who(await t.go('plex'))).toMatchObject({ email: 'a@x.io' });
    expect((await t.go('plex', { for: 'connect', password: PASSWORD }, await t.as('admin@x.io'))).statusCode).toBe(409);
    expect((await t.app.inject({ url: '/api/me/connections', headers: mine })).json()).toEqual({ hasPassword: true, connections: [{ provider: 'plex', name: 'Plex', on: true, label: 'kim' }] });
    expect((await t.app.inject({ method: 'DELETE', url: '/api/me/connections/plex', headers: mine })).statusCode).toBe(200);
    expect((await t.go('plex')).statusCode).toBe(403);
  });
  test('cannot be finished from another account, or leave someone with no way in', async () => {
    const t = await setup();
    t.savePlex();
    const s = await t.start('plex', { for: 'connect', password: PASSWORD }, await t.as('a@x.io'));
    const admin = await t.as('admin@x.io');
    const attempt = s.headers.cookie!.split('; ').find((c) => c.startsWith('encorr-attempt'))!;
    expect((await t.post('/api/sign-in/finish', {}, { ...admin, cookie: `${admin.cookie}; ${attempt}` })).statusCode).toBe(403);
    const joined = await t.go('plex');
    const c = joined.cookies.find((x) => x.name === 'encorr')!;
    expect((await t.app.inject({ method: 'DELETE', url: '/api/me/connections/plex', headers: { ...sameSite, cookie: `encorr=${c.value}` } })).statusCode).toBe(409);
  });
});

test('people come back to the address they started from', async () => {
  const t = await setup();
  await t.save();
  t.savePlex();
  for (const origin of ['https://music.example', 'http://192.168.1.5:5056']) {
    const headers = { ...sameSite, origin, host: new URL(origin).host };
    const oidc = (await t.start('oidc', { for: 'signin' }, headers)).r.json().url;
    expect(new URL(oidc).searchParams.get('redirect_uri')).toBe(`${origin}/signed-in`);
    const plex = (await t.start('plex', { for: 'signin' }, headers)).r.json().url;
    expect(decodeURIComponent(plex)).toContain(`${origin}/signed-in`);
  }
});
