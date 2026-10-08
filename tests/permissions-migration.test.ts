import { it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

it('preserves existing referrals, commission records and payments when upgrading administrator permissions', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const migration = '0018_administrator_permissions.sql';
    for (const file of readdirSync('db/migrations')
      .sort()
      .filter((f) => f !== migration))
      db.exec(readFileSync(`db/migrations/${file}`, 'utf8'));
    db.exec(readFileSync('db/seed.sql', 'utf8'));
    db.exec(readFileSync('db/agent-demo.sql', 'utf8'));
    const snapshot = () =>
      ['agent_referrals', 'agent_commissions', 'agent_payments', 'events'].map((table) =>
        db.prepare(`SELECT * FROM ${table} ORDER BY id`).all(),
      );
    const before = snapshot();
    db.exec('BEGIN');
    db.exec(readFileSync(`db/migrations/${migration}`, 'utf8'));
    db.exec('COMMIT');
    expect(snapshot()).toEqual(before);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toHaveLength(0);
    expect(() => db.exec('DELETE FROM agent_referrals')).toThrow('BUSINESS_RECORD_RETENTION');
    expect(() => db.exec("UPDATE agent_referrals SET termsJson='{}'")).toThrow(
      'IMMUTABLE_REFERRAL',
    );
  } finally {
    db.close();
  }
});
