import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const Art = z.object({ kind: z.enum(['artist', 'cover']), hash: z.string().regex(/^[0-9a-f]{32}$/) });
const HOST = 'https://cdn-images.dzcdn.net/images/';
const MAX_BYTES = 2_000_000;

/** Turns a Deezer picture address into one served by Encorr, or '' when it is not one we know. */
export function artworkPath(url: string | null | undefined): string {
  const m = /\/images\/(artist|cover)\/([0-9a-f]{32})\//.exec(url ?? '');
  return m ? `/api/artwork/${m[1]}/${m[2]}` : '';
}

/** Accepts artwork IDs only, never an address, so it cannot be used to reach other servers. */
export function registerArtwork(app: FastifyInstance, call: typeof fetch = fetch) {
  app.get('/api/artwork/:kind/:hash', async (req, reply) => {
    const p = Art.safeParse(req.params);
    if (!p.success) return reply.code(404).send({ error: 'Not found.' });
    const res = await call(`${HOST}${p.data.kind}/${p.data.hash}/500x500-000000-80-0-0.jpg`, { redirect: 'error', signal: AbortSignal.timeout(10_000) }).catch(() => null);
    const type = res?.headers.get('content-type') ?? '';
    if (!res?.ok || !/^image\/(jpeg|png|webp)$/.test(type)) return reply.code(404).send({ error: 'Not found.' });
    const image = Buffer.from(await res.arrayBuffer());
    if (image.length > MAX_BYTES) return reply.code(404).send({ error: 'Not found.' });
    return reply.type(type).header('cache-control', 'private, max-age=604800, immutable').send(image);
  });
}
