import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { transaction, type Db } from '../db.ts';

export type Role = 'admin' | 'manager' | 'user';
export interface User { id: number; email: string; name: string; role: Role }
export interface Session { id: string; user: User }
export interface SessionInfo { id: string; createdAt: number; lastSeenAt: number; ip: string; userAgent: string }

const DAY = 86_400_000;
const IDLE = 30 * DAY;
const LONGEST = 180 * DAY;
const hash = (token: string) => createHash('sha256').update(token).digest();

const toUser = (r: Record<string, unknown>): User => ({ id: r.id as number, email: r.email as string, name: r.name as string, role: r.role as Role });

export class LastAdminError extends Error {}

export function createStore(db: Db, now: () => number = Date.now) {
  const q = {
    insertUser: db.prepare('INSERT INTO user(email,name,password_hash,role,created_at) VALUES(?,?,?,?,?) RETURNING *'),
    anyUser: db.prepare('SELECT 1 FROM user LIMIT 1'),
    byEmail: db.prepare('SELECT * FROM user WHERE email=? AND disabled=0'),
    passwordOf: db.prepare('SELECT password_hash FROM user WHERE id=?'),
    otherAdmin: db.prepare("SELECT 1 FROM user WHERE role='admin' AND disabled=0 AND password_hash IS NOT NULL AND id<>? LIMIT 1"),
    findSession: db.prepare(`SELECT s.id AS sid, s.last_seen_at, u.* FROM session s JOIN user u ON u.id=s.user_id
      WHERE s.token_hash=? AND s.expires_at>? AND u.disabled=0`),
  };

  return {
    hasUsers: () => !!q.anyUser.get(),
    createUser(u: { email: string; name: string; passwordHash: string | null; role: Role }): User {
      return toUser(q.insertUser.get(u.email, u.name, u.passwordHash, u.role, now())!);
    },
    /** Creates the first admin, or returns null when someone else already has. */
    createFirstAdmin(u: { email: string; name: string; passwordHash: string }): User | null {
      return transaction(db, () => (q.anyUser.get() ? null : toUser(q.insertUser.get(u.email, u.name, u.passwordHash, 'admin', now())!)));
    },
    findLogin(email: string): { user: User; passwordHash: string | null } | null {
      const r = q.byEmail.get(email);
      return r ? { user: toUser(r), passwordHash: r.password_hash as string | null } : null;
    },
    passwordHash: (userId: number) => (q.passwordOf.get(userId)?.password_hash as string | null) ?? null,
    updateUser(id: number, change: { role?: Role; disabled?: boolean }) {
      transaction(db, () => {
        const demoted = (change.role && change.role !== 'admin') || change.disabled;
        if (demoted && !q.otherAdmin.get(id)) throw new LastAdminError('There must always be an active admin with a password.');
        if (change.role) db.prepare('UPDATE user SET role=? WHERE id=?').run(change.role, id);
        if (change.disabled !== undefined) db.prepare('UPDATE user SET disabled=? WHERE id=?').run(change.disabled ? 1 : 0, id);
        if (change.disabled) db.prepare('DELETE FROM session WHERE user_id=?').run(id);
      });
    },
    /** Saves the new password and signs out every device except `keepSession`. */
    setPassword(userId: number, passwordHash: string, keepSession: string) {
      transaction(db, () => {
        db.prepare('UPDATE user SET password_hash=? WHERE id=?').run(passwordHash, userId);
        db.prepare('DELETE FROM session WHERE user_id=? AND id<>?').run(userId, keepSession);
      });
    },

    /** After a reset link: signs the person out everywhere. */
    replacePassword(userId: number, passwordHash: string) {
      db.prepare('UPDATE user SET password_hash=? WHERE id=?').run(passwordHash, userId);
      db.prepare('DELETE FROM session WHERE user_id=?').run(userId);
    },
    emailTaken: (email: string) => !!db.prepare('SELECT 1 FROM user WHERE email=?').get(email),

    /** Returns the token for the cookie. Only its hash is saved. */
    createSession(userId: number, ip: string, userAgent: string): string {
      const token = randomBytes(32).toString('base64url');
      const t = now();
      db.prepare('DELETE FROM session WHERE expires_at<=?').run(t);
      db.prepare('INSERT INTO session VALUES(?,?,?,?,?,?,?,?)').run(randomUUID(), hash(token), userId, t, t, t + IDLE, ip, userAgent.slice(0, 300));
      return token;
    },
    useSession(token: string): Session | null {
      const t = now();
      const r = q.findSession.get(hash(token), t);
      if (!r) return null;
      if (t - (r.last_seen_at as number) > 3_600_000) {
        db.prepare('UPDATE session SET last_seen_at=?, expires_at=min(created_at+?, ?) WHERE id=?').run(t, LONGEST, t + IDLE, r.sid as string);
      }
      return { id: r.sid as string, user: toUser(r) };
    },
    listSessions: (userId: number): SessionInfo[] =>
      db.prepare('SELECT * FROM session WHERE user_id=? AND expires_at>? ORDER BY last_seen_at DESC').all(userId, now())
        .map((r) => ({ id: r.id as string, createdAt: r.created_at as number, lastSeenAt: r.last_seen_at as number, ip: r.ip as string, userAgent: r.user_agent as string })),
    /** Only ever removes the given user's own session. */
    endSession: (userId: number, id: string): boolean => db.prepare('DELETE FROM session WHERE id=? AND user_id=?').run(id, userId).changes > 0,

    audit(action: string, ip: string, userId: number | null, detail: Record<string, unknown> = {}) {
      db.prepare('INSERT INTO audit(at,user_id,action,detail,ip) VALUES(?,?,?,?,?)').run(now(), userId, action, JSON.stringify(detail), ip);
    },
  };
}
export type Store = ReturnType<typeof createStore>;
