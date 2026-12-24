import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { can, covers, effective, Exceptions, loadUser, PermissionList, toUser, USER, type User } from '../auth/permissions.ts';
import { LastAdminError } from '../auth/store.ts';
import { transaction, type Db } from '../db.ts';
import { Overrides } from '../lidarr/settings.ts';

const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export const Limit = z.object({ count: z.number().int().min(0).max(1000), days: z.number().int().min(1).max(365) });
export type Limit = z.infer<typeof Limit>;
/** A person's own limit, no limit, or whatever their group has. */
export const PersonLimit = z.discriminatedUnion('mode', [z.object({ mode: z.literal('group') }), z.object({ mode: z.literal('none') }), Limit.extend({ mode: z.literal('own') })]);
export type PersonLimit = z.infer<typeof PersonLimit>;
export const GroupDetails = z.object({ name: z.string().trim().min(1, 'Enter a name for the group.').max(40), permissions: PermissionList, limit: Limit.nullable(), options: Overrides });
export type GroupDetails = z.infer<typeof GroupDetails>;
export interface Group extends GroupDetails { id: number; admin: boolean; people: number }
export interface Person extends User {
  groupId: number; exceptions: Exceptions; limit: PersonLimit; options: Overrides;
  disabled: boolean; createdAt: number; lastSeenAt: number | null; requests: number;
}
export interface Invite { id: string; group: string; note: string; createdAt: number; expiresAt: number; createdBy: number }
export type LinkUse = { kind: 'invite'; groupId: number } | { kind: 'reset'; userId: number; email: string };

const hash = (token: string) => createHash('sha256').update(token).digest();

