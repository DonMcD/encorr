import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { hashPassword } from '../auth/passwords.ts';
import { Email, invalid, NewPassword, PersonName, slowDown } from '../auth/routes.ts';
import { LastAdminError, type Store } from '../auth/store.ts';
import { addressKey, createThrottle } from '../auth/throttle.ts';
import { can, covers, effective, Exceptions } from '../auth/permissions.ts';
import { Overrides } from '../lidarr/settings.ts';
import { GroupDetails, PersonLimit, type People, type Person } from './store.ts';

const Id = z.object({ id: z.coerce.number().int().positive() });
const Change = z.object({ groupId: Id.shape.id, disabled: z.boolean(), exceptions: Exceptions, limit: PersonLimit, options: Overrides }).partial().strict();
const Invite = z.object({ groupId: Id.shape.id, note: z.string().trim().max(80).default('') });
const Token = z.object({ token: z.string().min(1).max(100) });
const Join = Token.extend({ name: PersonName, email: Email, password: NewPassword });
const Reset = Token.extend({ password: NewPassword });
const Page = z.object({ before: z.coerce.number().int().positive().default(Number.MAX_SAFE_INTEGER), limit: z.coerce.number().int().min(1).max(100).default(50) });
const GONE = 'This link has expired or has already been used. Ask for a new one.';

