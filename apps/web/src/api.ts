import type { SearchItem as Found } from '../../server/src/search/search.ts';
import type { LidarrOptions } from '../../server/src/lidarr/client.ts';
import type { Defaults } from '../../server/src/lidarr/settings.ts';
import type { ItemStatus } from '../../server/src/requests/library.ts';
import type { AlbumPageData, ArtistPageData, RequestView } from '../../server/src/requests/routes.ts';
import type { RequestStatus } from '../../server/src/requests/store.ts';
import type { Channel, Event } from '../../server/src/notifications/notify.ts';
import type { Invite, Person, Rules } from '../../server/src/people/store.ts';
import type { SessionInfo, User } from '../../server/src/auth/store.ts';

export type { AlbumPageData, ArtistPageData, Channel, Defaults, Event, Invite, Person, Rules, ItemStatus, LidarrOptions, RequestStatus, RequestView, User };
export type SearchItem = Found & { status: ItemStatus };
export interface SearchResult { top: SearchItem | null; artists: SearchItem[]; albums: SearchItem[]; songs: SearchItem[]; partial: boolean }
export interface RequestList { requests: RequestView[]; next: number | null }
export interface LidarrState { saved: { url: string; defaults: Defaults } | null; options: LidarrOptions | null; problems: string[] }
export interface RequestOptions extends Pick<LidarrOptions, 'qualityProfiles' | 'metadataProfiles'> {
  rootFolders: { name: string; path: string }[]; defaults: Pick<Defaults, 'qualityProfileId' | 'metadataProfileId' | 'rootFolder'>;
}
export type LidarrChoice = Partial<RequestOptions['defaults']>;
export interface PeopleState { people: Person[]; invites: Invite[]; newMember: Rules; publicUrl: string | null }
export interface MyRequests { autoApprove: Rules['autoApprove']; limit: { count: number; days: number; left: number } | null; waiting: number }
export type NotificationState = Record<Channel, { on: boolean; events: Event[] }>;
export interface Activity { id: number; at: number; action: string; detail: Record<string, unknown>; ip: string; name: string | null }
export const ROLES = { admin: 'Admin', manager: 'Manager', user: 'Member' };
export const canManage = (u: User) => u.role === 'admin' || u.role === 'manager';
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
