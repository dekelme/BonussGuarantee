import { it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
it('preserves legacy financial and agent records, unknown dates and explicit leap-year terms', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const files = readdirSync('db/migrations').sort();
    for (const f of files.filter((f) => f < '0019'))
      db.exec(readFileSync(`db/migrations/${f}`, 'utf8'));
    db.exec(readFileSync('db/seed.sql', 'utf8'));
    db.exec(readFileSync('db/agent-demo.sql', 'utf8'));
    db.exec('UPDATE facilities SET pricingBasis=366 WHERE id=(SELECT id FROM facilities LIMIT 1)');
    const leapId = String(db.prepare('SELECT id FROM facilities WHERE pricingBasis=366').get()?.id);
    const snapshot = () =>
      [
        'requests',
        'guarantees',
        'agent_referrals',
        'agent_commissions',
        'agent_payments',
        'events',
      ].map((table) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
    const before = snapshot();
    for (const f of files.filter((f) => f >= '0019'))
      db.exec(readFileSync(`db/migrations/${f}`, 'utf8'));
    // New columns must not affect existing monetary values, dates, signed terms or audit records.
    const oldRequests = before[0],
      requests = db.prepare('SELECT * FROM requests ORDER BY rowid').all();
    expect(
      requests.map((r) => Object.fromEntries(Object.keys(oldRequests[0]).map((k) => [k, r[k]]))),
    ).toEqual(oldRequests);
    expect(snapshot().slice(1)).toEqual(before.slice(1));
    expect(
      db.prepare('SELECT startsOn FROM facilities WHERE id=?').get(leapId)?.startsOn,
    ).toBeNull();
    expect(db.prepare('SELECT dayBasis FROM facilities WHERE id=?').get(leapId)?.dayBasis).toBe(
      366,
    );
    expect(db.prepare('PRAGMA foreign_key_check').all()).toHaveLength(0);
    db.prepare(
      "UPDATE facilities SET startsOn='2020-01-01',status='draft',startApprovedBy=NULL WHERE id=?",
    ).run(leapId);
    expect(() =>
      db.prepare("UPDATE facilities SET status='active' WHERE id=?").run(leapId),
    ).toThrow('FACILITY_START_REQUIRES_APPROVAL');
  } finally {
    db.close();
  }
});
