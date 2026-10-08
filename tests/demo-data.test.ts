import { it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { commissionAmount, quarterDueOn } from '../shared/agents';

it('loads local demo agents idempotently, preserves user edits and reconciles real calculation rules', () => {
  const db = new DatabaseSync(':memory:');
  try {
    for (const file of readdirSync('db/migrations').sort())
      db.exec(readFileSync(`db/migrations/${file}`, 'utf8'));
    db.exec(readFileSync('db/seed.sql', 'utf8'));
    const seed = readFileSync('db/agent-demo.sql', 'utf8');
    db.exec(seed);
    db.exec("UPDATE agents SET name='User edited name',initialRateBps=800 WHERE id='demo-agent-1'");
    db.exec(seed);
    for (const [table, count] of [
      ['agents', 3],
      ['agent_referrals', 8],
      ['agent_commissions', 7],
      ['agent_payments', 2],
    ] as const)
      expect(db.prepare(`SELECT COUNT(*) n FROM ${table}`).get()?.n).toBe(count);
    expect(db.prepare("SELECT name FROM agents WHERE id='demo-agent-1'").get()?.name).toBe(
      'User edited name',
    );
    expect(
      db
        .prepare(
          "SELECT COUNT(*) n FROM users WHERE id LIKE 'demo-agent-%' AND (active!=0 OR passwordHash IS NOT NULL)",
        )
        .get()?.n,
    ).toBe(0);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toHaveLength(0);
    for (const row of db.prepare('SELECT * FROM agent_commissions').all()) {
      expect(row.commissionMinor).toBe(
        commissionAmount(Number(row.baseMinor), Number(row.rateBps)),
      );
      expect(row.vatMinor).toBe(commissionAmount(Number(row.commissionMinor), Number(row.vatBps)));
      expect(row.dueOn).toBe(quarterDueOn(String(row.collectedOn)));
    }
    expect(db.prepare('SELECT SUM(totalMinor) total FROM agent_commissions').get()?.total).toBe(
      482620,
    );
  } finally {
    db.close();
  }
});
