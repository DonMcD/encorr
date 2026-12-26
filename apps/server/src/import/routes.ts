import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { MOST_SONGS } from '../../../../packages/shared/src/playlist.ts';
import type {} from '../auth/routes.ts';
import type { Store } from '../auth/store.ts';
import { createThrottle } from '../auth/throttle.ts';
import type { Notifier } from '../notifications/notify.ts';
import type { Ask } from '../requests/ask.ts';
import { requestState, type ItemStatus, type Library } from '../requests/library.ts';
import type { Requests } from '../requests/store.ts';
import type { Imports, Job } from './jobs.ts';
import type { FoundAlbum } from './match.ts';
import { ImportError, type YouTube } from './youtube.ts';

const Name = z.string().trim().min(1).max(300);
const File = z.object({ songs: z.array(z.object({ title: Name, artist: Name, album: Name.optional(), albumArtist: Name.optional() })).min(1).max(MOST_SONGS), cut: z.boolean().default(false) });
const Link = z.object({ link: z.string().max(1000) });
const Chosen = z.object({ albums: z.array(z.number().int().positive()).min(1).max(MOST_SONGS) });
const Key = z.object({ key: z.string().trim().regex(/^[\w-]{20,100}$/) });

export interface ImportData { youtube: boolean; job: (Omit<Job, 'albums'> & { albums: (FoundAlbum & { status: ItemStatus })[] }) | null }
/** `problem` says why the rest was not requested. */
export interface ImportResult { requested: number; problem: string | null }

export function registerImport(app: FastifyInstance, { imports, youtube, requests, library, ask, store, notifier, onChange }: { imports: Imports; youtube: YouTube; requests: Requests; library: Library; ask: Ask; store: Store; notifier: Notifier; onChange: () => void }) {
  const member = { config: { needs: ['request.albums' as const] } };
  const admin = { config: { needs: ['settings.manage' as const] } };
  // A long playlist takes hundreds of calls to Deezer.
  const starts = createThrottle(10, 3_600_000);
  const tooMany = (id: number) => { const wait = starts.hit(String(id)); return wait ? { wait, error: `That was a lot of playlists. Try again in ${Math.ceil(wait / 60)} minutes.` } : null; };

  app.get('/api/import', member, async (req) => {
    const job = imports.get(req.session!.user.id);
    const open = requests.openStatuses('album');
    return { youtube: youtube.on(), job: job && { ...job, albums: job.albums.map((a) => ({ ...a, status: requestState(open.get(a.id)) ?? library.find(a.title, a.artist) })) } } satisfies ImportData;
  });
  app.post('/api/import/file', { ...member, bodyLimit: 1024 * 1024 }, async (req, reply) => {
    const body = File.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'That file has no songs Encorr can read.' });
    const { id } = req.session!.user;
    const no = tooMany(id);
    if (no) return reply.code(429).header('retry-after', no.wait).send({ error: no.error });
    imports.start(id, body.data.songs, { hidden: 0, cut: body.data.cut });
    return { ok: true };
  });
  app.post('/api/import/youtube', member, async (req, reply) => {
    const body = Link.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'That link is not valid.' });
    const { id } = req.session!.user;
    const no = tooMany(id);
    if (no) return reply.code(429).header('retry-after', no.wait).send({ error: no.error });
    try {
      const { songs, ...about } = await youtube.songs(body.data.link);
      if (!songs.length) return reply.code(422).send({ error: 'There is no music in that playlist.' });
      imports.start(id, songs, about);
    } catch (e) {
      if (e instanceof ImportError) return reply.code(422).send({ error: e.message });
      throw e;
    }
    return { ok: true };
  });
  app.delete('/api/import', member, async (req) => { imports.drop(req.session!.user.id); return { ok: true }; });

  /** Only albums from this person's own import. Their names came from Deezer, so none have to be looked up again. */
  app.post('/api/import/request', member, async (req, reply) => {
    const { user } = req.session!;
    const body = Chosen.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Choose at least one album.' });
    const job = imports.get(user.id);
    if (job?.state !== 'ready') return reply.code(409).send({ error: 'That import has expired. Import the playlist again.' });
    const chosen = new Set(body.data.albums);
    const waiting: number[] = [];
    let requested = 0;
    let problem: string | null = null;
    for (const a of job.albums.filter((x) => chosen.has(x.id))) {
      const r = ask(user, req.ip, { kind: 'album', deezerId: a.id, title: a.title, artist: a.artist, image: a.image, monitor: 'album', options: {} });
      if (r.ok) { requested++; if (r.waiting) waiting.push(r.request.id); }
      // Something that arrived in the meantime needs no request. A limit stops the rest.
      else if (r.code !== 409) { problem = r.error; break; }
    }
    if (waiting.length === 1) notifier.add('pending', requests.get(waiting[0]!)!);
    else if (waiting.length) notifier.addImport(waiting.length, user.name);
    void notifier.flush();
    onChange();
    return { requested, problem } satisfies ImportResult;
  });

  app.get('/api/settings/youtube', admin, async () => ({ on: youtube.on() }));
  app.put('/api/settings/youtube', admin, async (req, reply) => {
    const body = Key.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'That does not look like a Google API key.' });
    try { await youtube.save(body.data.key); } catch (e) {
      if (e instanceof ImportError) return reply.code(422).send({ error: e.message });
      throw e;
    }
    store.audit('youtube_settings', req.ip, req.session!.user.id, {});
    return { ok: true };
  });
  app.delete('/api/settings/youtube', admin, async (req) => {
    youtube.turnOff();
    store.audit('youtube_off', req.ip, req.session!.user.id, {});
    return { ok: true };
  });
}
