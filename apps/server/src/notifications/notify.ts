import { z } from 'zod';
import type { Db } from '../db.ts';
import type { MusicRequest } from '../requests/store.ts';
import type { Secrets } from '../secrets.ts';

export const EVENTS = ['pending', 'approved', 'declined', 'available', 'problem'] as const;
export type Event = (typeof EVENTS)[number];
export const CHANNELS = ['discord', 'webhook'] as const;
export type Channel = (typeof CHANNELS)[number];

export const DiscordUrl = z.string().trim().max(500).regex(/^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+$/, 'Paste the webhook address from Discord. It starts with https://discord.com/api/webhooks/.');
export const WebhookUrl = z.string().trim().max(1000).refine((s) => URL.canParse(s) && /^https?:$/.test(new URL(s).protocol), 'Enter an address that starts with http:// or https://.');
const Saved = z.object({ url: z.string(), events: z.array(z.enum(EVENTS)), site: z.string().optional() });

export interface Message { event: Event | 'test'; kind: string; title: string; artist: string; requestedBy: string[]; note: string; at: string; mbid: string | null }

const TEXT: Record<Message['event'], { title: string; color: number }> = {
  pending: { title: 'New request waiting for approval', color: 0xfbbf24 }, approved: { title: 'Request approved', color: 0xa970ff },
  declined: { title: 'Request declined', color: 0xb91c1c }, available: { title: 'Now available', color: 0x16a34a },
  problem: { title: 'A request needs attention', color: 0xf97316 }, test: { title: 'Encorr is connected', color: 0xa970ff },
};
/** Names and titles are written by other people, so nothing in them may act as formatting. */
const plain = (s: string) => s.slice(0, 200).replace(/[\\*_~`|>#[\]()<@:-]/g, '\\$&');

export function discordBody(m: Message, site?: string) {
  const t = TEXT[m.event];
  const about = m.event === 'test' ? 'Notifications will appear here.' : `**${plain(m.title)}**${m.kind === 'album' ? ` by ${plain(m.artist)}` : ''}`;
  return {
    username: 'Encorr',
    // Nobody can be pinged, whatever the text says.
    allowed_mentions: { parse: [] },
    embeds: [{
      title: t.title, color: t.color, timestamp: m.at, description: [about, m.note && plain(m.note)].filter(Boolean).join('\n'),
      ...(site ? { url: `${site}/requests` } : {}),
      ...(m.requestedBy.length ? { fields: [{ name: 'Requested by', value: m.requestedBy.slice(0, 10).map(plain).join(', ').slice(0, 1000) }] } : {}),
    }],
  };
}

const MAX_TRIES = 8;

export function createNotifier(o: { db: Db; secrets: Secrets; fetch?: typeof fetch; now?: () => number }) {
  const { db, secrets, fetch: call = fetch, now = Date.now } = o;
  const read = (c: Channel) => {
    const r = db.prepare('SELECT value FROM setting WHERE key=?').get(`notify_${c}`);
    return r ? Saved.parse(JSON.parse(r.value as string)) : null;
  };
  const urlOf = (c: Channel, saved: { url: string }) => secrets.decrypt(saved.url, `notify_${c}`);

  async function deliver(c: Channel, url: string, m: Message, site?: string): Promise<{ ok: boolean; retry: boolean; problem: string; wait?: number }> {
    try {
      const res = await call(url, {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { 'content-type': 'application/json', 'user-agent': 'Encorr' },
        body: JSON.stringify(c === 'discord' ? discordBody(m, site) : { source: 'encorr', ...m }),
      });
      if (res.ok) return { ok: true, retry: false, problem: '' };
      const wait = Number(res.headers.get('retry-after')) * 1000;
      return { ok: false, retry: res.status === 429 || res.status >= 500, problem: res.status === 401 || res.status === 404 ? 'That address does not work any more.' : `The other side answered ${res.status}.`, ...(wait > 0 ? { wait } : {}) };
    } catch {
      return { ok: false, retry: true, problem: 'Encorr could not reach that address.' };
    }
  }

  let running: Promise<void> | null = null;
  const notifier = {
    settings: () => Object.fromEntries(CHANNELS.map((c) => { const s = read(c); return [c, { on: !!s, events: s?.events ?? [...EVENTS] }]; })) as Record<Channel, { on: boolean; events: Event[] }>,
    /** Leaving `url` out keeps the saved one. Returns false when there is none. `site` is where messages link to. */
    save(c: Channel, url: string | undefined, events: Event[], site?: string): boolean {
      const stored = url ? secrets.encrypt(url, `notify_${c}`) : read(c)?.url;
      if (!stored) return false;
      db.prepare('INSERT INTO setting VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(`notify_${c}`, JSON.stringify({ url: stored, events, site }));
      return true;
    },
    turnOff(c: Channel) {
      db.prepare('DELETE FROM setting WHERE key=?').run(`notify_${c}`);
      db.prepare('DELETE FROM outbox WHERE channel=?').run(c);
    },
    async test(c: Channel, url?: string, site?: string): Promise<string | null> {
      const saved = read(c);
      const target = url ?? (saved && urlOf(c, saved));
      if (!target) return 'Enter an address first.';
      const r = await deliver(c, target, { event: 'test', kind: '', title: '', artist: '', requestedBy: [], note: '', at: new Date(now()).toISOString(), mbid: null }, site);
      return r.ok ? null : r.problem;
    },
    /** Saves the message for each service that wants it. `flush` sends them, after `waitMs`. */
    add(event: Event, r: MusicRequest, waitMs = 0) {
      const m: Message = { event, kind: r.kind, title: r.title, artist: r.artist, requestedBy: r.requestedBy.map((p) => p.name), note: event === 'declined' || event === 'problem' ? r.note : '', at: new Date(now()).toISOString(), mbid: r.mbid };
      for (const c of CHANNELS) if (read(c)?.events.includes(event)) db.prepare('INSERT INTO outbox(channel,message,next_try_at) VALUES(?,?,?)').run(c, JSON.stringify({ ...m, requestId: r.id }), waitMs ? now() + waitMs : 0);
    },
    /** Drops messages about a request that was undone. */
    forget(requestId: number) { db.prepare("DELETE FROM outbox WHERE json_extract(message,'$.requestId')=?").run(requestId); },
    /** One message for a whole playlist, instead of one for each album. */
    addImport(count: number, requestedBy: string) {
      const m: Message = { event: 'pending', kind: 'import', title: `${count} albums from a playlist`, artist: '', requestedBy: [requestedBy], note: '', at: new Date(now()).toISOString(), mbid: null };
      for (const c of CHANNELS) if (read(c)?.events.includes('pending')) db.prepare('INSERT INTO outbox(channel,message) VALUES(?,?)').run(c, JSON.stringify(m));
    },
    flush(): Promise<void> {
      return (running ??= (async () => {
        for (const row of db.prepare('SELECT * FROM outbox WHERE next_try_at<=? ORDER BY id LIMIT 20').all(now())) {
          const c = row.channel as Channel;
          const saved = read(c);
          // Only Encorr needs to know which request it is about.
          const { requestId: _, ...message } = JSON.parse(row.message as string) as Message & { requestId?: number };
          // One address that cannot be read must not hold up the others.
          let url = '';
          try { if (saved) url = urlOf(c, saved); } catch { /* said below */ }
          const r = saved && !url ? { ok: false, retry: false, problem: 'Its saved address cannot be read. Enter it again under Server → Notifications.' }
            : saved ? await deliver(c, url, message, saved.site) : { ok: true, retry: false, problem: '' };
          const tries = (row.tries as number) + 1;
          if (r.ok || !r.retry || tries >= MAX_TRIES) {
            if (!r.ok) console.error(`A ${c} notification was dropped. ${r.problem}`);
            db.prepare('DELETE FROM outbox WHERE id=?').run(row.id as number);
          } else db.prepare('UPDATE outbox SET tries=?, next_try_at=? WHERE id=?').run(tries, now() + Math.max('wait' in r ? (r.wait ?? 0) : 0, 30_000 * 2 ** (tries - 1)), row.id as number);
        }
      })().catch((e) => console.error(e)).finally(() => { running = null; }));
    },
  };
  return notifier;
}
export type Notifier = ReturnType<typeof createNotifier>;
