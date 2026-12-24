import { z } from 'zod';
import { readUpTo } from '../metadata/limit.ts';
import type { AlbumMatch } from '../metadata/musicbrainz.ts';

/** `retry` is true when the same call may work later, such as when Lidarr is restarting. */
export class LidarrError extends Error {
  readonly retry: boolean;
  constructor(message: string, retry: boolean) { super(message); this.retry = retry; }
}

const Named = z.object({ id: z.number(), name: z.string() });
const Allowed = z.array(z.object({ allowed: z.boolean(), albumType: z.object({ name: z.string() }) })).default([]);
const MetadataProfile = Named.extend({ primaryAlbumTypes: Allowed, secondaryAlbumTypes: Allowed });
const RootFolder = z.object({
  id: z.number(), name: z.string().nullish(), path: z.string(), accessible: z.boolean().default(true), freeSpace: z.number().nullish(),
  defaultQualityProfileId: z.number().nullish(), defaultMetadataProfileId: z.number().nullish(), defaultTags: z.array(z.number()).nullish(),
});
const Tag = z.object({ id: z.number(), label: z.string() });
const Stats = z.object({ trackFileCount: z.number().default(0), totalTrackCount: z.number().default(0), percentOfTracks: z.number().default(0) });
const Artist = z.looseObject({ id: z.number(), artistName: z.string(), foreignArtistId: z.string(), monitored: z.boolean(), statistics: Stats.nullish() });
const Album = z.object({
  id: z.number(), title: z.string(), foreignAlbumId: z.string(), artistId: z.number(), monitored: z.boolean(), albumType: z.string().nullish(),
  statistics: Stats.nullish(), artist: z.object({ artistName: z.string(), foreignArtistId: z.string() }).nullish(),
});
const LookupAlbum = z.object({
  title: z.string(), foreignAlbumId: z.string(), albumType: z.string().nullish(), secondaryTypes: z.array(z.string()).nullish(),
  artist: z.object({ artistName: z.string(), foreignArtistId: z.string() }),
});
const Queue = z.object({ records: z.array(z.object({ albumId: z.number().nullish(), artistId: z.number().nullish() })).default([]) });
export type LidarrArtist = z.infer<typeof Artist>;
export type LidarrAlbum = z.infer<typeof Album>;

export interface LidarrOptions {
  qualityProfiles: { id: number; name: string }[];
  metadataProfiles: { id: number; name: string; types: string[] }[];
  rootFolders: { id: number; name: string; path: string; accessible: boolean; freeSpace: number | null; qualityProfileId: number | null; metadataProfileId: number | null; tagIds: number[] }[];
  tags: { id: number; label: string }[];
}
export interface AddOptions {
  qualityProfileId: number; metadataProfileId: number; rootFolder: string; tagIds: number[]; monitorNewItems: 'all' | 'new' | 'none';
}

/** The album list of a very large library is tens of megabytes. */
const MAX_BYTES = 250_000_000;

