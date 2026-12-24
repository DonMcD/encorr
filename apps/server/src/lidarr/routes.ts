import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { can } from '../auth/permissions.ts';
import type {} from '../auth/routes.ts';
import type { Store } from '../auth/store.ts';
import type { People } from '../people/store.ts';
import type { Requests } from '../requests/store.ts';
import { LidarrError } from './client.ts';
import { Defaults, LidarrUrl, problemsWith, type LidarrSettings } from './settings.ts';

const Key = z.string().trim().min(1).max(200).optional();
const Test = z.object({ url: LidarrUrl, key: Key });
const Save = Test.extend({ defaults: Defaults });

export function registerLidarrSettings(app: FastifyInstance, o: { settings: LidarrSettings; store: Store; people: People; requests: Requests; onSaved: () => void }) {
  const { settings, store } = o;
  const admin = { config: { needs: ['settings.manage' as const] } };
  const answer = (reply: FastifyReply, e: unknown) => {
    if (!(e instanceof LidarrError)) throw e;
    return reply.code(422).send({ error: e.message });
  };

  app.get('/api/settings/lidarr', admin, async (req) => {
    const saved = settings.get();
    if (!saved) return { saved: null, options: null, problems: [] };
    try {
      // Opening the page always shows what Lidarr has right now.
      const options = await settings.options(0);
      return { saved, options, problems: problemsWith(saved.defaults, options) };
    } catch (e) {
      if (!(e instanceof LidarrError)) throw e;
      req.log.warn(e.message);
      return { saved, options: null, problems: [e.message] };
    }
  });
  app.post('/api/settings/lidarr/test', admin, async (req, reply) => {
    const body = Test.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues[0]!.message });
    try {
      return { options: await settings.clientFor(body.data.url, body.data.key).options() };
    } catch (e) { return answer(reply, e); }
  });
  app.put('/api/settings/lidarr', admin, async (req, reply) => {
    const body = Save.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues[0]!.message });
    const { url, key, defaults } = body.data;
    try {
      const problems = problemsWith(defaults, await settings.clientFor(url, key).options());
      if (problems.length) return reply.code(422).send({ error: problems.join(' ') });
      settings.save(url, key, defaults);
    } catch (e) { return answer(reply, e); }
    store.audit('lidarr_settings', req.ip, req.session!.user.id, { url });
    o.onSaved();
    return { ok: true };
  });
  /** For choosing other settings on one request, or for a person or group. */
  app.get('/api/request-options', { config: { needs: ['request.options', 'requests.manage', 'people.manage'] } }, async (req, reply) => {
    // For a waiting request, start from what would be used for that person.
    const id = z.object({ request: z.coerce.number().int().optional() }).safeParse(req.query).data?.request;
    const { user } = req.session!;
    const r = id && can(user, 'requests.manage') ? o.requests.get(id) : null;
    try {
      const { qualityProfiles, metadataProfiles, rootFolders } = await settings.options();
      const { qualityProfileId, metadataProfileId, rootFolder } = { ...settings.get()!.defaults, ...(r ? { ...o.people.options(r.requestedBy[0]?.id), ...r.options } : {}) };
      return { qualityProfiles, metadataProfiles, rootFolders: rootFolders.map((f) => ({ name: f.name, path: f.path })), defaults: { qualityProfileId, metadataProfileId, rootFolder } };
    } catch (e) { return answer(reply, e); }
  });
}
