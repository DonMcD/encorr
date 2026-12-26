import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Spend } from '../app.ts';
import type {} from '../auth/routes.ts';
import { toArtist } from '../discover/discover.ts';
import { albumStatuses } from '../discover/routes.ts';
import type { Deezer } from '../metadata/deezer.ts';
import type { ItemStatus, Library } from '../requests/library.ts';
import type { Requests } from '../requests/store.ts';
import { MOST_FOLLOWED, type Follows, type News } from './store.ts';

const Id = z.object({ id: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER) });
const Seen = z.object({ until: z.number().int().nonnegative() });
export interface NewsData { albums: (News & { status: ItemStatus })[] }

/** Everything here is about the signed-in person only. Nobody else can see who they follow. */
export function registerFollows(app: FastifyInstance, { follows, deezer, requests, library, spend }: { follows: Follows; deezer: Deezer; requests: Requests; library: Library; spend: Spend }) {
  const withStatus = albumStatuses(requests, library);
  app.get('/api/me/following', async (req) => ({ artists: follows.list(req.session!.user.id) }));
  app.put('/api/me/following/:id', { preHandler: spend(2) }, async (req, reply) => {
    const p = Id.safeParse(req.params);
    if (!p.success) return reply.code(404).send({ error: 'That artist does not exist.' });
    const [artist, albums] = await Promise.all([deezer.artist(p.data.id), deezer.allAlbums(p.data.id)]);
    if (!follows.follow(req.session!.user.id, toArtist(artist), albums)) return reply.code(409).send({ error: `You can follow up to ${MOST_FOLLOWED} artists. Unfollow one first.` });
    return { ok: true };
  });
  app.delete('/api/me/following/:id', async (req, reply) => {
    const p = Id.safeParse(req.params);
    if (!p.success) return reply.code(404).send({ error: 'That artist does not exist.' });
    follows.unfollow(req.session!.user.id, p.data.id);
    return { ok: true };
  });
  app.get('/api/me/news', async (req) => ({ albums: withStatus(follows.news(req.session!.user.id)) }) satisfies NewsData);
  app.get('/api/me/news/count', async (req) => ({ unseen: follows.news(req.session!.user.id).filter((a) => a.isNew).length }));
  app.post('/api/me/news/seen', async (req, reply) => {
    const body = Seen.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'That is not valid.' });
    follows.seen(req.session!.user.id, body.data.until);
    return { ok: true };
  });
}
