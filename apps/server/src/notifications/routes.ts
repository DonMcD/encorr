import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { openAddress } from '../auth/address.ts';
import type { Store } from '../auth/store.ts';
import { CHANNELS, DiscordUrl, EVENTS, WebhookUrl, type Notifier } from './notify.ts';

const Params = z.object({ channel: z.enum(CHANNELS) });
const Body = z.object({ url: z.string().optional(), events: z.array(z.enum(EVENTS)).max(EVENTS.length).default([...EVENTS]) });

export function registerNotifications(app: FastifyInstance, { notifier, store }: { notifier: Notifier; store: Store }) {
  const admin = { config: { needs: ['settings.manage' as const] } };
  const read = (params: unknown, body: unknown) => {
    const p = Params.parse(params);
    const b = Body.safeParse(body ?? {});
    if (!b.success) return { error: 'Those settings are not valid.' } as const;
    const url = b.data.url ? (p.channel === 'discord' ? DiscordUrl : WebhookUrl).safeParse(b.data.url) : undefined;
    if (url && !url.success) return { error: url.error.issues[0]!.message } as const;
    return { channel: p.channel, url: url?.data, events: b.data.events } as const;
  };
  app.addHook('preHandler', async (req, reply) => {
    if (req.routeOptions.url?.startsWith('/api/settings/notifications/') && !Params.safeParse(req.params).success) return reply.code(404).send({ error: 'Not found.' });
  });
  app.get('/api/settings/notifications', admin, async () => notifier.settings());
  app.put('/api/settings/notifications/:channel', admin, async (req, reply) => {
    const r = read(req.params, req.body);
    if ('error' in r) return reply.code(400).send({ error: r.error });
    if (!notifier.save(r.channel, r.url, r.events, openAddress(req))) return reply.code(400).send({ error: 'Enter an address first.' });
    store.audit('notification_settings', req.ip, req.session!.user.id, { channel: r.channel });
    return { ok: true };
  });
  app.delete('/api/settings/notifications/:channel', admin, async (req) => {
    const { channel } = Params.parse(req.params);
    notifier.turnOff(channel);
    store.audit('notifications_off', req.ip, req.session!.user.id, { channel });
    return { ok: true };
  });
  app.post('/api/settings/notifications/:channel/test', admin, async (req, reply) => {
    const r = read(req.params, req.body);
    if ('error' in r) return reply.code(400).send({ error: r.error });
    const problem = await notifier.test(r.channel, r.url, openAddress(req));
    return problem ? reply.code(422).send({ error: problem }) : { ok: true };
  });
}
