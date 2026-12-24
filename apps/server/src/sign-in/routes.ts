import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { verifyPassword } from '../auth/passwords.ts';
import { Email, slowDown } from '../auth/routes.ts';
import { LastAdminError, type Store } from '../auth/store.ts';
import { addressKey, createThrottle } from '../auth/throttle.ts';
import { transaction, type Db } from '../db.ts';
import type { People } from '../people/store.ts';
import { PROVIDERS, SignInError, type Identities, type Proof, type Provider } from './identities.ts';
import { OidcSettings, type Oidc, type OidcAttempt } from './oidc.ts';
import { PlexSettings, type Plex } from './plex.ts';

type Purpose = { for: 'signin' } | { for: 'join'; invite: string } | { for: 'connect'; userId: number } | { for: 'setup'; userId: number };
type Attempt = Purpose & { until: number } & ({ provider: 'plex'; pin: { id: number; code: string } } | { provider: 'oidc'; oidc: OidcAttempt });

const Start = z.discriminatedUnion('for', [
  z.object({ for: z.literal('signin') }), z.object({ for: z.literal('join'), invite: z.string().min(1).max(100) }),
  z.object({ for: z.literal('connect'), password: z.string().max(200).default('') }), z.object({ for: z.literal('setup') }),
]);
const Which = z.object({ provider: z.enum(PROVIDERS) });
const Finish = z.object({ search: z.string().max(8000).default('') });
const SaveOidc = z.object({ settings: OidcSettings, secret: z.string().trim().max(1000).optional() });
const NAMES = { plex: 'Plex', oidc: 'single sign-on' };
const MINUTE = 60_000;

export interface SignInOptions { db: Db; store: Store; people: People; identities: Identities; plex: Plex; oidc: Oidc; publicUrl: URL | null }

