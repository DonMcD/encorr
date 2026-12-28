import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { artworkPath } from './artwork.ts';
import { BusyError, readUpTo } from './metadata/limit.ts';
import { fakeDeezer, sameSite, testApp } from './testing.ts';

test('every route refuses visitors unless it is on the public list', async () => {
  const webDir = mkdtempSync(join(tmpdir(), 'encorr-web-'));
  writeFileSync(join(webDir, 'index.html'), 'app');
  const { app } = await testApp({ webDir });
  await app.ready();
  const open: string[] = [];
  for (const r of app.routeList) {
    if (!r.url.startsWith('/api/')) continue;
    if (r.config?.public) { open.push(`${r.method} ${r.url}`); continue; }
    const res = await app.inject({ method: r.method as 'GET', url: r.url.replaceAll(/:\w+/g, '1'), headers: sameSite });
    expect(res.statusCode, `${r.method} ${r.url}`).toBe(401);
  }
  expect(open.filter((r) => !r.startsWith('HEAD')).sort()).toEqual(['GET /api/health', 'GET /api/status', 'POST /api/auth/login', 'POST /api/links/check', 'POST /api/links/use', 'POST /api/setup', 'POST /api/sign-in/:provider/start', 'POST /api/sign-in/finish']);
  expect(app.routeList.length).toBeGreaterThan(10);
});

test('permissions are checked on the server', async () => {
  const t = await testApp({ extend: (app) => { app.get('/api/admin-only', { config: { needs: ['admin'] } }, async () => ({ ok: true })); } });
  await t.addUser('admin@x.io', 'admin');
  await t.addUser('boss@x.io', 'manager');
  expect((await t.app.inject({ url: '/api/admin-only', headers: await t.as('admin@x.io') })).statusCode).toBe(200);
  expect((await t.app.inject({ url: '/api/admin-only', headers: await t.as('boss@x.io') })).statusCode).toBe(403);
});

test('changes from other sites are refused', async () => {
  const t = await testApp();
  await t.addUser('a@x.io');
  const { cookie } = await t.as('a@x.io');
  const logout = (headers: Record<string, string>) => t.app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie, host: 'encorr.test', ...headers } });
  for (const h of [{}, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { origin: 'https://evil.test' }, { origin: 'null' }]) {
    expect((await logout(h as Record<string, string>)).statusCode, JSON.stringify(h)).toBe(403);
  }
  expect((await logout({ origin: 'http://encorr.test' })).statusCode).toBe(200);
});

test('search validates input, limits each person and reports busy safely', async () => {
  let busy = false;
  const t = await testApp({ deezer: fakeDeezer(Object.fromEntries(['artists', 'albums', 'tracks'].map((k) => [k, async () => { if (busy) throw new BusyError('secret detail'); return []; }]))) });
  await t.addUser('a@x.io');
  await t.addUser('b@x.io');
  const headers = await t.as('a@x.io');
  const get = (url: string, h = headers) => t.app.inject({ url, headers: h });
  for (const url of [`/api/search?q=${'a'.repeat(6000)}`, '/api/search?q=a&q=b', '/api/search?q=a&limit=9999']) {
    expect((await get(url)).statusCode).toBe(400);
  }
  expect((await get('/api/search?q=daft')).json()).toMatchObject({ top: null, artists: [] });
  busy = true;
  const res = await get('/api/search?q=daft');
  expect(res.statusCode).toBe(503);
  expect(res.body).not.toContain('secret');
  busy = false;
  let last = 200;
  for (let i = 0; i < 60; i++) last = (await get('/api/search?q=a')).statusCode;
  expect(last).toBe(429);
  expect((await get('/api/search?q=a', await t.as('b@x.io'))).statusCode).toBe(200);
});

test('album and artist addresses must hold a real number', async () => {
  const t = await testApp();
  await t.addUser('a@x.io');
  const headers = await t.as('a@x.io');
  for (const url of ['/api/albums/x', '/api/albums/-1', '/api/artists/1.5']) expect((await t.app.inject({ url, headers })).statusCode).toBe(404);
});

test('security headers are set, and HTTPS is only promised when used', async () => {
  const plain = (await (await testApp()).app.inject('/api/status')).headers;
  expect(plain['content-security-policy']).toContain("default-src 'self'");
  expect(plain['content-security-policy']).not.toContain('upgrade-insecure-requests');
  expect(plain['x-content-type-options']).toBe('nosniff');
  expect(plain['cache-control']).toBe('no-store');
  expect(plain['strict-transport-security']).toBeUndefined();
  const https = (await (await testApp()).app.inject({ url: '/api/status', remoteAddress: '172.18.0.2', headers: { 'x-forwarded-proto': 'https' } })).headers;
  expect(https['strict-transport-security']).toContain('max-age');
});

