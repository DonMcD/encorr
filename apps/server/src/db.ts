import { chmodSync, existsSync, renameSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

/** Each entry runs once, in order. Never edit one that has been released: add another. */
export const MIGRATIONS = [
  `CREATE TABLE user(
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     email TEXT NOT NULL UNIQUE COLLATE NOCASE,
     name TEXT NOT NULL,
     password_hash TEXT,
     role TEXT NOT NULL CHECK(role IN ('admin','manager','user')),
     disabled INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE session(
     id TEXT PRIMARY KEY,
     token_hash BLOB NOT NULL UNIQUE,
     user_id INTEGER NOT NULL REFERENCES user(id) ON DELETE CASCADE,
     created_at INTEGER NOT NULL,
     last_seen_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL,
     ip TEXT NOT NULL,
     user_agent TEXT NOT NULL
   ) STRICT;
   CREATE INDEX session_user ON session(user_id);
   CREATE TABLE setting(key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT, WITHOUT ROWID;
   CREATE TABLE audit(
     id INTEGER PRIMARY KEY,
     at INTEGER NOT NULL,
     user_id INTEGER REFERENCES user(id) ON DELETE SET NULL,
     action TEXT NOT NULL,
     detail TEXT NOT NULL,
     ip TEXT NOT NULL
   ) STRICT;
   CREATE INDEX audit_at ON audit(at);`,
  `CREATE TABLE request(
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     kind TEXT NOT NULL CHECK(kind IN ('album','artist')),
     status TEXT NOT NULL,
     deezer_id INTEGER NOT NULL,
     mbid TEXT,
     artist_mbid TEXT,
     title TEXT NOT NULL,
     artist TEXT NOT NULL,
     image TEXT NOT NULL,
     monitor TEXT NOT NULL,
     options TEXT NOT NULL,
     note TEXT NOT NULL DEFAULT '',
     searched INTEGER NOT NULL DEFAULT 0,
     attempts INTEGER NOT NULL DEFAULT 0,
     next_try_at INTEGER NOT NULL DEFAULT 0,
     sent_at INTEGER,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   ) STRICT;
   CREATE UNIQUE INDEX request_open ON request(kind, deezer_id) WHERE status NOT IN ('declined','failed');
   CREATE INDEX request_status ON request(status, next_try_at);
   CREATE TABLE request_user(
     request_id INTEGER NOT NULL REFERENCES request(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES user(id) ON DELETE CASCADE,
     at INTEGER NOT NULL,
     PRIMARY KEY(request_id, user_id)
   ) STRICT, WITHOUT ROWID;
   CREATE INDEX request_user_user ON request_user(user_id);`,
  `ALTER TABLE user ADD COLUMN auto_approve TEXT NOT NULL DEFAULT 'none';
   ALTER TABLE user ADD COLUMN limit_count INTEGER;
   ALTER TABLE user ADD COLUMN limit_days INTEGER NOT NULL DEFAULT 7;
   ALTER TABLE user ADD COLUMN options TEXT NOT NULL DEFAULT '{}';
   CREATE TABLE link(
     id TEXT PRIMARY KEY,
     token_hash BLOB NOT NULL UNIQUE,
     kind TEXT NOT NULL CHECK(kind IN ('invite','reset')),
     role TEXT NOT NULL,
     note TEXT NOT NULL,
     user_id INTEGER REFERENCES user(id) ON DELETE CASCADE,
     created_by INTEGER REFERENCES user(id) ON DELETE CASCADE,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE outbox(
     id INTEGER PRIMARY KEY,
     channel TEXT NOT NULL,
     message TEXT NOT NULL,
     tries INTEGER NOT NULL DEFAULT 0,
     next_try_at INTEGER NOT NULL DEFAULT 0
   ) STRICT;`,
  `CREATE TABLE identity(
     provider TEXT NOT NULL CHECK(provider IN ('plex','oidc')),
     subject TEXT NOT NULL,
     user_id INTEGER NOT NULL REFERENCES user(id) ON DELETE CASCADE,
     label TEXT NOT NULL,
     manages_group INTEGER NOT NULL,
     created_at INTEGER NOT NULL,
     PRIMARY KEY(provider, subject),
     UNIQUE(user_id, provider)
   ) STRICT, WITHOUT ROWID;`,
  // Roles become groups. Everyone keeps exactly what they could do before.
  `CREATE TABLE member_group(
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL UNIQUE COLLATE NOCASE,
     is_admin INTEGER NOT NULL,
     permissions TEXT NOT NULL,
     limit_count INTEGER,
     limit_days INTEGER NOT NULL DEFAULT 7,
     options TEXT NOT NULL DEFAULT '{}'
   ) STRICT;
   INSERT INTO member_group(id,name,is_admin,permissions) VALUES
     (1,'Admins',1,'[]'),
     (2,'Managers',0,'["request.albums","request.artists","request.options","auto.albums","auto.artists","requests.view","requests.manage"]'),
     (3,'Members',0,'["request.albums","request.artists"]');
   UPDATE member_group SET
     limit_count=(SELECT json_extract(value,'$.limitCount') FROM setting WHERE key='new_member'),
     limit_days=(SELECT json_extract(value,'$.limitDays') FROM setting WHERE key='new_member'),
     permissions=(SELECT CASE json_extract(value,'$.autoApprove') WHEN 'all' THEN '["request.albums","request.artists","auto.albums","auto.artists"]'
       WHEN 'albums' THEN '["request.albums","request.artists","auto.albums"]' ELSE member_group.permissions END FROM setting WHERE key='new_member')
     WHERE id=3 AND EXISTS(SELECT 1 FROM setting WHERE key='new_member');
   DELETE FROM setting WHERE key='new_member';
   INSERT INTO setting VALUES('default_group','3');
   ALTER TABLE user ADD COLUMN group_id INTEGER REFERENCES member_group(id);
   ALTER TABLE user ADD COLUMN exceptions TEXT NOT NULL DEFAULT '{}';
   ALTER TABLE user ADD COLUMN limit_mode TEXT NOT NULL DEFAULT 'group' CHECK(limit_mode IN ('group','none','own'));
   UPDATE user SET group_id=CASE role WHEN 'admin' THEN 1 WHEN 'manager' THEN 2 ELSE 3 END;
   UPDATE user SET limit_mode=CASE WHEN limit_count IS NULL THEN 'none' ELSE 'own' END,
     exceptions=CASE auto_approve WHEN 'all' THEN '{"auto.albums":true,"auto.artists":true}' WHEN 'albums' THEN '{"auto.albums":true,"auto.artists":false}' ELSE '{"auto.albums":false,"auto.artists":false}' END
     WHERE role='user';
   ALTER TABLE user DROP COLUMN role;
   ALTER TABLE user DROP COLUMN auto_approve;
   CREATE INDEX user_group ON user(group_id);
   ALTER TABLE link ADD COLUMN group_id INTEGER REFERENCES member_group(id) ON DELETE CASCADE;
   UPDATE link SET group_id=CASE role WHEN 'admin' THEN 1 WHEN 'manager' THEN 2 ELSE 3 END WHERE kind='invite';
   ALTER TABLE link DROP COLUMN role;`,
  `CREATE TABLE follow(
     user_id INTEGER NOT NULL REFERENCES user(id) ON DELETE CASCADE,
     artist_id INTEGER NOT NULL,
     name TEXT NOT NULL,
     image TEXT NOT NULL,
     since INTEGER NOT NULL,
     PRIMARY KEY(user_id, artist_id)
   ) STRICT, WITHOUT ROWID;
   CREATE INDEX follow_artist ON follow(artist_id);
   CREATE TABLE followed_artist(artist_id INTEGER PRIMARY KEY, next_check_at INTEGER NOT NULL) STRICT;
   CREATE TABLE artist_release(
     artist_id INTEGER NOT NULL,
     album_id INTEGER NOT NULL,
     title TEXT NOT NULL,
     type TEXT NOT NULL,
     image TEXT NOT NULL,
     date TEXT NOT NULL,
     found_at INTEGER NOT NULL,
     PRIMARY KEY(artist_id, album_id)
   ) STRICT, WITHOUT ROWID;
   ALTER TABLE user ADD COLUMN news_seen_at INTEGER NOT NULL DEFAULT 0;`,
];

export type Db = DatabaseSync;

export function transaction<T>(db: Db, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

/** Older versions of Encorr cannot read an upgraded database, so this copy is the way back. */
function keepCopy(db: Db, copy: string) {
  if (existsSync(copy)) return;
  // Named properly only when complete, so a half-written copy is never mistaken for a good one.
  const part = `${copy}.part`;
  rmSync(part, { force: true });
  db.prepare('VACUUM INTO ?').run(part);
  chmodSync(part, 0o600);
  renameSync(part, copy);
  console.log(`Encorr is upgrading its database. A copy from before is kept at ${copy}`);
}

export function openDb(path: string, migrations: string[] = MIGRATIONS): Db {
  const db = new DatabaseSync(path);
  if (path !== ':memory:') chmodSync(path, 0o600);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL');
  const version = db.prepare('PRAGMA user_version').get()!.user_version as number;
  if (version > migrations.length) {
    db.close();
    throw new Error('This database was made by a newer version of Encorr. Update Encorr, or restore an older backup.');
  }
  if (version > 0 && version < migrations.length && path !== ':memory:') keepCopy(db, `${path.replace(/\.db$/, '')}-before-upgrade-${version}.db`);
  for (let v = version; v < migrations.length; v++) {
    transaction(db, () => db.exec(`${migrations[v]}; PRAGMA user_version=${v + 1}`));
  }
  return db;
}
