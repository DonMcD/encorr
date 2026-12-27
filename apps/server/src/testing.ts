import { createApp, type AppOptions } from './app.ts';
import { hashPassword } from './auth/passwords.ts';
import { ADMINS, MANAGERS, MEMBERS } from './auth/permissions.ts';
import { createStore } from './auth/store.ts';
import { openDb } from './db.ts';
import type { FreshRelease } from './discover/discover.ts';
import { createSuggestions } from './discover/suggestions.ts';
import { createGenres } from './discover/genres.ts';
import { createFollows } from './follows/store.ts';
import { createImports } from './import/jobs.ts';
import { createYouTube } from './import/youtube.ts';
import { createIdentities } from './sign-in/identities.ts';
import { createOidc } from './sign-in/oidc.ts';
import { createPlex } from './sign-in/plex.ts';
import { createLidarrSettings } from './lidarr/settings.ts';
import type { Deezer } from './metadata/deezer.ts';
import { createNotifier } from './notifications/notify.ts';
import { createPeople } from './people/store.ts';
import { createLibrary, requestState } from './requests/library.ts';
import { createRequests } from './requests/store.ts';
import { createSecrets } from './secrets.ts';

export const PASSWORD = 'correct horse battery';
/** Deezer with two albums by one artist. */
export const fakeDeezer = (o: Partial<Deezer> = {}): Deezer => {
  const names: Record<number, string> = { 1: 'In Rainbows', 2: 'Kid A', 3: 'Obscure Tape' };
  const album = (id: number) => ({ id, title: names[id] ?? 'Unknown', record_type: 'album', artist: { id: 9, name: 'Radiohead' }, upc: `1234567890${id}`, release_date: '2007-10-10', fans: 10 - id, tracks: { data: [{ id: 5, title: '15 Step', duration: 237, preview: 'https://cdnt-preview.dzcdn.net/a.mp3' }] } });
  return {
    artists: async () => [], albums: async () => [album(1)], tracks: async () => [], album: async (id: number) => album(id),
    artist: async () => ({ id: 9, name: 'Radiohead', nb_fan: 5 }), artistAlbums: async () => [album(1), album(2)],
    chartAlbums: async () => [album(1), album(2)], chartArtists: async () => [{ id: 9, name: 'Radiohead', nb_fan: 5 }], related: async () => [],
    allAlbums: async (id: number) => (o.artistAlbums ?? (async () => [album(1), album(2)]))(id), preview: async () => 'https://cdnt-preview.dzcdn.net/a.mp3', ...o,
  } as Deezer;
};
export const sameSite = { 'sec-fetch-site': 'same-origin' };

export async function testApp(o: Partial<AppOptions> & { lidarrFetch?: typeof fetch; notifyFetch?: typeof fetch; plexFetch?: typeof fetch; oidcFetch?: typeof fetch; youtubeFetch?: typeof fetch; releases?: FreshRelease[] } = {}) {
  const db = openDb(':memory:');
  const store = createStore(db);
  const secrets = createSecrets(Buffer.alloc(32, 7));
  const settings = createLidarrSettings(db, secrets, o.lidarrFetch);
  const requests = createRequests(db);
  const library = createLibrary();
  const people = createPeople(db);
  const notifier = createNotifier({ db, secrets, publicUrl: null, ...(o.notifyFetch ? { fetch: o.notifyFetch } : {}) });
  const plex = createPlex(db, o.plexFetch, 1);
  const oidc = createOidc(db, secrets, o.oidcFetch);
  const identities = createIdentities(db);
  const follows = createFollows(db);
  const app = await createApp({
    store, secrets, setupCode: 'ABCD-EFGH-JKMN', publicUrl: null, undoMs: 0,
    deezer: fakeDeezer(), settings, requests, library, people, notifier,
    genres: createGenres({ musicBrainz: { genres: async () => ['shoegaze', 'hip hop', 'jazz', 'jazz fusion', 'free jazz', 'black metal'], artistsTagged: async () => [{ id: 'rh', name: 'Radiohead', votes: 5, topVotes: 5 }] }, deezer: o.deezer ?? fakeDeezer(), fetch: async () => Response.json([{ artist_mbid: 'rh', total_user_count: 9 }]) }),
    suggestions: createSuggestions({ deezer: o.deezer ?? fakeDeezer(), requests, take: async () => {}, albumStatus: (a) => requestState(requests.openStatuses('album').get(a.id)) ?? library.find(a.title, a.artist) }),
    follows, imports: createImports({ deezer: o.deezer ?? fakeDeezer(), take: async () => {}, retryMs: 1 }), youtube: createYouTube({ db, secrets, ...(o.youtubeFetch ? { fetch: o.youtubeFetch } : {}) }), db, identities, plex, oidc, fresh: async () => o.releases ?? [],
    ...o,
  });
  const addUser = async (email: string, role: 'admin' | 'manager' | 'user' = 'user') => store.createUser({ email, name: email, groupId: { admin: ADMINS, manager: MANAGERS, user: MEMBERS }[role], passwordHash: await hashPassword(PASSWORD) });
  const login = async (email: string, password = PASSWORD, remoteAddress = '10.0.0.1', headers: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password }, remoteAddress, headers: { ...sameSite, ...headers } });
  const as = async (email: string) => {
    const c = (await login(email)).cookies[0]!;
    return { ...sameSite, cookie: `${c.name}=${c.value}` };
  };
  return { app, db, follows, store, settings, requests, library, people, notifier, plex, oidc, identities, addUser, login, as };
}
