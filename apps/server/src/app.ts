import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import serveStatic from '@fastify/static';
import Fastify, { type FastifyContextConfig, type FastifyInstance } from 'fastify';
import { z } from 'zod';
import { registerArtwork } from './artwork.ts';
import { registerAuth, type AuthOptions } from './auth/routes.ts';
import { createThrottle } from './auth/throttle.ts';
import { BusyError } from './metadata/limit.ts';
import type { MatchResult } from './metadata/match.ts';
import type { SearchResult } from './search/search.ts';

const Query = z.object({ q: z.string().max(5000).default(''), limit: z.coerce.number().int().min(1).max(25).default(10) });
const Id = z.object({ id: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER) });

export interface Services {
  search(q: string, limit: number): Promise<SearchResult>;
  match(deezerAlbumId: number): Promise<MatchResult>;
}
export interface AppRoute { method: string; url: string; config: FastifyContextConfig | undefined }
declare module 'fastify' {
  /** Every registered route, so a test can prove that none is open by accident. */
  interface FastifyInstance { routeList: AppRoute[] }
}
export interface AppOptions extends AuthOptions {
  services: Services;
  trustProxy?: string[];
  /** Folder with the built web app. */
  webDir?: string;
  fetch?: typeof fetch;
  /** Lets tests add routes before the server is ready. */
  extend?: (app: FastifyInstance) => void;
}

export async function createApp(o: AppOptions) {
  const app = Fastify({ trustProxy: o.trustProxy?.length ? o.trustProxy : false, bodyLimit: 64 * 1024, logger: false });
  const routeList: AppRoute[] = [];
  app.decorate('routeList', routeList);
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
    // Only promise HTTPS when the site is really served that way.
    strictTransportSecurity: o.publicUrl?.protocol === 'https:' ? { maxAge: 31_536_000, includeSubDomains: false } : false,
  });
  app.setErrorHandler((error: Error & { statusCode?: number }, _req, reply) => {
    if (error instanceof BusyError) return reply.code(503).header('retry-after', '3').send({ error: 'Music search is busy. Try again in a few seconds.' });
    if (error.statusCode && error.statusCode < 500) return reply.code(error.statusCode).send({ error: 'That request is not valid.' });
    console.error(error);
    return reply.code(500).send({ error: 'Something went wrong.' });
  });

  registerAuth(app, o);
  registerArtwork(app, o.fetch);

  const searches = createThrottle(60, 60_000);
  app.get('/api/health', { config: { public: true } }, async () => ({ ok: true }));
  app.get('/api/search', async (req, reply) => {
    const query = Query.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: 'That search is not valid.' });
    // Deezer's limit is shared by the whole server, so one person cannot use it all.
    const wait = searches.hit(String(req.session!.user.id));
    if (wait) return reply.code(429).header('retry-after', wait).send({ error: `You are searching very quickly. Try again in ${wait} seconds.` });
    return o.services.search(query.data.q, query.data.limit);
  });
  app.get('/api/albums/:id/match', async (req, reply) => {
    const params = Id.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: 'That album is not valid.' });
    return o.services.match(params.data.id);
  });
  o.extend?.(app);

  const page = o.webDir && existsSync(join(o.webDir, 'index.html')) ? readFileSync(join(o.webDir, 'index.html')) : null;
  if (page) {
    await app.register(async (scope) => {
      // The app's own files hold no private data, and the sign-in page needs them.
      scope.addHook('onRoute', (route) => { route.config = { ...route.config, public: true }; });
      await scope.register(serveStatic, {
        root: o.webDir!, wildcard: false, cacheControl: false,
        setHeaders: (res, path) => { res.header('cache-control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'); },
      });
    });
  }
  app.setNotFoundHandler((req, reply) => {
    // Page addresses such as /account are handled in the browser.
    if (page && req.method === 'GET' && !req.url.startsWith('/api/')) return reply.type('text/html; charset=utf-8').header('cache-control', 'no-cache').send(page);
    return reply.code(404).send({ error: 'Not found.' });
  });
  return app;
}
