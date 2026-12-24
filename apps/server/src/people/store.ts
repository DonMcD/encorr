import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { LastAdminError, type Role } from '../auth/store.ts';
import { transaction, type Db } from '../db.ts';
import { Overrides } from '../lidarr/settings.ts';

const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export const AutoApprove = z.enum(['none', 'albums', 'all']);
export const Rules = z.object({
  autoApprove: AutoApprove,
  /** Most requests in the last `limitDays` days. Null means no limit. */
  limitCount: z.number().int().min(0).max(1000).nullable(),
  limitDays: z.number().int().min(1).max(365),
});
export type Rules = z.infer<typeof Rules>;
export interface Person extends Rules { id: number; email: string; name: string; role: Role; disabled: boolean; createdAt: number; lastSeenAt: number | null; requests: number; options: Overrides }
export interface Invite { id: string; role: Role; note: string; createdAt: number; expiresAt: number }
export type LinkUse = { kind: 'invite'; role: Role } | { kind: 'reset'; userId: number; email: string };

const hash = (token: string) => createHash('sha256').update(token).digest();
const START: Rules = { autoApprove: 'none', limitCount: null, limitDays: 7 };

export function createPeople(db: Db, now: () => number = Date.now) {
  const toRules = (r: Record<string, unknown>): Rules => ({ autoApprove: r.auto_approve as Rules['autoApprove'], limitCount: r.limit_count as number | null, limitDays: r.limit_days as number });
  // Links die with the powers of the admin who made them, so a removed admin cannot let themselves back in.
  const MADE_BY_ADMIN = "JOIN user c ON c.id=l.created_by AND c.role='admin' AND c.disabled=0";
  const findLink = db.prepare(`SELECT l.*, u.email FROM link l ${MADE_BY_ADMIN} LEFT JOIN user u ON u.id=l.user_id
    WHERE l.token_hash=? AND l.expires_at>? AND (l.kind='invite' OR u.disabled=0)`);
  const toUse = (r: Record<string, unknown>): LinkUse =>
    r.kind === 'invite' ? { kind: 'invite', role: r.role as Role } : { kind: 'reset', userId: r.user_id as number, email: r.email as string };
  function addLink(kind: 'invite' | 'reset', by: number, lasts: number, c: { role?: Role; note?: string; userId?: number }): string {
    const token = randomBytes(24).toString('base64url');
    const t = now();
    db.prepare('DELETE FROM link WHERE expires_at<=?').run(t);
    db.prepare('INSERT INTO link VALUES(?,?,?,?,?,?,?,?,?)').run(randomUUID(), hash(token), kind, c.role ?? 'user', c.note ?? '', c.userId ?? null, by, t, t + lasts);
    return token;
  }

  const people = {
    list: (): Person[] => db.prepare(`SELECT u.*, (SELECT max(last_seen_at) FROM session WHERE user_id=u.id) AS seen,
        (SELECT count(*) FROM request_user WHERE user_id=u.id) AS requests FROM user u ORDER BY u.name COLLATE NOCASE, u.id`).all()
      .map((r) => ({ id: r.id as number, email: r.email as string, name: r.name as string, role: r.role as Role, disabled: !!r.disabled, createdAt: r.created_at as number,
        lastSeenAt: r.seen as number | null, requests: r.requests as number, options: JSON.parse(r.options as string), ...toRules(r) })),
    exists: (id: number) => !!db.prepare('SELECT 1 FROM user WHERE id=?').get(id),
    rules: (id: number): Rules => { const r = db.prepare('SELECT * FROM user WHERE id=?').get(id); return r ? toRules(r) : START; },
    options(id: number | undefined): Overrides {
      const r = id === undefined ? undefined : db.prepare('SELECT options FROM user WHERE id=?').get(id);
      return r ? Overrides.parse(JSON.parse(r.options as string)) : {};
    },
    update(id: number, c: Partial<Rules & { options: Overrides }>) {
      const set: [string, string | number | null][] = [];
      if (c.autoApprove !== undefined) set.push(['auto_approve', c.autoApprove]);
      if (c.limitCount !== undefined) set.push(['limit_count', c.limitCount]);
      if (c.limitDays !== undefined) set.push(['limit_days', c.limitDays]);
      if (c.options !== undefined) set.push(['options', JSON.stringify(c.options)]);
      if (set.length) db.prepare(`UPDATE user SET ${set.map(([k]) => `${k}=?`).join(',')} WHERE id=?`).run(...set.map(([, v]) => v), id);
    },
    remove(id: number) {
      transaction(db, () => {
        if (!db.prepare("SELECT 1 FROM user WHERE role='admin' AND disabled=0 AND password_hash IS NOT NULL AND id<>? LIMIT 1").get(id)) throw new LastAdminError('There must always be an active admin with a password.');
        // Requests nobody else asked for and nobody has acted on go too. Sent ones stay, to be followed to the end.
        db.prepare(`DELETE FROM request WHERE status IN ('pending','needs_match') AND id IN (SELECT request_id FROM request_user WHERE user_id=?)
          AND NOT EXISTS(SELECT 1 FROM request_user o WHERE o.request_id=request.id AND o.user_id<>?)`).run(id, id);
        db.prepare('DELETE FROM user WHERE id=?').run(id);
      });
    },

    newMember(): Rules {
      const r = db.prepare("SELECT value FROM setting WHERE key='new_member'").get();
      return r ? Rules.parse(JSON.parse(r.value as string)) : START;
    },
    setNewMember(rules: Rules) {
      db.prepare("INSERT INTO setting VALUES('new_member',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(rules));
    },

    /** Both return the secret for the link, which is shown once and not stored. */
    invite: (by: number, role: Role, note: string) => addLink('invite', by, 7 * DAY, { role, note }),
    resetLink(by: number, userId: number): string {
      // Only the newest link should work.
      db.prepare("DELETE FROM link WHERE kind='reset' AND user_id=?").run(userId);
      return addLink('reset', by, DAY, { userId });
    },
    invites: (): Invite[] => db.prepare(`SELECT l.* FROM link l ${MADE_BY_ADMIN} WHERE l.kind='invite' AND l.expires_at>? ORDER BY l.created_at DESC, l.rowid DESC`).all(now())
      .map((r) => ({ id: r.id as string, role: r.role as Role, note: r.note as string, createdAt: r.created_at as number, expiresAt: r.expires_at as number })),
    cancelInvite: (id: string) => db.prepare("DELETE FROM link WHERE id=? AND kind='invite'").run(id).changes > 0,
    checkLink(token: string): LinkUse | null { const r = findLink.get(hash(token), now()); return r ? toUse(r) : null; },
    /** Runs `work` and uses the link up, or does neither. Returns null when the link no longer works, or when `work` does. */
    useLink<T>(token: string, work: (use: LinkUse) => T | null): T | null {
      return transaction(db, () => {
        const r = findLink.get(hash(token), now());
        if (!r) return null;
        const result = work(toUse(r));
        if (result !== null) db.prepare('DELETE FROM link WHERE id=?').run(r.id as string);
        return result;
      });
    },

    activity: (before: number, limit: number) => db.prepare(`SELECT a.id, a.at, a.action, a.detail, a.ip, u.name FROM audit a LEFT JOIN user u ON u.id=a.user_id
      WHERE a.id<? ORDER BY a.id DESC LIMIT ?`).all(before, limit)
      .map((r) => ({ id: r.id as number, at: r.at as number, action: r.action as string, detail: JSON.parse(r.detail as string) as Record<string, unknown>, ip: r.ip as string, name: r.name as string | null })),
    tidy: () => { db.prepare('DELETE FROM audit WHERE at<?').run(now() - 180 * DAY); },
  };
  return people;
}
export type People = ReturnType<typeof createPeople>;
