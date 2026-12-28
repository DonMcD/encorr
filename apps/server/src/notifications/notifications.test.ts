import { describe, expect, test, vi } from 'vitest';
import { openDb } from '../db.ts';
import type { MusicRequest } from '../requests/store.ts';
import { createSecrets } from '../secrets.ts';
import { testApp } from '../testing.ts';
import { createNotifier, EVENTS } from './notify.ts';

const DISCORD = 'https://discord.com/api/webhooks/123/abc-DEF_9';
const HOOK = 'https://hooks.example/x?token=hush';
const request = { kind: 'album', title: 'Kid A', artist: 'Radiohead', requestedBy: [{ id: 1, name: 'Kim' }], note: 'http://10.0.0.5 is down', mbid: 'm' } as MusicRequest;

function setup() {
  let t = 1_800_000_000_000;
  const db = openDb(':memory:');
  const sent: { url: string; body: any }[] = [];
  const answer = { status: 204, headers: {} as Record<string, string>, down: false };
  const fake = (async (url: string, init: RequestInit) => {
    if (answer.down) throw new TypeError('offline');
    sent.push({ url, body: JSON.parse(init.body as string) });
    return new Response(null, { status: answer.status, headers: answer.headers });
  }) as unknown as typeof fetch;
  const notifier = createNotifier({ db, secrets: createSecrets(Buffer.alloc(32, 1)), fetch: fake, now: () => t });
  return { db, sent, answer, notifier, waiting: () => db.prepare('SELECT count(*) AS n FROM outbox').get()!.n, pass: (ms: number) => { t += ms; } };
}