export function createPeople(db: Db, now: () => number = Date.now) {
  const toGroup = (r: Record<string, unknown>): Group => ({
    id: r.id as number, name: r.name as string, admin: !!r.is_admin, permissions: effective({ admin: !!r.is_admin, permissions: JSON.parse(r.permissions as string) }),
    limit: r.limit_count === null ? null : { count: r.limit_count as number, days: r.limit_days as number }, options: JSON.parse(r.options as string), people: r.people as number,
  });
  const toPerson = (r: Record<string, unknown>): Person => ({
    ...toUser(r), groupId: r.group_id as number, exceptions: JSON.parse(r.exceptions as string), options: JSON.parse(r.options as string),
    limit: r.limit_mode === 'own' ? { mode: 'own', count: r.limit_count as number, days: r.limit_days as number } : { mode: r.limit_mode as 'group' | 'none' },
    disabled: !!r.disabled, createdAt: r.created_at as number, lastSeenAt: r.seen as number | null, requests: r.requests as number,
  });
  const PERSON = USER.replace('SELECT u.*,', 'SELECT u.*, (SELECT max(last_seen_at) FROM session WHERE user_id=u.id) AS seen, (SELECT count(*) FROM request_user WHERE user_id=u.id) AS requests,');
  const GROUP = 'SELECT g.*, (SELECT count(*) FROM user WHERE group_id=g.id) AS people FROM member_group g';
  const findLink = db.prepare('SELECT * FROM link WHERE token_hash=? AND expires_at>?');

  /** What a link does, or null when it no longer works. A link dies when its maker could no longer make it. */
  function toUse(r: Record<string, unknown>): LinkUse | null {
    const maker = loadUser(db, r.created_by as number);
    if (!maker || maker.disabled) return null;
    if (r.kind === 'invite') {
      const group = people.group(r.group_id as number);
      return group && people.mayInvite(maker, group) ? { kind: 'invite', groupId: group.id } : null;
    }
    const target = people.get(r.user_id as number);
    return target && !target.disabled && people.mayManage(maker, target) ? { kind: 'reset', userId: target.id, email: target.email } : null;
  }
  function addLink(kind: 'invite' | 'reset', by: number, lasts: number, c: { groupId?: number; note?: string; userId?: number }): string {
    const token = randomBytes(24).toString('base64url');
    const t = now();
    db.prepare('DELETE FROM link WHERE expires_at<=?').run(t);
    db.prepare('INSERT INTO link(id,token_hash,kind,group_id,note,user_id,created_by,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(randomUUID(), hash(token), kind, c.groupId ?? null, c.note ?? '', c.userId ?? null, by, t, t + lasts);
    return token;
  }

  const people = {
    list: (): Person[] => db.prepare(`${PERSON} ORDER BY u.name COLLATE NOCASE, u.id`).all().map(toPerson),
    get(id: number): Person | null { const r = db.prepare(`${PERSON} WHERE u.id=?`).get(id); return r ? toPerson(r) : null; },
    mayManage: (by: User, target: Person) => by.id !== target.id && can(by, 'people.manage') && covers(by, target),
    mayInvite: (by: User, group: Group) => (can(by, 'people.invite') || can(by, 'people.manage')) && covers(by, group),

    limit(id: number): Limit | null {
      const p = people.get(id);
      if (!p || p.limit.mode === 'none') return null;
      return p.limit.mode === 'own' ? { count: p.limit.count, days: p.limit.days } : (people.group(p.groupId)?.limit ?? null);
    },
    /** The person's Lidarr defaults, filled in from their group. */
    options(id: number | undefined): Overrides {
      const r = id === undefined ? undefined : db.prepare('SELECT u.options, g.options AS group_options FROM user u JOIN member_group g ON g.id=u.group_id WHERE u.id=?').get(id);
      return r ? { ...Overrides.parse(JSON.parse(r.group_options as string)), ...Overrides.parse(JSON.parse(r.options as string)) } : {};
    },
    update(id: number, c: { exceptions?: Exceptions; limit?: PersonLimit; options?: Overrides }) {
      if (c.exceptions) db.prepare('UPDATE user SET exceptions=? WHERE id=?').run(JSON.stringify(c.exceptions), id);
      if (c.limit) db.prepare('UPDATE user SET limit_mode=?, limit_count=?, limit_days=? WHERE id=?').run(c.limit.mode, ...(c.limit.mode === 'own' ? [c.limit.count, c.limit.days] : [null, 7]), id);
      if (c.options) db.prepare('UPDATE user SET options=? WHERE id=?').run(JSON.stringify(c.options), id);
    },
    remove(id: number) {
      transaction(db, () => {
        if (!db.prepare(`${USER} WHERE g.is_admin=1 AND u.disabled=0 AND u.password_hash IS NOT NULL AND u.id<>? LIMIT 1`).get(id)) throw new LastAdminError('There must always be an active admin with a password.');
        // Requests nobody else asked for and nobody has acted on go too. Sent ones stay, to be followed to the end.
        db.prepare(`DELETE FROM request WHERE status IN ('pending','needs_match') AND id IN (SELECT request_id FROM request_user WHERE user_id=?)
          AND NOT EXISTS(SELECT 1 FROM request_user o WHERE o.request_id=request.id AND o.user_id<>?)`).run(id, id);
        db.prepare('DELETE FROM user WHERE id=?').run(id);
      });
    },

    groups: (): Group[] => db.prepare(`${GROUP} ORDER BY g.is_admin DESC, g.name COLLATE NOCASE`).all().map(toGroup),
    group(id: number): Group | null { const r = db.prepare(`${GROUP} WHERE g.id=?`).get(id); return r ? toGroup(r) : null; },
    groupNamed: (name: string) => db.prepare('SELECT id FROM member_group WHERE name=?').get(name)?.id as number | undefined,
    addGroup: (g: GroupDetails): number => db.prepare('INSERT INTO member_group(name,is_admin,permissions,limit_count,limit_days,options) VALUES(?,0,?,?,?,?) RETURNING id')
      .get(g.name, JSON.stringify(g.permissions), g.limit?.count ?? null, g.limit?.days ?? 7, JSON.stringify(g.options))!.id as number,
    changeGroup: (id: number, g: GroupDetails) => { db.prepare('UPDATE member_group SET name=?, permissions=?, limit_count=?, limit_days=?, options=? WHERE id=? AND is_admin=0')
      .run(g.name, JSON.stringify(g.permissions), g.limit?.count ?? null, g.limit?.days ?? 7, JSON.stringify(g.options), id); },
    /** Unused invites to the group go with it. */
    removeGroup: (id: number) => { db.prepare('DELETE FROM member_group WHERE id=? AND is_admin=0').run(id); },
    /** Where people go when they join without an invite. */
    defaultGroup: (): Group => people.group(Number(db.prepare("SELECT value FROM setting WHERE key='default_group'").get()!.value))!,
    setDefaultGroup: (id: number) => { db.prepare("UPDATE setting SET value=? WHERE key='default_group'").run(String(id)); },

    /** Both return the secret for the link, which is shown once and not stored. */
    invite: (by: number, groupId: number, note: string) => addLink('invite', by, 7 * DAY, { groupId, note }),
    resetLink(by: number, userId: number): string {
      // Only the newest link should work.
      db.prepare("DELETE FROM link WHERE kind='reset' AND user_id=?").run(userId);
      return addLink('reset', by, DAY, { userId });
    },
    invites: (): Invite[] => db.prepare("SELECT * FROM link WHERE kind='invite' AND expires_at>? ORDER BY created_at DESC, rowid DESC").all(now()).filter((r) => toUse(r))
      .map((r) => ({ id: r.id as string, group: people.group(r.group_id as number)!.name, note: r.note as string, createdAt: r.created_at as number, expiresAt: r.expires_at as number, createdBy: r.created_by as number })),
    cancelInvite: (id: string) => db.prepare("DELETE FROM link WHERE id=? AND kind='invite'").run(id).changes > 0,
    checkLink(token: string): LinkUse | null { const r = findLink.get(hash(token), now()); return r ? toUse(r) : null; },
    /** Runs `work` and uses the link up, or does neither. Returns null when the link no longer works, or when `work` does. */
    useLink<T>(token: string, work: (use: LinkUse) => T | null): T | null {
      return transaction(db, () => {
        const r = findLink.get(hash(token), now());
        const use = r ? toUse(r) : null;
        if (!r || !use) return null;
        const result = work(use);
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
