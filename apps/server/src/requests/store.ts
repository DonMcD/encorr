import { transaction, type Db } from '../db.ts';
import type { Overrides } from '../lidarr/settings.ts';

export type RequestStatus =
  | 'pending' | 'approved' | 'needs_match' | 'sent' | 'downloading' | 'partial' | 'available' | 'declined' | 'failed';
export type Kind = 'album' | 'artist';
export type Monitor = 'album' | 'all' | 'future';
export interface MusicRequest {
  id: number; kind: Kind; status: RequestStatus; deezerId: number; mbid: string | null; artistMbid: string | null;
  title: string; artist: string; image: string; monitor: Monitor; options: Overrides; note: string; searched: boolean;
  attempts: number; nextTryAt: number; sentAt: number | null; createdAt: number; updatedAt: number; requestedBy: { id: number; name: string }[];
}
export interface NewRequest { kind: Kind; deezerId: number; title: string; artist: string; image: string; monitor: Monitor; options: Overrides; approved: boolean }

const OPEN = "status NOT IN ('declined','failed')";

export function createRequests(db: Db, now: () => number = Date.now) {
  const people = db.prepare('SELECT u.id, u.name FROM request_user r JOIN user u ON u.id=r.user_id WHERE r.request_id=? ORDER BY r.at');
  const toRequest = (r: Record<string, unknown>): MusicRequest => ({
    id: r.id as number, kind: r.kind as Kind, status: r.status as RequestStatus, deezerId: r.deezer_id as number,
    mbid: r.mbid as string | null, artistMbid: r.artist_mbid as string | null, title: r.title as string, artist: r.artist as string,
    image: r.image as string, monitor: r.monitor as Monitor, options: JSON.parse(r.options as string), note: r.note as string, searched: !!r.searched,
    attempts: r.attempts as number, nextTryAt: r.next_try_at as number, sentAt: r.sent_at as number | null,
    createdAt: r.created_at as number, updatedAt: r.updated_at as number,
    requestedBy: people.all(r.id as number).map((p) => ({ id: p.id as number, name: p.name as string })),
  });
  const one = (sql: string, ...args: (string | number)[]) => { const r = db.prepare(sql).get(...args); return r ? toRequest(r) : null; };
  const many = (sql: string, ...args: (string | number)[]) => db.prepare(sql).all(...args).map(toRequest);
  const join = db.prepare('INSERT OR IGNORE INTO request_user VALUES(?,?,?)');

  const store = {
    get: (id: number) => one('SELECT * FROM request WHERE id=?', id),
    /** The open request for this item, if there is one. */
    open: (kind: Kind, deezerId: number) => one(`SELECT * FROM request WHERE kind=? AND deezer_id=? AND ${OPEN}`, kind, deezerId),
    openStatuses: (kind: Kind): Map<number, RequestStatus> =>
      new Map(db.prepare(`SELECT deezer_id, status FROM request WHERE kind=? AND ${OPEN}`).all(kind).map((r) => [r.deezer_id as number, r.status as RequestStatus])),

    /** Saves a request. When someone has already asked for the same thing, the person joins that request. */
    create(userId: number, r: NewRequest): { request: MusicRequest; joined: boolean } {
      return transaction(db, () => {
        const t = now();
        const existing = store.open(r.kind, r.deezerId);
        if (existing) {
          join.run(existing.id, userId, t);
          // Someone who can approve asking for it as well counts as approval.
          if (r.approved && existing.status === 'pending') db.prepare("UPDATE request SET status='approved', updated_at=? WHERE id=?").run(t, existing.id);
          return { request: store.get(existing.id)!, joined: true };
        }
        const { id } = db.prepare(`INSERT INTO request(kind,status,deezer_id,title,artist,image,monitor,options,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING id`)
          .get(r.kind, r.approved ? 'approved' : 'pending', r.deezerId, r.title, r.artist, r.image, r.monitor, JSON.stringify(r.options), t, t)!;
        join.run(id as number, userId, t);
        return { request: store.get(id as number)!, joined: false };
      });
    },
    list: (o: { userId?: number; before?: number; limit: number }) =>
      many(`SELECT * FROM request WHERE id<? ${o.userId ? 'AND id IN (SELECT request_id FROM request_user WHERE user_id=?)' : ''} ORDER BY id DESC LIMIT ?`,
        o.before ?? Number.MAX_SAFE_INTEGER, ...(o.userId ? [o.userId] : []), o.limit),
    due: () => many("SELECT * FROM request WHERE status='approved' AND next_try_at<=? ORDER BY id LIMIT 20", now()),
    active: () => many("SELECT * FROM request WHERE status IN ('sent','downloading','partial') ORDER BY id"),
    finished: () => many("SELECT * FROM request WHERE status='available' AND monitor<>'future' AND mbid IS NOT NULL"),

    update(id: number, c: Partial<Pick<MusicRequest, 'status' | 'mbid' | 'artistMbid' | 'title' | 'artist' | 'note' | 'searched' | 'attempts' | 'nextTryAt' | 'sentAt'>>) {
      const columns = { status: 'status', mbid: 'mbid', artistMbid: 'artist_mbid', title: 'title', artist: 'artist', note: 'note', searched: 'searched', attempts: 'attempts', nextTryAt: 'next_try_at', sentAt: 'sent_at' } as const;
      const keys = Object.keys(c) as (keyof typeof c)[];
      const values = keys.map((k) => { const v = c[k]!; return typeof v === 'boolean' ? Number(v) : (v ?? null); });
      db.prepare(`UPDATE request SET ${keys.map((k) => `${columns[k]}=?`).join(',')}, updated_at=? WHERE id=?`).run(...values, now(), id);
    },
    /** Try waiting requests straight away, for example after the settings were fixed. */
    wake: () => { db.prepare("UPDATE request SET next_try_at=0 WHERE status='approved'").run(); },
    /** Takes one person off a request, and removes it when nobody is left. */
    withdraw(id: number, userId: number) {
      transaction(db, () => {
        db.prepare('DELETE FROM request_user WHERE request_id=? AND user_id=?').run(id, userId);
        db.prepare('DELETE FROM request WHERE id=? AND NOT EXISTS(SELECT 1 FROM request_user WHERE request_id=request.id)').run(id);
      });
    },
    remove: (id: number) => { db.prepare('DELETE FROM request WHERE id=?').run(id); },
  };
  return store;
}
export type Requests = ReturnType<typeof createRequests>;