export function createLidarr(o: { url: string; key: string; fetch?: typeof fetch }) {
  const call = o.fetch ?? fetch;

  async function send(method: string, path: string, body?: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await call(`${o.url}/api/v1/${path}`, {
        method, redirect: 'manual', signal: AbortSignal.timeout(30_000),
        headers: { 'x-api-key': o.key, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new LidarrError('Encorr could not reach Lidarr. Check the address and that Lidarr is running.', true);
    }
    if (res.status === 401 || res.status === 403) throw new LidarrError('Lidarr refused the API key.', true);
    if (res.status >= 300 && res.status < 400) throw new LidarrError('That address leads somewhere else. If Lidarr uses a URL base, include it, such as http://lidarr:8686/lidarr.', true);
    let raw: Buffer | null;
    try { raw = await readUpTo(res, MAX_BYTES); } catch { throw new LidarrError('Lidarr stopped answering part of the way through.', true); }
    if (!raw) throw new LidarrError('That address sent far more than Encorr expected.', true);
    const text = raw.toString();
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { throw new LidarrError('Something answered at that address, but it is not Lidarr.', true); }
    if (res.status === 400) {
      const problems = z.array(z.object({ errorMessage: z.string() })).safeParse(data);
      throw new LidarrError(problems.success ? problems.data.map((p) => p.errorMessage).join(' ') : 'Lidarr did not accept this.', false);
    }
    if (!res.ok) throw new LidarrError(res.status === 404 ? 'Lidarr was not found at that address.' : `Lidarr had a problem (${res.status}).`, true);
    return data;
  }
  async function get<T>(path: string, type: z.ZodType<T>): Promise<T> {
    const parsed = type.safeParse(await send('GET', path));
    if (!parsed.success) throw new LidarrError('Lidarr sent an answer Encorr does not understand.', true);
    return parsed.data;
  }

  return {
    async options(): Promise<LidarrOptions> {
      const status = await get('system/status', z.object({ appName: z.string().default('Lidarr') }));
      if (status.appName !== 'Lidarr') throw new LidarrError(`That is ${status.appName}, not Lidarr.`, false);
      const [quality, metadata, folders, tags] = await Promise.all([
        get('qualityprofile', z.array(Named)), get('metadataprofile', z.array(MetadataProfile)), get('rootfolder', z.array(RootFolder)), get('tag', z.array(Tag)),
      ]);
      return {
        qualityProfiles: quality,
        // "None" is Lidarr's built-in profile that allows nothing.
        metadataProfiles: metadata.map((m) => ({
          id: m.id, name: m.name,
          types: [...m.primaryAlbumTypes, ...m.secondaryAlbumTypes].filter((t) => t.allowed && t.albumType.name !== 'Studio').map((t) => t.albumType.name),
        })),
        rootFolders: folders.map((f) => ({
          id: f.id, name: f.name || f.path, path: f.path, accessible: f.accessible, freeSpace: f.freeSpace ?? null,
          qualityProfileId: f.defaultQualityProfileId ?? null, metadataProfileId: f.defaultMetadataProfileId ?? null, tagIds: f.defaultTags ?? [],
        })),
        tags,
      };
    },
    albums: () => get('album', z.array(Album)),
    albumByMbid: async (mbid: string): Promise<LidarrAlbum | null> => (await get(`album?foreignAlbumId=${encodeURIComponent(mbid)}`, z.array(Album)))[0] ?? null,
    albumsOf: (artistId: number) => get(`album?artistId=${artistId}`, z.array(Album)),
    artists: () => get('artist', z.array(Artist)),
    async lookup(term: string): Promise<AlbumMatch[]> {
      return (await get(`album/lookup?${new URLSearchParams({ term })}`, z.array(LookupAlbum))).map((a) => ({
        mbid: a.foreignAlbumId, title: a.title, artist: a.artist.artistName, artistMbid: a.artist.foreignArtistId, type: a.albumType ?? '', secondary: a.secondaryTypes ?? [],
      }));
    },
    async queue() {
      const { records } = await get('queue?page=1&pageSize=1000', Queue);
      return { albums: new Set(records.map((r) => r.albumId)), artists: new Set(records.map((r) => r.artistId)) };
    },
    /** Adds one album. Naming it in `albumsToMonitor` keeps the artist's other albums off. */
    async addAlbum(mbid: string, artistMbid: string, a: AddOptions) {
      await send('POST', 'album', {
        foreignAlbumId: mbid, monitored: true, anyReleaseOk: true,
        artist: {
          foreignArtistId: artistMbid, qualityProfileId: a.qualityProfileId, metadataProfileId: a.metadataProfileId, rootFolderPath: a.rootFolder,
          monitored: true, monitorNewItems: a.monitorNewItems, tags: a.tagIds, addOptions: { albumsToMonitor: [mbid], searchForMissingAlbums: false },
        },
        // Encorr starts the search itself, once Lidarr has loaded the album's details.
        addOptions: { searchForNewAlbum: false },
      });
    },
    async addArtist(mbid: string, name: string, monitor: 'all' | 'future', search: boolean, a: AddOptions) {
      await send('POST', 'artist', {
        foreignArtistId: mbid, artistName: name, qualityProfileId: a.qualityProfileId, metadataProfileId: a.metadataProfileId, rootFolderPath: a.rootFolder,
        monitored: true, monitorNewItems: a.monitorNewItems, tags: a.tagIds, addOptions: { monitor, searchForMissingAlbums: search },
      });
    },
    async monitorAlbums(albumIds: number[], monitored: boolean) {
      if (albumIds.length) await send('PUT', 'album/monitor', { albumIds, monitored });
    },
    async updateArtist(artist: LidarrArtist, change: { monitored?: boolean; monitorNewItems?: string }) {
      await send('PUT', `artist/${artist.id}`, { ...artist, ...change });
    },
    async searchAlbum(id: number) { await send('POST', 'command', { name: 'AlbumSearch', albumIds: [id] }); },
    async searchArtist(id: number) { await send('POST', 'command', { name: 'ArtistSearch', artistId: id }); },
    async tagId(label: string): Promise<number> {
      const found = (await get('tag', z.array(Tag))).find((t) => t.label === label);
      return found?.id ?? Tag.parse(await send('POST', 'tag', { label })).id;
    },
  };
}
export type Lidarr = ReturnType<typeof createLidarr>;
