import type { FastifyInstance } from 'fastify';
import { createApp, type AppOptions } from './app.ts';
import { hashPassword } from './auth/passwords.ts';
import { createStore, type Role } from './auth/store.ts';
import { openDb } from './db.ts';

export const PASSWORD = 'correct horse battery';
export const emptyResult = { top: null, artists: [], albums: [], songs: [], partial: false, tookMs: 0 };
export const sameSite = { 'sec-fetch-site': 'same-origin' };

export async function testApp(o: Partial<AppOptions> = {}) {
  const db = openDb(':memory:');
  const store = createStore(db);
  const app = await createApp({
    store, setupCode: 'ABCD-EFGH-JKMN', publicUrl: null,
    services: { search: async () => emptyResult, match: async () => ({ status: 'not_found' }) },
    ...o,
  });
  const addUser = async (email: string, role: Role = 'user') => store.createUser({ email, name: email, role, passwordHash: await hashPassword(PASSWORD) });
  const login = async (email: string, password = PASSWORD, remoteAddress = '10.0.0.1', headers: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password }, remoteAddress, headers: { ...sameSite, ...headers } });
  const as = async (email: string) => {
    const c = (await login(email)).cookies[0]!;
    return { ...sameSite, cookie: `${c.name}=${c.value}` };
  };
  return { app, db, store, addUser, login, as };
}
export type TestApp = { app: FastifyInstance };
