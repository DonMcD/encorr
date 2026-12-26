import type { Deezer } from '../metadata/deezer.ts';
import { BusyError, NotFoundError } from '../metadata/limit.ts';
import type { Follows } from './store.ts';

const HOUR = 3_600_000;

/** Looks for new albums by followed artists, each about once a day. A slow round is never joined by a second one. */
export function createReleaseCheck({ deezer, follows, take }: { deezer: Pick<Deezer, 'allAlbums'>; follows: Follows; take: () => Promise<void> }) {
  let running: Promise<void> | null = null;
  async function round() {
    for (const id of follows.due(20)) {
      try {
        await take();
        follows.record(id, await deezer.allAlbums(id));
        follows.checkAgain(id, 24 * HOUR);
      } catch (e) {
        if (!(e instanceof BusyError || e instanceof NotFoundError)) console.error(`New albums could not be checked. ${e}`);
        follows.checkAgain(id, e instanceof NotFoundError ? 24 * HOUR : HOUR);
      }
    }
  }
  return () => (running ??= round().finally(() => { running = null; }));
}
