import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
describe('Amendment upgrade preservation', () => {
  it('preserves current balances, guarantees, documents, pricing and audit entries when upgrading', () => {
    const db = new DatabaseSync(':memory:');
    try {
      for (const f of readdirSync('db/migrations')
        .sort()
        .filter((f) => f < '0022'))
        db.exec(readFileSync('db/migrations/' + f, 'utf8'));
      db.exec(readFileSync('db/seed.sql', 'utf8'));
      const tables = [
        'requests',
        'guarantees',
        'documents',
        'events',
        'facility_balances',
        'issuance_readiness',
      ];
      const snapshots = tables.map((t) => db.prepare('SELECT * FROM ' + t).all());
      db.exec(readFileSync('db/migrations/0022_amendment_workflow.sql', 'utf8'));
      tables.forEach((t, i) =>
        expect(db.prepare('SELECT * FROM ' + t).all(), t).toEqual(snapshots[i]),
      );
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
      expect(db.prepare('SELECT COUNT(*) n FROM guarantee_amendments').get()?.n).toBe(0);
    } finally {
      db.close();
    }
  });
});
