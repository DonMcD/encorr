import type { SearchItem, SearchResult } from '../../server/src/search/search.ts';
import type { SessionInfo, User } from '../../server/src/auth/store.ts';

export type { SearchItem, SearchResult, User };
export type Device = SessionInfo & { current: boolean };
export interface Status { setupNeeded: boolean; user: User | null }

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

export async function api<T>(path: string, o: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: o.method ?? 'GET', signal: o.signal ?? null,
      ...(o.body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(o.body) }),
    });
  } catch (e) {
    if (o.signal?.aborted) throw e;
    throw new ApiError('Encorr is not responding. Check your connection and try again.', 0);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(body?.error ?? 'Something went wrong. Try again.', res.status);
  return body as T;
}
