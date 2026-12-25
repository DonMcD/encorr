import type {} from '@fastify/cookie';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Oidc } from '../sign-in/oidc.ts';
import type { Plex } from '../sign-in/plex.ts';
import type { Secrets } from '../secrets.ts';
import { hashPassword, verifyPassword } from './passwords.ts';
import { can, type Permission } from './permissions.ts';
import type { Session, Store } from './store.ts';
import { createThrottle } from './throttle.ts';

declare module 'fastify' {
  interface FastifyRequest { session: Session | null }
  interface FastifyContextConfig {
    /** Reachable without signing in. Everything else needs a session. */
    public?: boolean;
    /** Any one of these is enough. Leave out to allow anyone signed in. */
    needs?: (Permission | 'admin')[];
  }
}

export const Email = z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address.'));
export const NewPassword = z.string().min(10, 'Use at least 10 characters for the password.').max(200, 'Use at most 200 characters for the password.');
export const PersonName = z.string().trim().min(1, 'Enter your name.').max(80);
const Setup = z.object({ code: z.string().max(50), name: PersonName, email: Email, password: NewPassword });
const Login = z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().max(200) });
const ChangePassword = z.object({ current: z.string().max(200), password: NewPassword });

/** No letters or digits that are easy to mix up when copying from a log. */
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function createSetupCode(): string {
  const chars = Array.from({ length: 12 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
  return chars.replace(/(.{4})(?=.)/g, '$1-');
}
const plainCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
function sameCode(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(plainCode(a)), Buffer.from(plainCode(b))];
  return x.length === y.length && timingSafeEqual(x, y);
}

export const invalid = (reply: FastifyReply, error: z.ZodError) => reply.code(400).send({ error: error.issues[0]?.message ?? 'Check what you entered.' });
export const slowDown = (reply: FastifyReply, wait: number) => {
  const minutes = Math.ceil(wait / 60);
  return reply.code(429).header('retry-after', wait).send({ error: `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.` });
};

export interface AuthOptions { store: Store; secrets: Secrets; publicUrl: URL | null; setupCode: string; plex: Pick<Plex, 'get'>; oidc: Pick<Oidc, 'get'> }

export function registerAuth(app: FastifyInstance, { store, secrets, publicUrl, setupCode, plex, oidc }: AuthOptions) {
  const isSecure = (req: FastifyRequest) => publicUrl?.protocol === 'https:' || req.protocol === 'https';
  // The __Host- prefix makes browsers refuse the cookie unless it is secure and tied to this exact site.
  const cookieName = (req: FastifyRequest) => (isSecure(req) ? '__Host-encorr' : 'encorr');
  const deviceCookie = (req: FastifyRequest) => `${cookieName(req)}-device`;
  const cookieOptions = (req: FastifyRequest) => ({ path: '/', httpOnly: true, sameSite: 'lax' as const, secure: isSecure(req) });

  function signIn(req: FastifyRequest, reply: FastifyReply, userId: number) {
    const token = store.createSession(userId, req.ip, req.headers['user-agent'] ?? '');
    reply.setCookie(cookieName(req), token, { ...cookieOptions(req), maxAge: 180 * 86_400 });
    // Kept after signing out. It gives no access, only its own allowance of password attempts.
    reply.setCookie(deviceCookie(req), secrets.encrypt(`${userId}.${randomBytes(12).toString('base64url')}`, 'device'), { ...cookieOptions(req), maxAge: 365 * 86_400 });
  }

  /** Names this browser if it has signed in to the account before. */
  function knownDevice(req: FastifyRequest, userId: number | undefined): string | null {
    try {
      const device = secrets.decrypt(req.cookies[deviceCookie(req)] ?? '', 'device');
      return device.split('.')[0] === String(userId) ? device : null;
    } catch { return null; }
  }

  app.decorateRequest('session', null);
  app.addHook('onRequest', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    if (req.method !== 'GET' && req.method !== 'HEAD' && !fromThisSite(req, publicUrl)) {
      return reply.code(403).send({ error: 'This request came from another site.' });
    }
    const token = req.cookies[cookieName(req)];
    req.session = token ? store.useSession(token) : null;
    if (req.is404 || req.routeOptions.config.public) return;
    if (!req.session) return reply.code(401).send({ error: 'Sign in to continue.' });
    const { needs } = req.routeOptions.config;
    const { user } = req.session;
    if (needs && !user.admin && !needs.some((n) => n !== 'admin' && can(user, n))) return reply.code(403).send({ error: 'Your account does not allow this.' });
  });

  const QUARTER = 15 * 60_000;
  // Counted by account, not by address: behind a proxy everyone can seem to share one address.
  const perAccount = createThrottle(10, QUARTER);
  // Separate, so a stranger's wrong guesses do not lock people out on the devices they use.
  const perDevice = createThrottle(10, QUARTER);
  // For the whole server, because checking a password is slow on purpose. Short, so it soon recovers.
  const newDevices = createThrottle(60, 60_000);
  const setups = createThrottle(60, 60_000);
  const passwordChanges = createThrottle(10, QUARTER);

  app.get('/api/status', { config: { public: true } }, async (req) => ({ setupNeeded: !store.hasUsers(), user: req.session?.user ?? null, plex: !!plex.get(), oidc: oidc.get()?.name ?? null }));

  app.post('/api/setup', { config: { public: true } }, async (req, reply) => {
    if (store.hasUsers()) return reply.code(409).send({ error: 'Encorr is already set up. Sign in instead.' });
    const wait = setups.hit('');
    if (wait) return slowDown(reply, wait);
    const body = Setup.safeParse(req.body);
    if (!body.success) return invalid(reply, body.error);
    if (!sameCode(body.data.code, setupCode)) return reply.code(403).send({ error: 'That setup code is not right. Copy it from the Encorr log.' });
    const { name, email, password } = body.data;
    const user = store.createFirstAdmin({ name, email, passwordHash: await hashPassword(password) });
    if (!user) return reply.code(409).send({ error: 'Encorr is already set up. Sign in instead.' });
    store.audit('setup', req.ip, user.id);
    signIn(req, reply, user.id);
    return { user };
  });

  app.post('/api/auth/login', { config: { public: true } }, async (req, reply) => {
    const body = Login.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Enter your email and password.' });
    const { email, password } = body.data;
    const found = store.findLogin(email);
    const device = knownDevice(req, found?.user.id);
    const wait = device ? perDevice.hit(device) : newDevices.hit('') || perAccount.hit(email);
    if (wait) return slowDown(reply, wait);
    if (!(await verifyPassword(password, found?.passwordHash ?? null)) || !found) {
      store.audit('login_failed', req.ip, found?.user.id ?? null);
      return reply.code(401).send({ error: 'That email or password is not right.' });
    }
    if (!device) perAccount.clear(email);
    store.audit('login', req.ip, found.user.id);
    signIn(req, reply, found.user.id);
    return { user: found.user };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    store.endSession(req.session!.user.id, req.session!.id);
    reply.clearCookie(cookieName(req), cookieOptions(req));
    return { ok: true };
  });

  app.post('/api/me/password', async (req, reply) => {
    const { user, id } = req.session!;
    const wait = passwordChanges.hit(String(user.id));
    if (wait) return slowDown(reply, wait);
    const body = ChangePassword.safeParse(req.body);
    if (!body.success) return invalid(reply, body.error);
    if (!(await verifyPassword(body.data.current, store.passwordHash(user.id)))) return reply.code(403).send({ error: 'Your current password is not right.' });
    store.setPassword(user.id, await hashPassword(body.data.password), id);
    store.audit('password_changed', req.ip, user.id);
    return { ok: true };
  });

  app.get('/api/me/sessions', async (req) => {
    const { user, id } = req.session!;
    return { sessions: store.listSessions(user.id).map((s) => ({ ...s, current: s.id === id })) };
  });

  app.delete<{ Params: { id: string } }>('/api/me/sessions/:id', async (req, reply) => {
    if (!store.endSession(req.session!.user.id, req.params.id)) return reply.code(404).send({ error: 'That device is already signed out.' });
    return { ok: true };
  });

  return { signIn, isSecure };
}

/** Browsers always say where a change came from. Requests that do not say are refused. */
function fromThisSite(req: FastifyRequest, publicUrl: URL | null): boolean {
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined) return site === 'same-origin';
  const { origin } = req.headers;
  if (!origin || !URL.canParse(origin)) return false;
  return origin === publicUrl?.origin || new URL(origin).host === req.headers.host;
}