export function registerSignIn(app: FastifyInstance, o: SignInOptions & { signIn: (req: FastifyRequest, reply: FastifyReply, userId: number) => void; isSecure: (req: FastifyRequest) => boolean }) {
  const { db, store, people, identities, plex, oidc, publicUrl, signIn, isSecure } = o;
  const attempts = new Map<string, Attempt>();
  const hash = (s: string) => createHash('sha256').update(s).digest('hex');
  const cookieName = (req: FastifyRequest) => (isSecure(req) ? '__Host-encorr-attempt' : 'encorr-attempt');
  const cookieOptions = (req: FastifyRequest) => ({ path: '/', httpOnly: true, sameSite: 'lax' as const, secure: isSecure(req) });

  const starts = createThrottle(20, 15 * MINUTE);
  const finishes = createThrottle(30, 15 * MINUTE);
  const passwords = createThrottle(10, 15 * MINUTE);
  const open = { config: { public: true } };
  const admin = { config: { needs: ['admin' as const] } };
  const fail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof SignInError) return reply.code(e.status).send({ error: e.message });
    throw e;
  };

  /** Begins at an outside service. The answer is an address for the browser to go to. */
  app.post('/api/sign-in/:provider/start', open, async (req, reply) => {
    const wait = starts.hit(addressKey(req.ip));
    if (wait) return slowDown(reply, wait);
    const which = Which.safeParse(req.params);
    const body = Start.safeParse(req.body);
    if (!which.success || !body.success) return reply.code(400).send({ error: 'That is not valid.' });
    const { provider } = which.data;
    const b = body.data;
    const user = req.session?.user;
    let purpose: Purpose;
    if (b.for === 'connect') {
      if (!user) return reply.code(401).send({ error: 'Sign in to continue.' });
      const slow = passwords.hit(String(user.id));
      if (slow) return slowDown(reply, slow);
      const current = store.passwordHash(user.id);
      // Otherwise someone who finds a signed-in device could give themselves a lasting way in.
      if (current && !(await verifyPassword(b.password, current))) return reply.code(403).send({ error: 'Your password is not right.' });
      if (identities.of(user.id).has(provider)) return reply.code(409).send({ error: 'That is already connected.' });
      purpose = { for: 'connect', userId: user.id };
    } else if (b.for === 'setup') {
      if (!user?.admin || provider !== 'plex') return reply.code(403).send({ error: 'Your account does not allow this.' });
      purpose = { for: 'setup', userId: user.id };
    } else if (b.for === 'join') {
      if (people.checkLink(b.invite)?.kind !== 'invite') return reply.code(410).send({ error: 'This link has expired or has already been used. Ask for a new one.' });
      purpose = b;
    } else purpose = b;
    if (b.for !== 'setup' && !(provider === 'plex' ? plex.get() : oidc.get())) return reply.code(404).send({ error: 'This way of signing in is turned off.' });

    const here = `${req.protocol}://${req.headers.host}`;
    // The cookie would not be there when the browser comes back to another address.
    if (publicUrl && publicUrl.host !== req.headers.host) return reply.code(409).send({ error: `Open Encorr at ${publicUrl.origin} to do this.` });
    const back = `${publicUrl?.origin ?? here}/signed-in`;
    try {
      const until = Date.now() + 10 * MINUTE;
      const started = provider === 'plex' ? await plex.start(back).then((s) => ({ url: s.url, attempt: { ...purpose, until, provider, pin: s.pin } })) : await oidc.start(back).then((s) => ({ url: s.url, attempt: { ...purpose, until, provider, oidc: s.attempt } }));
      for (const [k, a] of attempts) if (a.until < Date.now()) attempts.delete(k);
      if (attempts.size >= 2000) attempts.delete(attempts.keys().next().value!);
      const secret = randomBytes(32).toString('base64url');
      attempts.set(hash(secret), started.attempt);
      reply.setCookie(cookieName(req), secret, { ...cookieOptions(req), maxAge: 600 });
      return { url: started.url };
    } catch (e) { return fail(reply, e); }
  });

  /** A group that has since been deleted counts as no match. */
  const groupOf = (p: Proof) => (typeof p.group === 'number' ? people.group(p.group) : null)?.id ?? people.defaultGroup().id;

  /** Creates the account for someone new. The email must be free: a matching one is never taken as proof. */
  function create(p: Proof, groupId: number, managesGroup: boolean): number {
    const email = Email.safeParse(p.email);
    if (!email.success) throw new SignInError(`Your ${NAMES[p.provider]} account did not share an email address, which Encorr needs.`);
    if (store.emailTaken(email.data)) throw new SignInError(`There is already an Encorr account with your email. Sign in to it, then connect ${NAMES[p.provider]} on the Account page.`, 409);
    const user = store.createUser({ name: p.name.trim().slice(0, 80) || 'New member', email: email.data, passwordHash: null, groupId });
    identities.add(user.id, p, managesGroup);
    return user.id;
  }

  app.post('/api/sign-in/finish', open, async (req, reply) => {
    const wait = finishes.hit(addressKey(req.ip));
    if (wait) return slowDown(reply, wait);
    const body = Finish.safeParse(req.body);
    const secret = req.cookies[cookieName(req)];
    const key = secret ? hash(secret) : '';
    const a = attempts.get(key);
    // Used up straight away, whatever happens next.
    attempts.delete(key);
    reply.clearCookie(cookieName(req), cookieOptions(req));
    if (!a || a.until < Date.now() || !body.success) return reply.code(410).send({ error: 'This sign-in ran out of time or was started in another browser. Try again.' });
    const user = req.session?.user;
    if ((a.for === 'connect' || a.for === 'setup') && user?.id !== a.userId) return reply.code(403).send({ error: 'You are no longer signed in to the account that started this.' });
    try {
      if (a.for === 'setup') {
        if (a.provider !== 'plex' || !user?.admin) return reply.code(403).send({ error: 'Your account does not allow this.' });
        return { next: '/settings/sign-in', servers: await plex.ownServers(a.pin) };
      }
      let proof: Proof;
      let allowNew: boolean;
      if (a.provider === 'plex') {
        const s = plex.get();
        if (!s) throw new SignInError('This way of signing in is turned off.', 404);
        proof = await plex.prove(a.pin, s.serverId);
        allowNew = s.allowNew;
      } else {
        proof = await oidc.prove(a.oidc, body.data.search);
        allowNew = !!oidc.get()?.allowNew;
      }
      const known = identities.find(proof);

      if (a.for === 'connect') {
        if (known) throw new SignInError('That account is already connected to someone in Encorr.', 409);
        if (identities.of(a.userId).has(a.provider)) throw new SignInError('That is already connected.', 409);
        identities.add(a.userId, proof, false);
        store.audit('account_connected', req.ip, a.userId, { provider: a.provider });
        return { next: '/account' };
      }
      if (known) {
        if (known.disabled) throw new SignInError('Your Encorr account is turned off. Ask an admin for help.', 403);
        if (known.managesGroup && proof.group !== null) {
          // The last admin stays one, so nobody can be locked out by a change of groups.
          try { store.updateUser(known.userId, { groupId: groupOf(proof) }); } catch (e) { if (!(e instanceof LastAdminError)) throw e; }
        }
        store.audit('login', req.ip, known.userId, { provider: a.provider });
        signIn(req, reply, known.userId);
        return { next: '/' };
      }
      let id: number | null;
      if (a.for === 'join') {
        id = people.useLink(a.invite, (use) => (use.kind === 'invite' ? create(proof, use.groupId, false) : null));
        if (!id) throw new SignInError('This invite has expired or has already been used. Ask for a new one.', 410);
      } else {
        if (!store.hasUsers()) throw new SignInError('Encorr is not set up yet.', 409);
        if (!allowNew) throw new SignInError('You do not have an Encorr account yet. Ask an admin for an invite.', 403);
        id = transaction(db, () => create(proof, groupOf(proof), a.provider === 'oidc'));
      }
      store.audit('joined', req.ip, id, { provider: a.provider });
      signIn(req, reply, id);
      return { next: '/' };
    } catch (e) { return fail(reply, e); }
  });

  app.get('/api/me/connections', async (req) => {
    const { id } = req.session!.user;
    const mine = identities.of(id);
    return {
      hasPassword: !!store.passwordHash(id),
      connections: PROVIDERS.map((p) => ({ provider: p, name: p === 'plex' ? 'Plex' : (oidc.get()?.name ?? 'Single sign-on'), on: !!(p === 'plex' ? plex.get() : oidc.get()), label: mine.get(p) ?? null })).filter((c) => c.on || c.label),
    };
  });
  app.delete('/api/me/connections/:provider', async (req, reply) => {
    const { id } = req.session!.user;
    const which = Which.safeParse(req.params);
    if (!which.success || !identities.of(id).has(which.data.provider)) return reply.code(404).send({ error: 'That is not connected.' });
    if (!store.passwordHash(id) && identities.of(id).size < 2) return reply.code(409).send({ error: 'This is your only way to sign in. Ask an admin for a password reset link first.' });
    identities.remove(id, which.data.provider);
    store.audit('account_disconnected', req.ip, id, { provider: which.data.provider });
    return { ok: true };
  });

  app.get('/api/settings/sign-in', admin, async (req) => ({ plex: plex.get(), oidc: oidc.get(), redirect: `${publicUrl?.origin ?? `${req.protocol}://${req.headers.host}`}/signed-in` }));
  app.put('/api/settings/sign-in/plex', admin, async (req, reply) => {
    const body = PlexSettings.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Choose a Plex server.' });
    plex.save(body.data);
    store.audit('sign_in_settings', req.ip, req.session!.user.id, { provider: 'plex', server: body.data.serverName });
    return { ok: true };
  });
  app.put('/api/settings/sign-in/oidc', admin, async (req, reply) => {
    const body = SaveOidc.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues[0]!.message });
    try { await oidc.save(body.data.settings, body.data.secret); } catch (e) { return fail(reply, e); }
    store.audit('sign_in_settings', req.ip, req.session!.user.id, { provider: 'oidc', issuer: body.data.settings.issuer });
    return { ok: true };
  });
  app.delete('/api/settings/sign-in/:provider', admin, async (req, reply) => {
    const which = Which.safeParse(req.params);
    if (!which.success) return reply.code(404).send({ error: 'Not found.' });
    (which.data.provider === 'plex' ? plex : oidc).turnOff();
    store.audit('sign_in_off', req.ip, req.session!.user.id, { provider: which.data.provider });
    return { ok: true };
  });
}
