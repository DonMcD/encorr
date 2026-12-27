import { z } from 'zod';
import { MOST_SONGS, type Song } from '../../../../packages/shared/src/playlist.ts';
import type { Db } from '../db.ts';
import { readUpTo } from '../metadata/limit.ts';
import type { Secrets } from '../secrets.ts';

/** Something the person can read and act on. */
export class ImportError extends Error {}

const Page = z.object({
  nextPageToken: z.string().optional(),
  items: z.array(z.object({ snippet: z.object({ title: z.string().default(''), videoOwnerChannelTitle: z.string().default('') }) })).default([]),
});
const Refusal = z.object({ error: z.object({ errors: z.array(z.object({ reason: z.string().default('') })).default([]) }) });
const HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'];

/** The playlist a YouTube or YouTube Music link points to. */
export function playlistId(link: string): string | null {
  const text = link.trim();
  const url = URL.parse(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  const id = url && HOSTS.includes(url.hostname) ? url.searchParams.get('list') : null;
  return id && /^[\w-]{2,100}$/.test(id) ? id : null;
}

/** Works out the song from a video. Music channels ending in "- Topic" are exact, and other titles are a good guess. */
export function songFromVideo(video: string, channel: string): Song | null {
  const title = video.trim().slice(0, 300);
  const topic = /^(.+) - Topic$/.exec(channel.trim());
  if (topic) return title ? { title, artist: topic[1]!.slice(0, 300) } : null;
  const parts = /^(.+?)\s+[-–—|]\s+(.+)$/.exec(title);
  if (parts) return { artist: parts[1]!, title: parts[2]!, other: { artist: parts[2]!, title: parts[1]! } };
  const artist = channel.trim().replace(/\s*VEVO$/i, '').replace(/(?<=\p{Ll})(?=\p{Lu})/gu, ' ').slice(0, 300);
  return title && artist ? { title, artist } : null;
}

export function createYouTube({ db, secrets, fetch: call = fetch }: { db: Db; secrets: Secrets; fetch?: typeof fetch }) {
  const NAME = 'youtube_key';
  const read = () => { const r = db.prepare('SELECT value FROM setting WHERE key=?').get(NAME); return r ? secrets.decrypt(r.value as string, NAME) : null; };

  async function get(path: string, params: Record<string, string>, key: string): Promise<unknown> {
    // The key goes in a header, because addresses end up in logs.
    const res = await call(`https://www.googleapis.com/youtube/v3/${path}?${new URLSearchParams(params)}`, { headers: { 'x-goog-api-key': key }, redirect: 'error', signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!res) throw new ImportError('Encorr could not reach YouTube. Try again in a moment.');
    const text = await readUpTo(res, 5_000_000).catch(() => null);
    let body: unknown = null;
    try { body = JSON.parse(String(text)); } catch { /* said below */ }
    if (res.ok && body) return body;
    const reason = Refusal.safeParse(body).data?.error.errors[0]?.reason ?? '';
    if (/quota|rateLimit/i.test(reason)) throw new ImportError('YouTube’s limit for today is used up. Try again tomorrow.');
    if (res.status === 404 || reason.startsWith('playlist')) throw new ImportError('YouTube did not share that playlist. Make sure it is public or unlisted.');
    if (res.status === 400 || res.status === 401 || res.status === 403) throw new ImportError('Google did not accept the YouTube key. An admin can check it under Server → YouTube.');
    throw new ImportError('YouTube had a problem. Try again in a moment.');
  }
  return {
    on: () => !!db.prepare('SELECT 1 FROM setting WHERE key=?').get(NAME),
    /** Tries the key first, so a wrong one is never saved. */
    async save(key: string) {
      await get('videoCategories', { part: 'snippet', regionCode: 'US' }, key);
      db.prepare('INSERT INTO setting VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(NAME, secrets.encrypt(key, NAME));
    },
    turnOff: () => { db.prepare('DELETE FROM setting WHERE key=?').run(NAME); },
    /** `hidden` counts videos that are private or deleted. */
    async songs(link: string): Promise<{ songs: Song[]; hidden: number; cut: boolean }> {
      const id = playlistId(link);
      if (!id) throw new ImportError('Paste a link to a YouTube playlist. It contains “list=”.');
      let key: string | null = null;
      try { key = read(); } catch { throw new ImportError('The saved YouTube key cannot be read. An admin can enter it again under Server → YouTube.'); }
      if (!key) throw new ImportError('An admin needs to turn on YouTube under Server first.');
      const songs: Song[] = [];
      let hidden = 0;
      let next: string | undefined;
      do {
        const page = Page.parse(await get('playlistItems', { part: 'snippet', maxResults: '50', playlistId: id, ...(next ? { pageToken: next } : {}) }, key));
        for (const { snippet: s } of page.items) {
          const song = s.videoOwnerChannelTitle ? songFromVideo(s.title, s.videoOwnerChannelTitle) : null;
          if (song) songs.push(song); else hidden++;
        }
        next = page.nextPageToken;
      } while (next && songs.length < MOST_SONGS && hidden < MOST_SONGS);
      return { songs: songs.slice(0, MOST_SONGS), hidden, cut: !!next || songs.length > MOST_SONGS };
    },
  };
}
export type YouTube = ReturnType<typeof createYouTube>;
