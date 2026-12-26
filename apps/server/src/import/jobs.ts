import type { Song } from '../../../../packages/shared/src/playlist.ts';
import { BusyError } from '../metadata/limit.ts';
import { matchSongs, type Matched, type MatchOptions } from './match.ts';

const HOUR = 3_600_000;
export interface Job extends Matched { state: 'working' | 'ready' | 'failed'; done: number; total: number; /** Videos that are private or deleted. */ hidden: number; /** The playlist was longer than Encorr reads. */ cut: boolean; error: string }

/** One import for each person, in memory only. */
export function createImports(o: Pick<MatchOptions, 'deezer' | 'take' | 'retryMs'> & { now?: () => number }) {
  const { now = Date.now } = o;
  const jobs = new Map<number, { job: Job; until: number; stop: AbortController }>();
  const drop = (userId: number) => { jobs.get(userId)?.stop.abort(); jobs.delete(userId); };
  return {
    start(userId: number, songs: Song[], about: { hidden: number; cut: boolean }) {
      drop(userId);
      for (const [id, j] of jobs) if (j.until < now()) drop(id);
      const job: Job = { state: 'working', done: 0, total: songs.length, albums: [], missing: [], error: '', ...about };
      const stop = new AbortController();
      jobs.set(userId, { job, until: now() + HOUR, stop });
      matchSongs(songs, { ...o, signal: stop.signal, onDone: (n) => { job.done += n; } }).then(
        (r) => { Object.assign(job, r, { state: 'ready' }); },
        (e) => {
          if (stop.signal.aborted) return;
          if (!(e instanceof BusyError)) console.error(e);
          Object.assign(job, { state: 'failed', error: e instanceof BusyError ? 'Music search is too busy to finish this. Try again in a few minutes.' : 'Something went wrong while finding these songs. Try again.' });
        });
    },
    get(userId: number): Job | null {
      const j = jobs.get(userId);
      if (j && j.until < now()) { drop(userId); return null; }
      return j?.job ?? null;
    },
    drop,
  };
}
export type Imports = ReturnType<typeof createImports>;
