// Runs only against a throwaway Lidarr: LIDARR_TEST_URL and LIDARR_TEST_KEY. It adds and removes music there.
import { expect, test } from 'vitest';
import { createLidarr } from './client.ts';

const { LIDARR_TEST_URL: url, LIDARR_TEST_KEY: key } = process.env;
const DISCOVERY = '48117b90-a16e-34ca-a514-19c702df1158';
const DAFT_PUNK = '056e4f3e-d505-4dad-8ec1-d04f521cbb56';

test.skipIf(!url || !key)('one album is added alone, and every setting arrives', async () => {
  const lidarr = createLidarr({ url: url!, key: key! });
  const o = await lidarr.options();
  expect(o.qualityProfiles.map((p) => p.name)).toEqual(expect.arrayContaining(['Any', 'Lossless', 'Standard']));
  expect(o.metadataProfiles.find((p) => p.name === 'Standard')?.types).toEqual(['Album']);
  const lossless = o.qualityProfiles.find((p) => p.name === 'Lossless')!.id;
  const tag = await lidarr.tagId('encorr-test');
  expect(await lidarr.tagId('encorr-test')).toBe(tag);
  await lidarr.addAlbum(DISCOVERY, DAFT_PUNK, { qualityProfileId: lossless, metadataProfileId: 1, rootFolder: o.rootFolders[0]!.path, tagIds: [tag], monitorNewItems: 'none' });
  const artist = (await lidarr.artists()).find((a) => a.foreignArtistId === DAFT_PUNK)!;
  try {
    expect(artist).toMatchObject({ qualityProfileId: lossless, tags: [tag], monitorNewItems: 'none' });
    await expect.poll(async () => (await lidarr.albumsOf(artist.id)).length, { timeout: 30_000, interval: 1000 }).toBeGreaterThan(3);
    await expect.poll(async () => (await lidarr.albumByMbid(DISCOVERY))?.statistics?.totalTrackCount, { timeout: 30_000, interval: 1000 }).toBeGreaterThan(5);
    expect((await lidarr.albumsOf(artist.id)).filter((a) => a.monitored).map((a) => a.title)).toEqual(['Discovery']);
    expect((await lidarr.artists()).find((a) => a.id === artist.id)!.monitored).toBe(true);
    await lidarr.searchAlbum((await lidarr.albumByMbid(DISCOVERY))!.id);
    await lidarr.queue();
    expect((await lidarr.lookup('Lemonade Beyoncé')).some((a) => a.title === 'Lemonade')).toBe(true);
  } finally {
    await fetch(`${url}/api/v1/artist/${artist.id}?deleteFiles=false`, { method: 'DELETE', headers: { 'x-api-key': key! } });
  }
}, 70_000);
