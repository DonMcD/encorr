import { z } from 'zod';
import type { Db } from '../db.ts';
import type { Secrets } from '../secrets.ts';
import { createLidarr, LidarrError, type AddOptions, type Lidarr, type LidarrOptions } from './client.ts';

export const Defaults = z.object({
  qualityProfileId: z.number().int(), metadataProfileId: z.number().int(), rootFolder: z.string().min(1).max(1000),
  tagIds: z.array(z.number().int()).max(50), monitorNewItems: z.enum(['all', 'new', 'none']),
  /** Start looking for the music as soon as it is added. */
  searchOnAdd: z.boolean(),
  /** Tag new artists with the name of whoever asked. */
  tagRequester: z.boolean(),
});
export type Defaults = z.infer<typeof Defaults>;
/** What a request may change. Anything left out uses the default. */
export const Overrides = Defaults.pick({ qualityProfileId: true, metadataProfileId: true, rootFolder: true, tagIds: true }).partial().strict();
export type Overrides = z.infer<typeof Overrides>;

const Saved = z.object({ url: z.string(), key: z.string(), defaults: Defaults });
export const LidarrUrl = z.string().trim().max(500).refine((s) => {
  if (!URL.canParse(s)) return false;
  const u = new URL(s);
  return /^https?:$/.test(u.protocol) && !u.username && !u.password && !u.search && !u.hash;
}, 'Enter an address such as http://192.168.1.10:8686.').transform((s) => s.replace(/\/+$/, ''));

/** Says which chosen settings no longer exist in Lidarr. */
export function problemsWith(d: Pick<AddOptions, 'qualityProfileId' | 'metadataProfileId' | 'rootFolder'>, options: LidarrOptions): string[] {
  const out: string[] = [];
  if (!options.qualityProfiles.some((p) => p.id === d.qualityProfileId)) out.push('The chosen quality profile no longer exists in Lidarr.');
  if (!options.metadataProfiles.some((p) => p.id === d.metadataProfileId)) out.push('The chosen metadata profile no longer exists in Lidarr.');
  if (!options.rootFolders.some((f) => f.path === d.rootFolder)) out.push('The chosen folder no longer exists in Lidarr.');
  return out;
}

export function createLidarrSettings(db: Db, secrets: Secrets, call: typeof fetch = fetch) {
  let cache: { options: LidarrOptions; at: number } | null = null;
  const read = () => {
    const row = db.prepare("SELECT value FROM setting WHERE key='lidarr'").get();
    return row ? Saved.parse(JSON.parse(row.value as string)) : null;
  };
  const service = {
    get(): { url: string; defaults: Defaults } | null {
      const s = read();
      return s && { url: s.url, defaults: s.defaults };
    },
    client(): Lidarr | null {
      const s = read();
      return s && createLidarr({ url: s.url, key: secrets.decrypt(s.key, 'lidarr'), fetch: call });
    },
    /** Uses the saved key only for the saved address, so the key cannot be sent anywhere new. */
    clientFor(url: string, key?: string): Lidarr {
      if (key) return createLidarr({ url, key, fetch: call });
      const s = read();
      if (!s || s.url !== url) throw new LidarrError('Enter the API key for this address.', false);
      return createLidarr({ url, key: secrets.decrypt(s.key, 'lidarr'), fetch: call });
    },
    save(url: string, key: string | undefined, defaults: Defaults) {
      const old = read();
      if (!key && old?.url !== url) throw new LidarrError('Enter the API key for this address.', false);
      const value = JSON.stringify({ url, key: key ? secrets.encrypt(key, 'lidarr') : old!.key, defaults });
      db.prepare("INSERT INTO setting VALUES('lidarr',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(value);
      cache = null;
    },
    /** Lidarr's current profiles, folders and tags, remembered for up to `maxAgeMs`. */
    async options(maxAgeMs = 5 * 60_000): Promise<LidarrOptions> {
      if (cache && Date.now() - cache.at < maxAgeMs) return cache.options;
      const client = service.client();
      if (!client) throw new LidarrError('Lidarr is not connected yet.', false);
      cache = { options: await client.options(), at: Date.now() };
      return cache.options;
    },
  };
  return service;
}
export type LidarrSettings = ReturnType<typeof createLidarrSettings>;
