import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';

describe('migration of existing guarantee approvals', () => {
  it('preserves existing contract snapshots when beneficiaries and draft storage are added', () => {
    const db = new DatabaseSync(':memory:');
    try {
      const migrations = readdirSync('db/migrations').sort();
      for (const file of migrations.filter((f) => f < '0027'))
        db.exec(readFileSync(`db/migrations/${file}`, 'utf8'));
      db.exec(readFileSync('db/seed.sql', 'utf8'));
      const before = db
        .prepare('SELECT requestId,termsJson FROM guarantee_contract_terms ORDER BY requestId')
        .all();
      expect(before.length).toBeGreaterThan(0);
      for (const file of migrations.filter((f) => f >= '0027'))
        db.exec(readFileSync(`db/migrations/${file}`, 'utf8'));
      expect(
        db
          .prepare('SELECT requestId,termsJson FROM guarantee_contract_terms ORDER BY requestId')
          .all(),
      ).toEqual(before);
    } finally {
      db.close();
    }
  });
});
