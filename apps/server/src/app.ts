import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import serveStatic from '@fastify/static';
import Fastify, { type FastifyContextConfig, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import { registerArtwork } from './artwork.ts';
import { registerAuth, type AuthOptions } from './auth/routes.ts';
import { createThrottle } from './auth/throttle.ts';
import { registerLidarrSettings } from './lidarr/routes.ts';
import type { LidarrSettings } from './lidarr/settings.ts';
import type { Deezer } from './metadata/deezer.ts';
import { BusyError, NotFoundError } from './metadata/limit.ts';
import { registerFollows } from './follows/routes.ts';
import type { Follows } from './follows/store.ts';
import { registerImport } from './import/routes.ts';
import type { Imports } from './import/jobs.ts';
import type { YouTube } from './import/youtube.ts';
import { createAsk } from './requests/ask.ts';
import { registerPreviews } from './previews.ts';
import type { Notifier } from './notifications/notify.ts';
import { registerNotifications } from './notifications/routes.ts';
import { registerPeople } from './people/routes.ts';
import type { People } from './people/store.ts';
import { registerDiscover } from './discover/routes.ts';
import type { SuggestionsFor } from './discover/suggestions.ts';
import type { Genres } from './discover/genres.ts';
import type { FreshReleases } from './discover/discover.ts';
import type { Db } from './db.ts';
import type { Identities } from './sign-in/identities.ts';
import type { Oidc } from './sign-in/oidc.ts';
import type { Plex } from './sign-in/plex.ts';
import { registerSignIn } from './sign-in/routes.ts';
import type { Library } from './requests/library.ts';
import { addStatuses, registerRequests } from './requests/routes.ts';
import type { Requests } from './requests/store.ts';
import { search } from './search/search.ts';

const Query = z.object({ q: z.string().max(5000).default(''), limit: z.coerce.number().int().min(1).max(25).default(10) });
/** Counts a page's calls to Deezer against the person who opened it. */
export type Spend = (calls: number) => (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
export interface AppRoute { method: string; url: string; config: FastifyContextConfig | undefined }
declare module 'fastify' {
  /** Every registered route, so a test can prove that none is open by accident. */
  interface FastifyInstance { routeList: AppRoute[] }
}
export interface AppOptions extends AuthOptions {
  db: Db;
  identities: Identities;
  plex: Plex;
  oidc: Oidc;
  deezer: Deezer;
  fresh: FreshReleases;
  genres: Genres;
  suggestions: SuggestionsFor;
  follows: Follows;
  imports: Imports;
  youtube: YouTube;
  settings: LidarrSettings;
  requests: Requests;
  library: Library;
  people: People;
  notifier: Notifier;
  /** Called when there may be new work: a request was made or the settings changed. */
  onChange?: () => void;
  onLidarrSaved?: () => void;
  /** Folder with the built web app. */
  webDir?: string;
  fetch?: typeof fetch;
  /** How long a new request can be undone before it is sent. */
  undoMs?: number;
  /** Lets tests add routes before the server is ready. */
  extend?: (app: FastifyInstance) => void;
}

export async function createApp(o: AppOptions) {
  // Reverse proxies sit on a private network, so theirs are the only forwarded headers used. Someone at home can still fake
  // them, so a visitor's address is only for showing in the activity log. Never base a limit or a permission on it.
  const app = Fastify({ trustProxy: ['loopback', 'linklocal', 'uniquelocal'], bodyLimit: 64 * 1024,
    // Fastify waits forever by default, which lets a few half-sent requests hold connections open.
    requestTimeout: 30_000, http: { headersTimeout: 15_000, connectionsCheckingInterval: 5_000 }, logger: false });
  const routeList: AppRoute[] = [];
  app.decorate('routeList', routeList);
  app.addHook('onRoute', (r) => {
    // A mistyped rule would otherwise be ignored and leave the route open to anyone signed in.
    const unknown = Object.keys(r.config ?? {}).filter((k) => !['public', 'needs', 'method', 'url'].includes(k));
    if (r.url.startsWith('/api/') && unknown.length) throw new Error(`Route ${r.url} has an unknown rule: ${unknown.join(', ')}`);
  });
  app.addHook('onRoute', (r) => { routeList.push({ method: String(r.method), url: r.url, config: r.config }); });
  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"], imgSrc: ["'self'", 'data:'], styleSrc: ["'self'"], objectSrc: ["'none'"],
        baseUri: ["'none'"], formAction: ["'self'"], frameAncestors: ["'none'"],
      },
    },
    referrerPolicy: { policy: 'no-referrer' },
    strictTransportSecurity: false,
  });
  app.setErrorHandler((error: Error & { statusCode?: number }, _req, reply) => {
    if (error instanceof BusyError) return reply.code(503).header('retry-after', '3').send({ error: 'Music search is busy. Try again in a few seconds.' });
    if (error instanceof NotFoundError) return reply.code(404).send({ error: 'That was not found.' });
    if (error.statusCode && error.statusCode < 500) return reply.code(error.statusCode).send({ error: 'That request is not valid.' });
    console.error(error);
    return reply.code(500).send({ error: 'Something went wrong.' });
  });

  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-robots-tag', 'noindex, nofollow');
    // Only promise HTTPS when this visit really used it.
    if (req.protocol === 'https') reply.header('strict-transport-security', 'max-age=31536000');
  });

  const { signIn, isSecure } = registerAuth(app, o);
  // Deezer allows the whole server 45 calls in 5 seconds. One person gets about half of that, so nobody can stop the others.
  const lookups = createThrottle(24, 5000);
  const spend: Spend = (calls) => async (req, reply) => {
    const wait = lookups.hit(String(req.session!.user.id), calls);
    if (wait) return reply.code(429).header('retry-after', wait).send({ error: `That was a lot at once. Try again in ${wait} seconds.` });
  };
  registerSignIn(app, { ...o, signIn, isSecure });
  registerDiscover(app, { ...o, spend });
  registerPeople(app, { people: o.people, store: o.store, signIn });
  registerNotifications(app, o);
  registerArtwork(app, o.fetch);
  registerPreviews(app, { deezer: o.deezer, spend, ...(o.fetch ? { fetch: o.fetch } : {}) });
  registerFollows(app, { ...o, spend });
  const onChange = o.onChange ?? (() => {});
  registerLidarrSettings(app, { settings: o.settings, store: o.store, people: o.people, requests: o.requests, onSaved: () => { o.requests.wake(); o.onLidarrSaved?.(); onChange(); } });
  const ask = createAsk(o);
  registerRequests(app, { ...o, ask, onChange, spend });
  registerImport(app, { ...o, ask, onChange });

  const searches = createThrottle(60, 60_000);
  app.get('/api/health', { config: { public: true } }, async () => ({ ok: true }));
  app.get('/api/search', { preHandler: spend(3) }, async (req, reply) => {
    const query = Query.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: 'That search is not valid.' });
    // Deezer's limit is shared by the whole server, so one person cannot use it all.
    const wait = searches.hit(String(req.session!.user.id));
    if (wait) return reply.code(429).header('retry-after', wait).send({ error: `You are searching very quickly. Try again in ${wait} seconds.` });
    return { ...addStatuses(await search(o.deezer, query.data.q, query.data.limit), o.requests, o.library), genres: o.genres.find(query.data.q) };
  });
  o.extend?.(app);

  const page = o.webDir && existsSync(join(o.webDir, 'index.html')) 
    ? readFileSync(join(o.webDir, 'index.html'), 'utf8')
    : null;
  /** Link previews need a full address. It comes from the visitor, so anything unusual is left out. */
  const shareImage = (req: FastifyRequest) => (/^[\w.-]+(:\d+)?$/.test(req.headers.host ?? '') ? `<meta property="og:image" content="${req.protocol === 'https' ? 'https' : 'http'}://${req.headers.host}/og-image.png" />` : '');
  if (page) {
    await app.register(async (scope) => {
      // The app's own files hold no private data, and the sign-in page needs them.
      scope.addHook('onRoute', (route) => { route.config = { ...route.config, public: true }; });
      await scope.register(serveStatic, {
        root: o.webDir!, wildcard: false, index: false, globIgnore: ['index.html'], cacheControl: false,
        setHeaders: (res, path) => { res.header('cache-control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'); },
      });
    });
  }
  app.setNotFoundHandler((req, reply) => {
    // Page addresses such as /account are handled in the browser.
    if (page && req.method === 'GET' && !req.url.startsWith('/api/')) return reply.type('text/html; charset=utf-8').header('cache-control', 'no-cache').send(page.replace('<!--share-image-->', shareImage(req)));
    return reply.code(404).send({ error: 'Not found.' });
  });
  return app;
}