test('serves the web app, but never files outside it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'encorr-web-'));
  const webDir = join(dir, 'web');
  mkdirSync(join(webDir, 'assets'), { recursive: true });
  writeFileSync(join(webDir, 'index.html'), 'the app');
  writeFileSync(join(webDir, 'assets', 'a.js'), 'code');
  writeFileSync(join(dir, 'secret.txt'), 'secret');
  const { app } = await testApp({ webDir });
  expect((await app.inject('/')).body).toBe('the app');
  expect((await app.inject('/account')).body).toBe('the app');
  const asset = await app.inject('/assets/a.js');
  expect(asset.body).toBe('code');
  expect(asset.headers['cache-control']).toContain('immutable');
  for (const url of ['/../secret.txt', '/%2e%2e/secret.txt', '/assets/..%2f..%2fsecret.txt']) expect((await app.inject(url)).body).not.toBe('secret');
  expect((await app.inject('/api/nope')).statusCode).toBe(404);
});

test('artwork accepts IDs only', async () => {
  const hash = 'a'.repeat(32);
  const calls: string[] = [];
  const t = await testApp({ fetch: async (u) => { calls.push(String(u)); return new Response('img', { headers: { 'content-type': calls.length > 1 ? 'text/html' : 'image/jpeg' } }); } });
  await t.addUser('a@x.io');
  const headers = await t.as('a@x.io');
  const get = (path: string) => t.app.inject({ url: `/api/artwork/${path}`, headers });
  const ok = await get(`cover/${hash}`);
  expect([ok.statusCode, ok.headers['content-type']]).toEqual([200, 'image/jpeg']);
  expect(calls).toEqual([`https://cdn-images.dzcdn.net/images/cover/${hash}/500x500-000000-80-0-0.jpg`]);
  expect((await get(`cover/${hash}`)).statusCode).toBe(404);
  for (const bad of [`other/${hash}`, 'cover/abc', `cover/..%2f..%2f${hash}`, 'cover/http:%2f%2f127.0.0.1']) expect((await get(bad)).statusCode).toBe(404);
  expect(calls.length).toBe(2);
  expect(artworkPath(`https://cdn-images.dzcdn.net/images/cover/${hash}/250x250-000000-80-0-0.jpg`)).toBe(`/api/artwork/cover/${hash}`);
  expect(artworkPath('https://evil.test/x.jpg')).toBe('');
});

test('a mistyped rule on a route stops the server from starting', async () => {
  await expect(testApp({ extend: (app) => { app.get('/api/oops', { config: { roles: ['admin'] } as object }, async () => 1); } })).rejects.toThrow('unknown rule');
});

test('one person cannot use up the calls to Deezer that everyone shares', async () => {
  const t = await testApp();
  await t.addUser('a@x.io');
  await t.addUser('b@x.io');
  const [a, b] = [await t.as('a@x.io'), await t.as('b@x.io')];
  const all = await Promise.all(Array.from({ length: 60 }, (_, i) => t.app.inject({ url: i % 2 ? '/api/albums/1' : '/api/artists/9', headers: a })));
  expect(all.filter((r) => r.statusCode === 200).length).toBeLessThanOrEqual(24);
  expect(all.at(-1)!.statusCode).toBe(429);
  for (const url of ['/api/search?q=x', '/api/discover', '/api/discover/genres/132']) expect((await t.app.inject({ url, headers: a })).statusCode, url).toBe(429);
  expect((await t.app.inject({ url: '/api/search?q=x', headers: b })).statusCode).toBe(200);
});

test('a request that never finishes is given up on', async () => {
  const { app } = await testApp();
  await app.ready();
  expect(app.server.requestTimeout).toBe(30_000);
  // Node mixes the two up when this one is the longer.
  expect(app.server.headersTimeout).toBe(15_000);
});

test('an answer that is too large is dropped before it fills the memory', async () => {
  let sent = 0;
  const endless = () => new Response(new ReadableStream({ pull(c) { sent += 1000; c.enqueue(new Uint8Array(1000)); } }));
  expect(await readUpTo(endless(), 5000)).toBeNull();
  expect(sent).toBeLessThan(10_000);
  expect(await readUpTo(new Response('x', { headers: { 'content-length': '9999' } }), 5000)).toBeNull();
  expect(String(await readUpTo(new Response('fine'), 5000))).toBe('fine');
  expect(String(await readUpTo(new Response(null), 5000))).toBe('');
});

test('search engines are told to stay away', async () => {
  expect((await (await testApp()).app.inject('/api/status')).headers['x-robots-tag']).toContain('noindex');
});

test('link previews use the address of this install', async () => {
  const webDir = mkdtempSync(join(tmpdir(), 'encorr-web-'));
  writeFileSync(join(webDir, 'index.html'), '<head><!--share-image--></head>');
  const { app } = await testApp({ webDir });
  const page = async (host: string, url = '/') => (await app.inject({ url, remoteAddress: '172.18.0.2', headers: { host, 'x-forwarded-proto': 'https' } })).body;
  for (const path of ['/', '/index.html', '/account']) expect(await page('music.example', path)).toBe('<head><meta property="og:image" content="https://music.example/og-image.png" /></head>');
  expect(await page('192.168.1.5:5056')).toContain('https://192.168.1.5:5056/og-image.png');
  // The address comes from the visitor, so it must not be able to add anything to the page.
  for (const bad of ['x"><script>', "x'y", 'a b', '$&']) expect(await page(bad)).toBe('<head></head>');
});
