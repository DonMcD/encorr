import { chmodSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

/** Each entry runs once, in order. Never edit one that has been released: add another. */
const MIGRATIONS = [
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

export function openDb(path: string, migrations: string[] = MIGRATIONS): Db {
  const db = new DatabaseSync(path);
  if (path !== ':memory:') chmodSync(path, 0o600);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL');
  const version = db.prepare('PRAGMA user_version').get()!.user_version as number;
  if (version > migrations.length) {
    db.close();
    throw new Error('This database was made by a newer version of Encorr. Update Encorr, or restore an older backup.');
  }
  for (let v = version; v < migrations.length; v++) {
    transaction(db, () => db.exec(`${migrations[v]}; PRAGMA user_version=${v + 1}`));
  }
  return db;
}
