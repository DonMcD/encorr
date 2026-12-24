import { chmodSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { loadConfig } from './config.ts';
import { openDb } from './db.ts';
import { createSecrets, loadKey } from './secrets.ts';

const dir = () => mkdtempSync(join(tmpdir(), 'encorr-'));

test('settings: blanks use defaults, mistakes stop the start', () => {
  const CONFIG_DIR = dir();
  expect(loadConfig({ CONFIG_DIR, PORT: '', PUBLIC_URL: '' })).toMatchObject({ port: 5056, host: '127.0.0.1', publicUrl: null, trustProxy: [] });
  expect(loadConfig({ CONFIG_DIR, TRUST_PROXY: '10.0.0.1, 172.16.0.0/12' }).trustProxy).toEqual(['10.0.0.1', '172.16.0.0/12']);
  for (const bad of [{ TRUST_PROXY: '*' }, { TRUST_PROXY: '0.0.0.0/0' }, { TRUST_PROXY: 'true' }, { PUBLIC_URL: 'encorr.test' }, { PORT: 'x' }]) {
    expect(() => loadConfig({ CONFIG_DIR, ...bad }), JSON.stringify(bad)).toThrow();
  }
});
test('database: upgrades keep data, failed ones change nothing, newer ones are refused', () => {
  const path = join(dir(), 'a.db');
  const one = 'CREATE TABLE a(x)';
  const db = openDb(path, [one]);
  db.exec("INSERT INTO a VALUES('kept')");
  db.close();
  expect(() => openDb(path, [one, 'CREATE TABLE b(x); BROKEN'])).toThrow();
  const again = openDb(path, [one, 'CREATE TABLE b(x)']);
  expect(again.prepare('SELECT x FROM a').get()?.x).toBe('kept');
  const copy = join(path, '..', 'a-before-upgrade-1.db');
  expect(statSync(copy).mode & 0o077).toBe(0);
  const old = openDb(copy, [one]);
  expect(old.prepare('SELECT x FROM a').get()?.x).toBe('kept');
  old.close();
  again.close();
  expect(() => openDb(path, [one])).toThrow('newer version');
  expect(statSync(path).mode & 0o077).toBe(0);
});
test('secrets: round trip, tied to their purpose, and tampering is noticed', () => {
  const d = dir();
  const key = loadKey(d);
  expect(loadKey(d)).toEqual(key);
  expect(statSync(join(d, 'secret.key')).mode & 0o077).toBe(0);
  const s = createSecrets(key);
  const stored = s.encrypt('api-key-123', 'lidarr');
  expect(stored).not.toContain('api-key-123');
  expect(s.decrypt(stored, 'lidarr')).toBe('api-key-123');
  expect(() => s.decrypt(stored, 'plex')).toThrow();
  expect(() => s.decrypt(`${stored.slice(0, -2)}AA`, 'lidarr')).toThrow();
});

test('a folder or file it cannot write to is explained', () => {
  const closed = dir();
  chmodSync(closed, 0o500);
  expect(() => loadConfig({ CONFIG_DIR: closed })).toThrow(/cannot write to .* must own/);
  const foreign = dir();
  writeFileSync(join(foreign, 'secret.key'), 'x', { mode: 0o000 });
  expect(() => loadConfig({ CONFIG_DIR: foreign })).toThrow('cannot write');
});
