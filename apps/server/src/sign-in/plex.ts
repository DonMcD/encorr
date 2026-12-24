import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../db.ts';
import { SignInError, type Proof } from './identities.ts';

export const PlexSettings = z.object({ serverId: z.string().min(1).max(200), serverName: z.string().trim().min(1).max(200), allowNew: z.boolean() });
export type PlexSettings = z.infer<typeof PlexSettings>;
const Pin = z.object({ id: z.number(), code: z.string(), authToken: z.string().nullish() });
const Account = z.object({ id: z.number(), email: z.string().nullish(), username: z.string().nullish(), title: z.string().nullish(), friendlyName: z.string().nullish() });
const Resources = z.array(z.object({ name: z.string(), clientIdentifier: z.string(), provides: z.string().default(''), owned: z.boolean().default(false) }));

export function createPlex(db: Db, call: typeof fetch = fetch, pause = 1000) {
  const read = (key: string) => db.prepare('SELECT value FROM setting WHERE key=?').get(key)?.value as string | undefined;
  const write = (key: string, value: string) => { db.prepare('INSERT INTO setting VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value); };
  /** Plex wants each installed app to keep one ID. */
  function clientId(): string {
    const saved = read('plex_client');
    if (saved) return saved;
    const id = randomUUID();
    write('plex_client', id);
    return id;
  }
  async function ask(path: string, method = 'GET', token?: string): Promise<unknown> {
    const headers = { accept: 'application/json', 'x-plex-product': 'Encorr', 'x-plex-client-identifier': clientId(), ...(token ? { 'x-plex-token': token } : {}) };
    const res = await call(`https://plex.tv/api/v2${path}`, { method, headers, redirect: 'error', signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!res?.ok) throw new SignInError(res?.status === 404 ? 'The Plex sign-in ran out of time. Try again.' : 'Plex is not responding. Try again in a moment.');
    return res.json();
  }
  /** Turns a finished sign-in at Plex into a token. It is only ever held in memory. */
  async function tokenFor(pin: { id: number; code: string }): Promise<string> {
    for (let i = 0; i < 3; i++) {
      if (i) await new Promise((r) => setTimeout(r, pause));
      const { authToken } = Pin.parse(await ask(`/pins/${pin.id}?${new URLSearchParams({ code: pin.code })}`));
      if (authToken) return authToken;
    }
    throw new SignInError('The Plex sign-in was not finished. Try again.');
  }
  const servers = async (token: string) => Resources.parse(await ask('/resources', 'GET', token)).filter((r) => r.provides.split(',').includes('server'));

  return {
    get(): PlexSettings | null { const v = read('plex'); return v ? PlexSettings.parse(JSON.parse(v)) : null; },
    save: (s: PlexSettings) => write('plex', JSON.stringify(s)),
    turnOff: () => { db.prepare("DELETE FROM setting WHERE key='plex'").run(); },
    async start(back: string) {
      const pin = Pin.parse(await ask('/pins?strong=true', 'POST'));
      const q = new URLSearchParams({ clientID: clientId(), code: pin.code, 'context[device][product]': 'Encorr', forwardUrl: back });
      return { pin: { id: pin.id, code: pin.code }, url: `https://app.plex.tv/auth#?${q}` };
    },
    /** Only people who can reach the chosen server get through, whatever else Plex says about them. */
    async prove(pin: { id: number; code: string }, serverId: string): Promise<Proof> {
      const token = await tokenFor(pin);
      const [account, reachable] = await Promise.all([ask('/user', 'GET', token).then((a) => Account.parse(a)), servers(token)]);
      if (!reachable.some((s) => s.clientIdentifier === serverId)) throw new SignInError('This Plex account cannot use this Plex server.', 403);
      const name = account.friendlyName || account.title || account.username || account.email || 'Plex user';
      return { provider: 'plex', subject: String(account.id), label: account.username || name, name, email: account.email || null, group: null };
    },
    /** For the admin choosing which server counts. */
    async ownServers(pin: { id: number; code: string }) {
      const own = (await servers(await tokenFor(pin))).filter((s) => s.owned).map((s) => ({ id: s.clientIdentifier, name: s.name }));
      if (!own.length) throw new SignInError('This Plex account does not own a server.');
      return own;
    },
  };
}
export type Plex = ReturnType<typeof createPlex>;
