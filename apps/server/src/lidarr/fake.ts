/** A stand-in for Lidarr that copies how version 3.1.6 behaved when tested. */
export function fakeLidarr() {
  interface A { id: number; title: string; foreignAlbumId: string; artistId: number; monitored: boolean; albumType: string; statistics: { trackFileCount: number; totalTrackCount: number; percentOfTracks: number } }
  interface R { id: number; artistName: string; foreignArtistId: string; monitored: boolean; monitorNewItems: string; qualityProfileId: number; rootFolderPath: string; tags: number[]; statistics: A['statistics'] }
  const catalogue: Record<string, { name: string; albums: Record<string, string> }> = { rh: { name: 'Radiohead', albums: { rain: 'In Rainbows', kida: 'Kid A', okc: 'OK Computer' } } };
  const s = {
    down: false, key: 'good-key', artists: [] as R[], albums: [] as A[], queue: [] as { albumId: number; artistId: number }[],
    tags: [{ id: 1, label: 'family' }], quality: [{ id: 1, name: 'Any' }, { id: 2, name: 'Lossless' }], commands: [] as Record<string, unknown>[], calls: [] as string[],
    monitored: () => s.albums.filter((a) => a.monitored).map((a) => a.title),
    finish(title: string, percent = 100) { const a = s.albums.find((x) => x.title === title)!; a.statistics = { trackFileCount: 5, totalTrackCount: 10, percentOfTracks: percent }; },
    seed(monitoredArtist: boolean, monitoredAlbums: string[]) { load('rh', { monitored: monitoredArtist }, (t) => monitoredAlbums.includes(t)); },
  };
  let next = 1;
  const none = () => ({ trackFileCount: 0, totalTrackCount: 10, percentOfTracks: 0 });
  function load(mbid: string, a: Partial<R>, on: (title: string, id: string) => boolean) {
    const artist: R = { id: next++, artistName: catalogue[mbid]!.name, foreignArtistId: mbid, monitored: true, monitorNewItems: 'none', qualityProfileId: 1, rootFolderPath: '/music', tags: [], statistics: none(), ...a };
    s.artists.push(artist);
    for (const [id, title] of Object.entries(catalogue[mbid]!.albums)) s.albums.push({ id: next++, title, foreignAlbumId: id, artistId: artist.id, monitored: on(title, id), albumType: 'Album', statistics: none() });
  }
  const view = (a: A) => { const r = s.artists.find((x) => x.id === a.artistId)!; return { ...a, artist: { artistName: r.artistName, foreignArtistId: r.foreignArtistId } }; };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const bad = (m: string) => json([{ errorMessage: m }], 400);

  const call: typeof fetch = async (input, init) => {
    if (s.down) throw new TypeError('fetch failed');
    const url = new URL(String(input));
    const path = url.pathname.replace('/api/v1/', '');
    const method = init?.method ?? 'GET';
    const b = init?.body ? JSON.parse(String(init.body)) : null;
    if (new Headers(init?.headers).get('x-api-key') !== s.key) return json({}, 401);
    if (method !== 'GET') s.calls.push(`${method} ${path}`);
    switch (`${method} ${path.replace(/\/\d+$/, '/:id')}`) {
      case 'GET system/status': return json({ appName: 'Lidarr' });
      case 'GET qualityprofile': return json(s.quality);
      case 'GET metadataprofile': return json([{ id: 1, name: 'Standard', primaryAlbumTypes: [{ allowed: true, albumType: { name: 'Album' } }, { allowed: false, albumType: { name: 'EP' } }], secondaryAlbumTypes: [{ allowed: true, albumType: { name: 'Studio' } }] }]);
      case 'GET rootfolder': return json([{ id: 1, name: 'Music', path: '/music', accessible: true, freeSpace: 5e9, defaultQualityProfileId: 2, defaultMetadataProfileId: 1, defaultTags: [1] }]);
      case 'GET tag': return json(s.tags);
      case 'POST tag': { const t = { id: s.tags.length + 1, label: b.label }; s.tags.push(t); return json(t, 201); }
      case 'GET artist': return json(s.artists);
      case 'GET album': {
        const [m, a] = [url.searchParams.get('foreignAlbumId'), url.searchParams.get('artistId')];
        return json(s.albums.filter((x) => (!m || x.foreignAlbumId === m) && (!a || x.artistId === Number(a))).map(view));
      }
      case 'GET album/lookup': {
        const term = url.searchParams.get('term')!;
        return json(Object.entries(catalogue).flatMap(([id, c]) => Object.entries(c.albums).filter(([x, t]) => term === `lidarr:${x}` || term.startsWith(t)).map(([x, title]) => ({ title, foreignAlbumId: x, albumType: 'Album', secondaryTypes: [], artist: { artistName: c.name, foreignArtistId: id } }))));
      }
      case 'GET queue': return json({ records: s.queue });
      case 'POST album': {
        if (s.albums.some((a) => a.foreignAlbumId === b.foreignAlbumId)) return bad('This album has already been added.');
        const only: string[] = b.artist.addOptions.albumsToMonitor ?? [];
        load(b.artist.foreignArtistId, { ...b.artist, artistName: 'Radiohead' }, (_t, id) => only.includes(id));
        return json({}, 201);
      }
      case 'POST artist': load(b.foreignArtistId, b, () => b.addOptions.monitor === 'all'); return json({}, 201);
      case 'PUT artist/:id': Object.assign(s.artists.find((a) => a.id === b.id)!, b); return json(b, 202);
      case 'PUT album/monitor': for (const a of s.albums) if (b.albumIds.includes(a.id)) a.monitored = b.monitored; return json([], 202);
      case 'POST command': s.commands.push(b); return json({}, 201);
      default: return json({}, 404);
    }
  };
  return Object.assign(s, { fetch: call });
}
