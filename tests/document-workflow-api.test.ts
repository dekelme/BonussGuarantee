// The API fixtures and shared request helpers are exercised in api.test.ts.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
describe('Document migration preservation', () => {
  it('keeps existing documents, snapshots and readiness intact, with customer workflow disabled for historic rows', () => {
    const db = new DatabaseSync(':memory:');
    try {
      for (const file of readdirSync('db/migrations')
        .sort()
        .filter((f) => f < '0021'))
        db.exec(readFileSync('db/migrations/' + file, 'utf8'));
      db.exec(readFileSync('db/seed.sql', 'utf8'));
      const before = db.prepare('SELECT id,pricing FROM requests ORDER BY id').all();
      const docs = db.prepare('SELECT * FROM documents ORDER BY id').all();
      const states = db.prepare('SELECT * FROM issuance_readiness ORDER BY requestId').all();
      db.exec(readFileSync('db/migrations/0021_document_templates.sql', 'utf8'));
      expect(db.prepare('SELECT id,pricing FROM requests ORDER BY id').all()).toEqual(before);
      expect(db.prepare('SELECT * FROM documents ORDER BY id').all()).toEqual(docs);
      expect(db.prepare('SELECT * FROM issuance_readiness ORDER BY requestId').all()).toEqual(
        states,
      );
      expect(db.prepare('SELECT COUNT(*) n FROM requests WHERE customerWorkflow=1').get()?.n).toBe(
        0,
      );
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});
