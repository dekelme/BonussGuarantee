import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
let db: DatabaseSync;
beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(readFileSync('db/migrations/0001_initial.sql', 'utf8'));
  db.exec(readFileSync('db/migrations/0002_integrity.sql', 'utf8'));
  db.exec(
    `INSERT INTO users(id,email,name,role) VALUES('u','test@example.invalid','Test','manager');INSERT INTO companies(id,name,registration,groupName,industry) VALUES('c','C','123456789','G','test');INSERT INTO beneficiaries(id,name,kind) VALUES('b','B','private');INSERT INTO facilities(id,name,companyId,limitMinor,expiresOn,minMinor,maxMinor,maxDays,allowedTypes,annualRateBps,minFeeMinor,documentFeeMinor,vatBps) VALUES('f','F','c',10000,'2099-01-01',1,10000,365,'["performance"]',150,0,0,1800);`,
  );
});
afterEach(() => db.close());
function insert(id: string, amount: number, status = 'approval') {
  db.prepare(
    "INSERT INTO requests(id,facilityId,companyId,beneficiaryId,type,status,principalMinor,indexedMinor,startsOn,endsOn,releaseOn,pricing,createdBy) VALUES(?,'f','c','b','performance',?,?,?,'2098-01-01','2098-12-31','2098-12-31','{}','u')",
  ).run(id, status, amount, amount);
}
describe('Atomic database invariants', () => {
  it('AC02 rejects a second reservation that overbooks capacity', () => {
    insert('a', 6000);
    expect(() => insert('b', 6000)).toThrow('CAPACITY_EXCEEDED');
    expect(db.prepare('SELECT reservedMinor FROM facility_balances').get()?.reservedMinor).toBe(
      6000,
    );
  });
  it('drafts do not reserve and reservation is checked when submitting', () => {
    insert('a', 7000);
    insert('b', 5000, 'draft');
    expect(() => db.exec("UPDATE requests SET status='approval' WHERE id='b'")).toThrow(
      'CAPACITY_EXCEEDED',
    );
  });
  it('AC03 indexed exposure does not consume additional capacity', () => {
    insert('a', 8000, 'ready');
    db.exec("UPDATE requests SET status='active',indexedMinor=12000 WHERE id='a'");
    const f = db.prepare('SELECT * FROM facility_balances').get();
    expect(f?.activeMinor).toBe(8000);
    expect(f?.exposureMinor).toBe(12000);
    insert('b', 2000);
  });
  it('AC09 allocates unique immutable numbers and never recycles them', () => {
    insert('a', 5000, 'ready');
    insert('b', 5000, 'ready');
    db.exec("UPDATE requests SET status='active';");
    expect(db.prepare('SELECT COUNT(DISTINCT number) n FROM guarantees').get()?.n).toBe(2);
    expect(() => db.exec('DELETE FROM guarantees')).toThrow('BUSINESS_RECORD_RETENTION');
  });
  it('AC11 retains capacity on expiry until an explicit release', () => {
    insert('a', 9000, 'ready');
    db.exec(
      "UPDATE requests SET status='active' WHERE id='a';UPDATE requests SET status='expired' WHERE id='a';",
    );
    expect(() => insert('b', 2000)).toThrow();
    db.exec("UPDATE requests SET status='returned',releasedAt='2099-01-01' WHERE id='a'");
    insert('b', 2000);
    expect(db.prepare('SELECT activeMinor FROM facility_balances').get()?.activeMinor).toBe(0);
  });
  it('guards facility reductions and forbids audit rewriting', () => {
    insert('a', 8000);
    expect(() => db.exec('UPDATE facilities SET limitMinor=7000,maxMinor=7000')).toThrow(
      'CAPACITY_EXCEEDED',
    );
    db.exec(
      "INSERT INTO events(id,entityType,entityId,actor,action,reason) VALUES('e','guarantee','a','u','created','test')",
    );
    expect(() => db.exec("UPDATE events SET reason='changed'")).toThrow('IMMUTABLE_AUDIT');
    expect(() => db.exec('DELETE FROM events')).toThrow('IMMUTABLE_AUDIT');
  });
  it('rolls back mutation when audit insert fails in the transaction', () => {
    insert('a', 7000, 'draft');
    db.exec('BEGIN');
    try {
      db.exec(
        "UPDATE requests SET status='approval' WHERE id='a';INSERT INTO events(id,entityType,entityId,actor,action,reason) VALUES('e','guarantee','a','missing-user','submit','test');COMMIT;",
      );
    } catch {
      db.exec('ROLLBACK');
    }
    expect(db.prepare("SELECT status FROM requests WHERE id='a'").get()?.status).toBe('draft');
  });
  it('optimistic version mismatch changes zero rows and leaves balances unchanged', () => {
    insert('a', 5000);
    db.exec("UPDATE requests SET version=2 WHERE id='a'");
    const result = db
      .prepare(
        "UPDATE requests SET principalMinor=9000,indexedMinor=9000,version=version+1 WHERE id='a' AND version=1",
      )
      .run();
    expect(result.changes).toBe(0);
    expect(db.prepare('SELECT reservedMinor FROM facility_balances').get()?.reservedMinor).toBe(
      5000,
    );
  });
});
