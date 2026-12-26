import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Spend } from './app.ts';
import type { Deezer } from './metadata/deezer.ts';
import { createCache, NotFoundError, readUpTo } from './metadata/limit.ts';

const Id = z.object({ id: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER) });
const MAX_BYTES = 2_000_000;

/** Only Deezer's own servers for clips, so an odd answer cannot send Encorr anywhere else. */
export function isClip(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const u = new URL(url);
  return u.protocol === 'https:' && u.port === '' && u.hostname.endsWith('.dzcdn.net');
}

/** The part of a file a browser asks for. Null means all of it, and 'bad' that there is no such part. */
export function readRange(header: string | undefined, size: number): { from: number; to: number } | 'bad' | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!m || (!m[1] && !m[2])) return null;
  const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return from > to ? 'bad' : { from, to };
}

/** Passes on a song's 30-second clip. Takes a song ID, never an address. */
export function registerPreviews(app: FastifyInstance, { deezer, spend, fetch: call = fetch }: { deezer: Deezer; spend: Spend; fetch?: typeof fetch }) {
  // Browsers ask for one clip in several parts. Kept for a minute only: Deezer does not allow lasting copies.
  const cached = createCache<Buffer>(60_000, 30);
  const load = (id: number) => cached(String(id), async () => {
    const url = await deezer.preview(id);
    if (!isClip(url)) throw new NotFoundError('This song has no clip');
    const res = await call(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) }).catch(() => null);
    const clip = res?.ok && /^audio\/mpeg\b/.test(res.headers.get('content-type') ?? '') ? await readUpTo(res, MAX_BYTES).catch(() => null) : null;
    if (!clip?.length) throw new NotFoundError('The clip could not be loaded');
    return clip;
  });
  app.get('/api/previews/:id', { preHandler: spend(1) }, async (req, reply) => {
    const p = Id.safeParse(req.params);
    if (!p.success) return reply.code(404).send({ error: 'Not found.' });
    const clip = await load(p.data.id);
    reply.type('audio/mpeg').header('accept-ranges', 'bytes').header('cache-control', 'private, max-age=600');
    // Safari plays nothing unless it can ask for parts.
    const part = readRange(req.headers.range, clip.length);
    if (part === 'bad') return reply.code(416).header('content-range', `bytes */${clip.length}`).send();
    if (!part) return reply.send(clip);
    return reply.code(206).header('content-range', `bytes ${part.from}-${part.to}/${clip.length}`).send(clip.subarray(part.from, part.to + 1));
  });
}
