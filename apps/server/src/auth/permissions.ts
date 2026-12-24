import { z } from 'zod';
import type { Db } from '../db.ts';

export const PERMISSIONS = [
  'request.albums', 'request.artists', 'request.options', 'auto.albums', 'auto.artists',
  'requests.view', 'requests.manage', 'people.invite', 'people.manage', 'settings.manage', 'activity.view',
] as const;
export type Permission = (typeof PERMISSIONS)[number];
export const PermissionList = z.array(z.enum(PERMISSIONS)).transform((l) => [...new Set(l)]);
/** For one person: true allows, false refuses, and anything left out follows the group. */
export const Exceptions = z.partialRecord(z.enum(PERMISSIONS), z.boolean());
export type Exceptions = z.infer<typeof Exceptions>;

export interface User { id: number; email: string; name: string; group: string; admin: boolean; permissions: Permission[] }

/** The groups every installation starts with. */
export const ADMINS = 1;
export const MANAGERS = 2;
export const MEMBERS = 3;

export function effective(group: { admin: boolean; permissions: Permission[] }, exceptions: Exceptions = {}): Permission[] {
  if (group.admin) return [...PERMISSIONS];
  const has = new Set(group.permissions);
  for (const p of PERMISSIONS) { if (exceptions[p] === true) has.add(p); else if (exceptions[p] === false) has.delete(p); }
  // Deciding on requests makes no sense without seeing them.
  if (has.has('requests.manage')) has.add('requests.view');
  return PERMISSIONS.filter((p) => has.has(p));
}
export const can = (u: Pick<User, 'permissions'>, p: Permission) => u.permissions.includes(p);
/** Nobody may hand out, or take over, more than they have themselves. */
export const covers = (u: User, other: { admin: boolean; permissions: Permission[] }) => u.admin || (!other.admin && other.permissions.every((p) => can(u, p)));

export const USER = 'SELECT u.*, g.name AS group_name, g.is_admin, g.permissions AS group_permissions FROM user u JOIN member_group g ON g.id=u.group_id';
export function toUser(r: Record<string, unknown>): User {
  const admin = !!r.is_admin;
  return {
    id: r.id as number, email: r.email as string, name: r.name as string, group: r.group_name as string, admin,
    permissions: effective({ admin, permissions: JSON.parse(r.group_permissions as string) }, JSON.parse(r.exceptions as string)),
  };
}
export function loadUser(db: Db, id: number): (User & { disabled: boolean }) | null {
  const r = db.prepare(`${USER} WHERE u.id=?`).get(id);
  return r ? { ...toUser(r), disabled: !!r.disabled } : null;
}
