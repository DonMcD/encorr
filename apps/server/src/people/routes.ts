import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { hashPassword } from '../auth/passwords.ts';
import { Email, invalid, NewPassword, PersonName, slowDown } from '../auth/routes.ts';
import { LastAdminError, type Store } from '../auth/store.ts';
import { addressKey, createThrottle } from '../auth/throttle.ts';
import { Overrides } from '../lidarr/settings.ts';
import { Rules, type People } from './store.ts';

const Id = z.object({ id: z.coerce.number().int().positive() });
const RoleName = z.enum(['admin', 'manager', 'user']);
const Change = Rules.partial().extend({ role: RoleName.optional(), disabled: z.boolean().optional(), options: Overrides.optional() }).strict();
const Invite = z.object({ role: RoleName, note: z.string().trim().max(80).default('') });
const Token = z.object({ token: z.string().min(1).max(100) });
const Join = Token.extend({ name: PersonName, email: Email, password: NewPassword });
const Reset = Token.extend({ password: NewPassword });
const Page = z.object({ before: z.coerce.number().int().positive().default(Number.MAX_SAFE_INTEGER), limit: z.coerce.number().int().min(1).max(100).default(50) });
const GONE = 'This link has expired or has already been used. Ask for a new one.';

export function registerPeople(app: FastifyInstance, o: { people: People; store: Store; publicUrl: URL | null; signIn: (req: FastifyRequest, reply: FastifyReply, userId: number) => void }) {
  const { people, store, signIn } = o;
  const admin = { config: { roles: ['admin' as const] } };
  const EMAIL_TAKEN = 'There is already an account with that email. Sign in instead.';
  const missing = (reply: FastifyReply) => reply.code(404).send({ error: 'That person does not exist.' });
  const nameOf = (id: number) => people.list().find((p) => p.id === id)?.name ?? '';
  /** The person being changed. Answers 404 when they do not exist. */
  const target = (req: FastifyRequest, reply: FastifyReply): number | null => {
    const p = Id.safeParse(req.params);
    if (!p.success || !people.exists(p.data.id)) { missing(reply); return null; }
    return p.data.id;
  };

  app.get('/api/people', admin, async () => ({ people: people.list(), invites: people.invites(), newMember: people.newMember(), publicUrl: o.publicUrl?.origin ?? null }));

  app.patch('/api/people/:id', admin, async (req, reply) => {
    const id = target(req, reply);
    if (id === null) return reply;
    const body = Change.safeParse(req.body);
    if (!body.success) return invalid(reply, body.error);
    const { role, disabled, ...rules } = body.data;
    const me = req.session!.user.id;
    if (id === me && (role !== undefined || disabled !== undefined)) return reply.code(409).send({ error: 'You cannot change your own role or disable yourself.' });
    try {
      if (role !== undefined || disabled !== undefined) store.updateUser(id, { ...(role !== undefined ? { role } : {}), ...(disabled !== undefined ? { disabled } : {}) });
    } catch (e) {
      if (e instanceof LastAdminError) return reply.code(409).send({ error: e.message });
      throw e;
    }
    people.update(id, rules);
    store.audit('person_changed', req.ip, me, { name: nameOf(id), ...body.data });
    return { ok: true };
  });
  app.delete('/api/people/:id', admin, async (req, reply) => {
    const id = target(req, reply);
    if (id === null) return reply;
    if (id === req.session!.user.id) return reply.code(409).send({ error: 'You cannot delete your own account.' });
    const name = nameOf(id);
    try { people.remove(id); } catch (e) {
      if (e instanceof LastAdminError) return reply.code(409).send({ error: e.message });
      throw e;
    }
    store.audit('person_deleted', req.ip, req.session!.user.id, { name });
    return { ok: true };
  });
  app.post('/api/people/:id/reset', admin, async (req, reply) => {
    const id = target(req, reply);
    if (id === null) return reply;
    if (people.list().find((p) => p.id === id)!.disabled) return reply.code(409).send({ error: 'Enable this account first.' });
    store.audit('reset_link', req.ip, req.session!.user.id, { name: nameOf(id) });
    return { token: people.resetLink(req.session!.user.id, id) };
  });

  app.post('/api/invites', admin, async (req, reply) => {
    const body = Invite.safeParse(req.body);
    if (!body.success) return invalid(reply, body.error);
    store.audit('invited', req.ip, req.session!.user.id, { ...body.data });
    return { token: people.invite(req.session!.user.id, body.data.role, body.data.note) };
  });
  app.delete<{ Params: { id: string } }>('/api/invites/:id', admin, async (req, reply) => {
    if (!people.cancelInvite(req.params.id)) return reply.code(404).send({ error: 'That invite is already gone.' });
    store.audit('invite_cancelled', req.ip, req.session!.user.id);
    return { ok: true };
  });
  app.put('/api/settings/new-member', admin, async (req, reply) => {
    const body = Rules.safeParse(req.body);
    if (!body.success) return invalid(reply, body.error);
    people.setNewMember(body.data);
    store.audit('new_member_settings', req.ip, req.session!.user.id);
    return { ok: true };
  });
  app.get('/api/activity', admin, async (req, reply) => {
    const q = Page.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: 'That page is not valid.' });
    const rows = people.activity(q.data.before, q.data.limit + 1);
    return { activity: rows.slice(0, q.data.limit), next: rows.length > q.data.limit ? rows[q.data.limit - 1]!.id : null };
  });

  const tries = createThrottle(30, 15 * 60_000);
  const open = { config: { public: true } };
  app.post('/api/links/check', open, async (req, reply) => {
    const wait = tries.hit(addressKey(req.ip));
    if (wait) return slowDown(reply, wait);
    const body = Token.safeParse(req.body);
    const use = body.success ? people.checkLink(body.data.token) : null;
    if (!use) return reply.code(410).send({ error: GONE });
    return use.kind === 'invite' ? { kind: 'invite' } : { kind: 'reset', email: use.email };
  });
  app.post('/api/links/use', open, async (req, reply) => {
    const wait = tries.hit(addressKey(req.ip));
    if (wait) return slowDown(reply, wait);
    const token = Token.safeParse(req.body);
    const use = token.success ? people.checkLink(token.data.token) : null;
    if (!use) return reply.code(410).send({ error: GONE });
    if (use.kind === 'reset') {
      const body = Reset.safeParse(req.body);
      if (!body.success) return invalid(reply, body.error);
      const passwordHash = await hashPassword(body.data.password);
      const id = people.useLink(body.data.token, (u) => { if (u.kind !== 'reset') return null; store.replacePassword(u.userId, passwordHash); return u.userId; });
      if (!id) return reply.code(410).send({ error: GONE });
      store.audit('password_reset', req.ip, id);
      signIn(req, reply, id);
      return { ok: true };
    }
    const body = Join.safeParse(req.body);
    if (!body.success) return invalid(reply, body.error);
    const { name, email, password } = body.data;
    if (store.emailTaken(email)) return reply.code(409).send({ error: EMAIL_TAKEN });
    const passwordHash = await hashPassword(password);
    const user = people.useLink(body.data.token, (u) => {
      if (u.kind !== 'invite' || store.emailTaken(email)) return null;
      const created = store.createUser({ name, email, passwordHash, role: u.role });
      people.update(created.id, people.newMember());
      return created;
    });
    if (!user) return store.emailTaken(email) ? reply.code(409).send({ error: EMAIL_TAKEN }) : reply.code(410).send({ error: GONE });
    store.audit('joined', req.ip, user.id);
    signIn(req, reply, user.id);
    return { ok: true };
  });
}
