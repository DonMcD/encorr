import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { createApp } from './app.ts';
import { createStore } from './auth/store.ts';
import { loadConfig, type Config } from './config.ts';
import { openDb } from './db.ts';
import { createFreshReleases } from './discover/discover.ts';
import { createSuggestions } from './discover/suggestions.ts';
import { createGenres } from './discover/genres.ts';
import { createReleaseCheck } from './follows/check.ts';
import { createFollows } from './follows/store.ts';
import { createImports } from './import/jobs.ts';
import { createYouTube } from './import/youtube.ts';
import { createIdentities } from './sign-in/identities.ts';
import { createOidc } from './sign-in/oidc.ts';
import { createPlex } from './sign-in/plex.ts';
import { createLidarrSettings } from './lidarr/settings.ts';
import { createDeezer } from './metadata/deezer.ts';
import { createLimiter } from './metadata/limit.ts';
import { createMusicBrainz } from './metadata/musicbrainz.ts';
import { createNotifier } from './notifications/notify.ts';
import { createPeople, DAY } from './people/store.ts';
import { createLibrary, requestState } from './requests/library.ts';
import { createRequests } from './requests/store.ts';
import { createWorker } from './requests/worker.ts';
import { createSecrets, loadKey } from './secrets.ts';

let config: Config;
try { config = loadConfig(); } catch (e) {
  // A wrong setting is for the person who set it, so say it without the code around it.
  console.error(e instanceof z.ZodError ? e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n') : (e as Error).message);
  process.exit(1);
}
const db = openDb(config.dbPath);
const store = createStore(db);
const deezer = createDeezer();
const musicBrainz = createMusicBrainz();
const secrets = createSecrets(loadKey(config.dir));
const settings = createLidarrSettings(db, secrets);
const people = createPeople(db);
const notifier = createNotifier({ db, secrets });
const fresh = createFreshReleases();
// Shared by the pages that need many calls to Deezer. More than half of the allowance stays free for searches.
const background = createLimiter(20, 5000, 15_000);
const genres = createGenres({ musicBrainz, deezer, take: background });
const requests = createRequests(db);
const library = createLibrary();
const suggestions = createSuggestions({
  deezer, requests, take: () => background(60_000),
  albumStatus: (a) => requestState(requests.openStatuses('album').get(a.id)) ?? library.find(a.title, a.artist),
});
const follows = createFollows(db);
const checkReleases = createReleaseCheck({ deezer, follows, take: () => background(60_000) });
const worker = createWorker({ requests, settings, library, deezer, musicBrainz, people, notifier });

const app = await createApp({
  store, secrets,
  webDir: fileURLToPath(new URL('../../web/dist', import.meta.url)),
  deezer, settings, requests, library, people, notifier, fresh, genres, suggestions, follows,
  imports: createImports({ deezer, take: () => background(60_000) }), youtube: createYouTube({ db, secrets }),
  db, identities: createIdentities(db), plex: createPlex(db), oidc: createOidc(db, secrets),
  onChange: () => { void worker.sendDue().then(worker.checkActive); },
  onLidarrSaved: () => { void worker.scanLibrary(); },
});
worker.start();
// Ready before the first visit.
void fresh();
void genres.load();
people.tidy();
follows.tidy();
const timers = [setInterval(() => void genres.load(), 30_000), setInterval(() => void notifier.flush(), 15_000), setInterval(people.tidy, DAY), setInterval(() => void checkReleases(), 60_000), setInterval(follows.tidy, DAY)];
console.log(`Encorr is running at ${await app.listen({ host: config.host, port: config.port })}`);
if (process.env.PUBLIC_URL) console.log('Encorr no longer uses PUBLIC_URL, so you can remove it. It works at every address you open it at.');
if (!store.hasUsers()) console.log('Open Encorr to create the admin account. The first person to do this is the admin, so do it before opening Encorr to the internet.');

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, async () => {
    worker.stop();
    timers.forEach(clearInterval);
    await app.close();
    db.close();
    process.exit(0);
  });
}
