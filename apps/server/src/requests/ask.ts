import { can, type User } from '../auth/permissions.ts';
import type { Store } from '../auth/store.ts';
import type { People } from '../people/store.ts';
import type { Library } from './library.ts';
import { LimitError, type Kind, type MusicRequest, type NewRequest, type Requests } from './store.ts';

/** `waiting` means someone has to approve it and nobody has been told yet. */
export type Asked =
  | { ok: true; request: MusicRequest; joined: boolean; waiting: boolean }
  | { ok: false; code: 403 | 409 | 429; error: string };

/** The one way to make a request, so permissions, approval and limits are the same wherever it comes from. */
export function createAsk({ requests, library, people, store }: { requests: Requests; library: Library; people: People; store: Store }) {
  const refuses = (user: User, kind: Kind): string | null =>
    can(user, kind === 'album' ? 'request.albums' : 'request.artists') ? null : `Your account cannot request ${kind === 'album' ? 'albums' : 'whole artists'}.`;
  function ask(user: User, ip: string, item: Omit<NewRequest, 'approved'>): Asked {
    const refused = refuses(user, item.kind);
    if (refused) return { ok: false, code: 403, error: refused };
    if (item.kind === 'album' && !requests.open('album', item.deezerId) && library.find(item.title, item.artist) === 'available') return { ok: false, code: 409, error: 'This album is already available.' };
    const limit = people.limit(user.id);
    const approved = can(user, item.kind === 'album' ? 'auto.albums' : 'auto.artists');
    try {
      const { request, joined } = requests.create(user.id, { ...item, approved }, limit);
      store.audit('request', ip, user.id, { title: request.title, joined });
      return { ok: true, request, joined, waiting: !joined && !approved };
    } catch (e) {
      if (e instanceof LimitError && limit) return { ok: false, code: 429, error: `You have reached your limit of ${limit.count} request${limit.count === 1 ? '' : 's'} every ${limit.days} day${limit.days === 1 ? '' : 's'}.` };
      throw e;
    }
  }
  return Object.assign(ask, { refuses });
}
export type Ask = ReturnType<typeof createAsk>;
