import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { createSetupCode } from './auth/routes.ts';
import { createStore } from './auth/store.ts';
import { loadConfig } from './config.ts';
import { openDb } from './db.ts';
import { createDeezer } from './metadata/deezer.ts';
import { matchAlbum } from './metadata/match.ts';
import { createMusicBrainz } from './metadata/musicbrainz.ts';
import { search } from './search/search.ts';
import { loadKey } from './secrets.ts';

const config = loadConfig();
const db = openDb(config.dbPath);
loadKey(config.dir);
const store = createStore(db);
const setupCode = createSetupCode();
const deezer = createDeezer();
const musicBrainz = createMusicBrainz();

const app = await createApp({
  store, setupCode, publicUrl: config.publicUrl, trustProxy: config.trustProxy,
  webDir: fileURLToPath(new URL('../../web/dist', import.meta.url)),
  services: {
    search: (q, limit) => search(deezer, q, limit),
    match: (id) => matchAlbum(deezer, musicBrainz, id),
  },
});
console.log(`Encorr is running at ${await app.listen({ host: config.host, port: config.port })}`);
if (config.publicUrl?.protocol !== 'https:') console.log('PUBLIC_URL is not an https address. Use HTTPS before opening Encorr to the internet.');
if (!store.hasUsers()) console.log(`\n  Setup code: ${setupCode}\n  Open Encorr and enter this code to create the admin account. It changes at every restart.\n`);

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, async () => {
    await app.close();
    db.close();
    process.exit(0);
  });
}
