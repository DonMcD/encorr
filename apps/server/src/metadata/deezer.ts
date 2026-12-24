import { z } from 'zod';
import { BusyError, createCache, createLimiter } from './limit.ts';

const Artist = z.object({ id: z.number(), name: z.string(), picture_medium: z.string().optional(), nb_fan: z.number().default(0) });
const ArtistRef = z.object({ id: z.number(), name: z.string() });
const Album = z.object({ id: z.number(), title: z.string(), cover_medium: z.string().nullish(), record_type: z.string().default('album'), artist: ArtistRef });
const Track = z.object({
  id: z.number(), title: z.string(), rank: z.number().default(0), artist: ArtistRef,
  album: z.object({ id: z.number(), title: z.string(), cover_medium: z.string().nullish() }),
});
const AlbumDetail = Album.extend({ upc: z.string().default(''), release_date: z.string().default('') });
export type DeezerArtist = z.infer<typeof Artist>;
export type DeezerAlbum = z.infer<typeof Album>;
export type DeezerTrack = z.infer<typeof Track>;
export type DeezerAlbumDetail = z.infer<typeof AlbumDetail>;

export interface ClientOptions { baseUrl?: string; fetch?: typeof fetch }

export function createDeezer(o: ClientOptions = {}) {
  const base = o.baseUrl ?? 'https://api.deezer.com';
  const call = o.fetch ?? fetch;
  // Deezer's limit is 50 calls in 5 seconds per address, shared by everyone using this server.
  const take = createLimiter(45, 5000, 3000);
  // Kept in memory for minutes only: Deezer does not allow stored copies of its catalogue.
  const cached = createCache<unknown>(10 * 60_000, 2000);

  function get(path: string): Promise<unknown> {
    return cached(path, async () => {
      await take();
      let res: Response;
      try {
        res = await call(base + path, { signal: AbortSignal.timeout(6000) });
      } catch (e) {
        throw new BusyError(`Deezer did not answer: ${e}`);
      }
      if (res.status === 429 || res.status >= 500) throw new BusyError(`Deezer answered ${res.status}`);
      if (!res.ok) throw new Error(`Deezer answered ${res.status}`);
      const body = (await res.json()) as { error?: { code?: number; message?: string } };
      // Deezer reports errors inside a normal reply. Codes 4 and 700 mean over the limit and too busy.
      if (body.error?.code === 4 || body.error?.code === 700) throw new BusyError(`Deezer: ${body.error.message}`);
      if (body.error) throw new Error(`Deezer: ${body.error.message}`);
      return body;
    });
  }
  async function find<T>(kind: string, q: string, limit: number, item: z.ZodType<T>): Promise<T[]> {
    const body = z.object({ data: z.array(z.unknown()).default([]) }).parse(await get(`/search/${kind}?${new URLSearchParams({ q, limit: String(limit) })}`));
    // One odd entry should not lose the rest.
    return body.data.flatMap((d) => { const r = item.safeParse(d); return r.success ? [r.data] : []; });
  }
  return {
    artists: (q: string, limit = 25) => find('artist', q, limit, Artist),
    albums: (q: string, limit = 25) => find('album', q, limit, Album),
    tracks: (q: string, limit = 25) => find('track', q, limit, Track),
    album: async (id: number): Promise<DeezerAlbumDetail> => AlbumDetail.parse(await get(`/album/${id}`)),
  };
}
export type Deezer = ReturnType<typeof createDeezer>;