export function registerPeople(app: FastifyInstance, o: { people: People; store: Store; publicUrl: URL | null; signIn: (req: FastifyRequest, reply: FastifyReply, userId: number) => void }) {
  const { people, store, signIn } = o;
  const admin = { config: { needs: ['admin' as const] } };
  const manage = { config: { needs: ['people.manage' as const] } };
  const inviting = { config: { needs: ['people.manage' as const, 'people.invite' as const] } };
  const EMAIL_TAKEN = 'There is already an account with that email. Sign in instead.';
  const TOO_MUCH = 'You cannot give more access than you have yourself.';

  /** The person being changed. Answers for itself when there is nobody, or they have more access than whoever asks. */
  const target = (req: FastifyRequest, reply: FastifyReply): Person | null => {
    const p = Id.safeParse(req.params);
    const person = p.success ? people.get(p.data.id) : null;
    if (!person) { reply.code(404).send({ error: 'That person does not exist.' }); return null; }
    const me = req.session!.user;
    if (person.id !== me.id && !people.mayManage(me, person)) { reply.code(403).send({ error: 'You cannot change someone who has more access than you.' }); return null; }
    return person;
  };

  app.get('/api/people', inviting, async (req) => {
    const me = req.session!.user;
    const all = can(me, 'people.manage');
    return {
      people: all ? people.list() : [], invites: people.invites().filter((i) => all || i.createdBy === me.id),
      // `usable` groups are the ones this person may put someone in.
      groups: people.groups().map((g) => ({ ...g, usable: covers(me, g) })), defaultGroup: people.defaultGroup().id, publicUrl: o.publicUrl?.origin ?? null,
    };
  });

  app.patch('/api/people/:id', manage, async (req, reply) => {
    const person = target(req, reply);
    if (!person) return reply;
    const body = Change.safeParse(req.body);
    if (!body.success) return invalid(reply, body.error);
    const { groupId, disabled, ...rules } = body.data;
    const me = req.session!.user;
    // An admin may still set their own Lidarr defaults.
    if (person.id === me.id && (!me.admin || groupId !== undefined || disabled !== undefined || rules.exceptions || rules.limit)) return reply.code(409).send({ error: 'You cannot change your own access.' });
    const group = people.group(groupId ?? person.groupId);
    if (!group) return reply.code(400).send({ error: 'That group does not exist.' });
    if (!covers(me, { admin: group.admin, permissions: effective(group, rules.exceptions ?? person.exceptions) })) return reply.code(403).send({ error: TOO_MUCH });
    try {
      if (groupId !== undefined || disabled !== undefined) store.updateUser(person.id, { ...(groupId !== undefined ? { groupId } : {}), ...(disabled !== undefined ? { disabled } : {}) });
    } catch (e) {
      if (e instanceof LastAdminError) return reply.code(409).send({ error: e.message });
      throw e;
    }
    people.update(person.id, rules);
    store.audit('person_changed', req.ip, me.id, { name: person.name, ...body.data, ...(groupId !== undefined ? { group: group.name } : {}) });
    return { ok: true };
  });
  app.delete('/api/people/:id', manage, async (req, reply) => {
    const person = target(req, reply);
    if (!person) return reply;
    if (person.id === req.session!.user.id) return reply.code(409).send({ error: 'You cannot delete your own account.' });
    try { people.remove(person.id); } catch (e) {
      if (e instanceof LastAdminError) return reply.code(409).send({ error: e.message });
      throw e;
    }
    store.audit('person_deleted', req.ip, req.session!.user.id, { name: person.name });
    return { ok: true };
  });
  app.post('/api/people/:id/reset', manage, async (req, reply) => {
    const person = target(req, reply);
    if (!person) return reply;
    if (person.id === req.session!.user.id) return reply.code(409).send({ error: 'Change your own password on the Account page.' });
    if (person.disabled) return reply.code(409).send({ error: 'Enable this account first.' });
    store.audit('reset_link', req.ip, req.session!.user.id, { name: person.name });
    return { token: people.resetLink(req.session!.user.id, person.id) };
  });

  app.post('/api/invites', inviting, async (req, reply) => {
    const body = Invite.safeParse(req.body);
    if (!body.success) return invalid(reply, body.error);
    const me = req.session!.user;
    const group = people.group(body.data.groupId);
    if (!group) return reply.code(400).send({ error: 'That group does not exist.' });
    if (!people.mayInvite(me, group)) return reply.code(403).send({ error: TOO_MUCH });
    store.audit('invited', req.ip, me.id, { group: group.name, note: body.data.note });
    return { token: people.invite(me.id, group.id, body.data.note) };
  });
  app.delete<{ Params: { id: string } }>('/api/invites/:id', inviting, async (req, reply) => {
    const me = req.session!.user;
    const invite = people.invites().find((i) => i.id === req.params.id && (can(me, 'people.manage') || i.createdBy === me.id));
    if (!invite) return reply.code(404).send({ error: 'That invite is already gone.' });
    people.cancelInvite(invite.id);
    store.audit('invite_cancelled', req.ip, me.id);
    return { ok: true };
  });

  /** The group to change. Admins always keep everything, so nobody can be locked out by mistake. */
  const changeable = (req: FastifyRequest, reply: FastifyReply) => {
    const p = Id.safeParse(req.params);
    const group = p.success ? people.group(p.data.id) : null;
    if (!group) { reply.code(404).send({ error: 'That group does not exist.' }); return null; }
    if (group.admin) { reply.code(409).send({ error: 'The Admins group cannot be changed.' }); return null; }
    return group;
  };
  const NAME_TAKEN = 'There is already a group with that name.';
  app.post('/api/groups', admin, async (req, reply) => {
    const body = GroupDetails.safeParse(req.body);
    if (!body.success) return invalid(reply, body.error);
    if (people.groupNamed(body.data.name)) return reply.code(409).send({ error: NAME_TAKEN });
    const id = people.addGroup(body.data);
    store.audit('group_added', req.ip, req.session!.user.id, { ...body.data });
    return { id };
  });
  app.put('/api/groups/:id', admin, async (req, reply) => {
    const group = changeable(req, reply);
    if (!group) return reply;
    const body = GroupDetails.safeParse(req.body);
    if (!body.success) return invalid(reply, body.error);
    if ((people.groupNamed(body.data.name) ?? group.id) !== group.id) return reply.code(409).send({ error: NAME_TAKEN });
    people.changeGroup(group.id, body.data);
    store.audit('group_changed', req.ip, req.session!.user.id, { ...body.data });
    return { ok: true };
  });
  app.delete('/api/groups/:id', admin, async (req, reply) => {
    const group = changeable(req, reply);
    if (!group) return reply;
    if (group.people) return reply.code(409).send({ error: 'Move the people in this group to another one first.' });
    if (group.id === people.defaultGroup().id) return reply.code(409).send({ error: 'New people join this group. Choose another one for them first.' });
    people.removeGroup(group.id);
    store.audit('group_deleted', req.ip, req.session!.user.id, { name: group.name });
    return { ok: true };
  });
  app.put('/api/settings/default-group', admin, async (req, reply) => {
    const body = Id.safeParse(req.body);
    const group = body.success ? people.group(body.data.id) : null;
    if (!group || group.admin) return reply.code(400).send({ error: 'Choose another group.' });
    people.setDefaultGroup(group.id);
    store.audit('default_group', req.ip, req.session!.user.id, { name: group.name });
    return { ok: true };
  });

  app.get('/api/activity', { config: { needs: ['activity.view'] } }, async (req, reply) => {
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
      return store.createUser({ name, email, passwordHash, groupId: u.groupId });
    });
    if (!user) return store.emailTaken(email) ? reply.code(409).send({ error: EMAIL_TAKEN }) : reply.code(410).send({ error: GONE });
    store.audit('joined', req.ip, user.id);
    signIn(req, reply, user.id);
    return { ok: true };
  });
}
