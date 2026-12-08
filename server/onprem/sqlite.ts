import type { Database, DatabaseStatement } from '../runtime-env';
import { readdirSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { createHash } from 'node:crypto';

function transaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

export function openOfficeDatabase(file: string) {
  mkdirSync(dirname(file), { recursive: true });
  // Number reservation explicitly advances the SQLite sequence in the shared SQL.
  const db = new DatabaseSync(file, { timeout: 5000, defensive: false });
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF');
  return db;
}

export function migrateOfficeDatabase(db: DatabaseSync, directory: string) {
  const migrations = readdirSync(directory)
    .filter((name) => /^\d{4}_.+\.sql$/.test(name))
    .sort();
  if (!migrations.length) throw new Error('No database migrations in the package.');
  db.exec(
    'CREATE TABLE IF NOT EXISTS office_migrations(name TEXT PRIMARY KEY, checksum TEXT NOT NULL)',
  );
  const known = db.prepare('SELECT checksum FROM office_migrations WHERE name=?');
  const mark = db.prepare('INSERT INTO office_migrations VALUES(?,?)');
  const installed = db.prepare('SELECT name FROM office_migrations').all();
  if (installed.some(({ name }) => !migrations.includes(String(name))))
    throw new Error('The installed database is newer than this application package.');
  for (const name of migrations) {
    const sql = readFileSync(join(directory, name), 'utf8').replaceAll('\r\n', '\n');
    const checksum = createHash('sha256').update(sql).digest('hex');
    const applied = known.get(name);
    if (applied && applied.checksum !== checksum) throw new Error(`Changed migration: ${name}`);
    if (applied) continue;
    transaction(db, () => {
      db.exec(sql);
      mark.run(name, checksum);
    });
  }
  if (db.prepare('PRAGMA foreign_key_check').get())
    throw new Error('The office database contains invalid references.');
}

class OfficeStatement {
  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
    private readonly params: SQLInputValue[] = [],
  ) {}
  bind(...params: SQLInputValue[]) {
    return new OfficeStatement(this.db, this.sql, params);
  }
  async first<T>(column?: string): Promise<T | null> {
    const row = this.db.prepare(this.sql).get(...this.params);
    return ((column ? row?.[column] : row) as T | undefined) ?? null;
  }
  execute<T>() {
    const statement = this.db.prepare(this.sql);
    const started = performance.now();
    const readsRows = statement.columns().length > 0;
    const results = readsRows ? statement.all(...this.params) : [];
    const info = readsRows ? undefined : statement.run(...this.params);
    const recent = this.db.prepare('SELECT changes() changes, last_insert_rowid() lastId').get()!;
    return {
      results: results as T[],
      success: true,
      meta: {
        changes: Number(info?.changes ?? recent.changes),
        last_row_id: Number(info?.lastInsertRowid ?? recent.lastId),
        duration: performance.now() - started,
      },
    };
  }
  async all<T>() {
    return this.execute<T>();
  }
  async run<T>() {
    return this.execute<T>();
  }
}

export function officeDatabaseBinding(db: DatabaseSync): Database {
  return {
    prepare: (sql: string) => new OfficeStatement(db, sql),
    async batch<T>(statements: DatabaseStatement[]) {
      return transaction(db, () =>
        statements.map((statement) => {
          if (!(statement instanceof OfficeStatement))
            throw new TypeError('Invalid SQLite statement.');
          return statement.execute<T>();
        }),
      );
    },
  };
}

export { transaction };
