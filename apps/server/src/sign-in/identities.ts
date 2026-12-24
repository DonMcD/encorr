import type { Db } from '../db.ts';

export const PROVIDERS = ['plex', 'oidc'] as const;
export type Provider = (typeof PROVIDERS)[number];
/** What an outside service has proved about someone. `subject` never changes, unlike an email address. `group` is null when the service does not decide it. */
export interface Proof { provider: Provider; subject: string; label: string; name: string; email: string | null; group: number | 'default' | null }
export interface Identity { userId: number; name: string; disabled: boolean; managesGroup: boolean }

export class SignInError extends Error {
  readonly status: number;
  constructor(message: string, status = 422) { super(message); this.status = status; }
}

export function createIdentities(db: Db, now: () => number = Date.now) {
  return {
    find(p: Pick<Proof, 'provider' | 'subject'>): Identity | null {
      const r = db.prepare('SELECT i.*, u.name, u.disabled FROM identity i JOIN user u ON u.id=i.user_id WHERE i.provider=? AND i.subject=?').get(p.provider, p.subject);
      return r ? { userId: r.user_id as number, name: r.name as string, disabled: !!r.disabled, managesGroup: !!r.manages_group } : null;
    },
    add(userId: number, p: Proof, managesGroup: boolean) {
      db.prepare('INSERT INTO identity VALUES(?,?,?,?,?,?)').run(p.provider, p.subject, userId, p.label, Number(managesGroup), now());
    },
    of: (userId: number) => new Map(db.prepare('SELECT provider, label FROM identity WHERE user_id=?').all(userId).map((r) => [r.provider as Provider, r.label as string])),
    remove: (userId: number, provider: Provider) => db.prepare('DELETE FROM identity WHERE user_id=? AND provider=?').run(userId, provider).changes > 0,
  };
}
export type Identities = ReturnType<typeof createIdentities>;