describe('notifications', () => {
  test('go to each service that wants them', async () => {
    const s = setup();
    s.notifier.save('discord', DISCORD, ['pending'], 'https://music.example');
    s.notifier.save('webhook', HOOK, [...EVENTS]);
    s.notifier.add('pending', request);
    s.notifier.add('available', request);
    await s.notifier.flush();
    expect(s.sent.map((x) => x.url)).toEqual([DISCORD, HOOK, HOOK]);
    expect(s.sent[1]!.body).toMatchObject({ source: 'encorr', event: 'pending', title: 'Kid A', requestedBy: ['Kim'], note: '' });
    expect(s.sent[0]!.body.embeds[0]).toMatchObject({ url: 'https://music.example/requests', description: '**Kid A** by Radiohead' });
    expect(s.waiting()).toBe(0);
  });
  test('names and titles cannot ping, link or format', async () => {
    const s = setup();
    s.notifier.save('discord', DISCORD, ['pending']);
    s.notifier.add('pending', { ...request, title: '@everyone [free](https://evil.test) **x**', requestedBy: [{ id: 1, name: '<@123>' }] });
    await s.notifier.flush();
    const body = s.sent[0]!.body;
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(body.embeds[0].description).toBe('**\\@everyone \\[free\\]\\(https\\://evil.test\\) \\*\\*x\\*\\*** by Radiohead');
    expect(body.embeds[0].fields[0].value).toBe('\\<\\@123\\>');
  });
  test('an address that cannot be read does not hold up the others', async () => {
    const s = setup();
    s.notifier.save('discord', DISCORD, ['pending']);
    s.notifier.save('webhook', HOOK, ['pending']);
    s.db.exec(`UPDATE setting SET value='{"url":"broken","events":["pending"]}' WHERE key='notify_discord'`);
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    s.notifier.add('pending', request);
    await s.notifier.flush();
    quiet.mockRestore();
    expect(s.sent.map((x) => x.url)).toEqual([HOOK]);
    expect(s.waiting()).toBe(0);
  });
  test('wait and try again when the service is down or busy', async () => {
    const s = setup();
    s.notifier.save('discord', DISCORD, ['pending']);
    s.notifier.add('pending', request);
    s.answer.down = true;
    await s.notifier.flush();
    s.answer.down = false;
    s.answer.status = 429;
    s.answer.headers = { 'retry-after': '600' };
    await s.notifier.flush();
    expect(s.sent).toHaveLength(0);
    s.pass(30_000);
    await s.notifier.flush();
    expect(s.sent).toHaveLength(1);
    s.answer.status = 204;
    s.pass(599_000);
    await s.notifier.flush();
    expect(s.waiting()).toBe(1);
    s.pass(1_000);
    await s.notifier.flush();
    expect(s.waiting()).toBe(0);
  });
  test('are dropped when the address is gone, after too many tries, or when switched off', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = setup();
    s.notifier.save('discord', DISCORD, ['pending']);
    s.notifier.add('pending', request);
    s.answer.status = 404;
    await s.notifier.flush();
    expect(s.waiting()).toBe(0);
    s.notifier.add('pending', request);
    s.answer.status = 500;
    for (let i = 0; i < 8; i++) { expect(s.waiting()).toBe(1); await s.notifier.flush(); s.pass(86_400_000); }
    expect(s.waiting()).toBe(0);
    s.notifier.add('pending', request);
    s.notifier.turnOff('discord');
    expect(s.waiting()).toBe(0);
    expect(quiet.mock.calls.flat().join()).not.toContain('abc-DEF');
    quiet.mockRestore();
  });
  test('settings check the address, keep it secret, and can be tested', async () => {
    const calls: string[] = [];
    let status = 204;
    const t = await testApp({ notifyFetch: (async (u: string) => { calls.push(u); return new Response(null, { status }); }) as unknown as typeof fetch });
    await t.addUser('admin@x.io', 'admin');
    const headers = await t.as('admin@x.io');
    const go = (method: 'GET' | 'PUT' | 'POST' | 'DELETE', path: string, payload?: object) => t.app.inject({ method, url: `/api/settings/notifications${path}`, headers, ...(payload ? { payload } : {}) });
    for (const url of ['http://discord.com/api/webhooks/1/a', 'https://discord.com.evil.test/api/webhooks/1/a', 'https://evil.test/https://discord.com/api/webhooks/1/a']) expect((await go('PUT', '/discord', { url, events: [] })).statusCode, url).toBe(400);
    expect((await go('PUT', '/webhook', { url: 'file:///etc/passwd' })).statusCode).toBe(400);
    expect((await go('PUT', '/other', { url: HOOK })).statusCode).toBe(404);
    expect((await go('PUT', '/discord', { events: ['pending'] })).statusCode).toBe(400);
    expect((await go('PUT', '/discord', { url: DISCORD, events: ['pending'] })).statusCode).toBe(200);
    expect((await go('PUT', '/discord', { events: ['declined'] })).statusCode).toBe(200);
    const shown = await go('GET', '');
    expect(shown.json()).toMatchObject({ discord: { on: true, events: ['declined'] }, webhook: { on: false } });
    expect(shown.body + JSON.stringify(t.db.prepare('SELECT * FROM setting').all()) + JSON.stringify(t.db.prepare('SELECT * FROM audit').all())).not.toContain('abc-DEF');
    expect((await go('POST', '/discord/test', {})).statusCode).toBe(200);
    expect(calls).toEqual([DISCORD]);
    status = 404;
    expect((await go('POST', '/discord/test', {})).json().error).toContain('does not work');
    expect((await go('DELETE', '/discord')).statusCode).toBe(200);
    expect((await go('GET', '')).json().discord.on).toBe(false);
  });
});

test('Discord messages link to the address the settings were saved at', async () => {
  const sent: any[] = [];
  const notifyFetch = (async (_: string, init: RequestInit) => { sent.push(JSON.parse(init.body as string)); return new Response(null, { status: 204 }); }) as unknown as typeof fetch;
  const t = await testApp({ notifyFetch });
  await t.addUser('admin@x.io', 'admin');
  const headers = { ...await t.as('admin@x.io'), origin: 'https://music.example' };
  const call = (method: 'PUT' | 'POST', path = '') => t.app.inject({ method, url: `/api/settings/notifications/discord${path}`, headers, payload: { url: DISCORD, events: ['pending'] } });
  expect((await call('POST', '/test')).statusCode).toBe(200);
  expect((await call('PUT')).statusCode).toBe(200);
  t.notifier.add('pending', request);
  await t.notifier.flush();
  expect(sent.map((b) => b.embeds[0].url)).toEqual(['https://music.example/requests', 'https://music.example/requests']);
});
