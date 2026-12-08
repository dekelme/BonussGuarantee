import { afterEach, beforeEach, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, mkdtempSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrateOfficeDatabase, officeDatabaseBinding } from '../server/onprem/sqlite';
import { importAccounts, sealAccounts } from '../server/onprem/users';
import { officeNetworkFiles } from '../server/onprem/network-files';

let database: DatabaseSync;
beforeEach(() => {
  database = new DatabaseSync(':memory:', { defensive: false });
  migrateOfficeDatabase(database, 'db/migrations');
});
afterEach(() => database.close());

it('runs the complete schema and provides atomic batches with D1 execution results', async () => {
  migrateOfficeDatabase(database, 'db/migrations');
  const binding = officeDatabaseBinding(database);
  const insert = binding.prepare('INSERT INTO industry_sectors(name) VALUES(?)');
  await expect(
    binding.batch([insert.bind('Office test'), insert.bind('Office test')]),
  ).rejects.toThrow('UNIQUE');
  expect(
    await binding
      .prepare('SELECT 1 FROM industry_sectors WHERE name=?')
      .bind('Office test')
      .first(),
  ).toBeNull();
  const [written] = await binding.batch([insert.bind('Office test')]);
  expect(written.meta.changes).toBe(1);
  const returned = await binding
    .prepare('UPDATE industry_sectors SET active=0 WHERE name=? RETURNING active')
    .bind('Office test')
    .first<number>('active');
  expect(returned).toBe(0);
  expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});

it('imports an authenticated users-only archive into an empty database and refuses repeat import', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bonuss-office-test-'));
  const archive = join(dir, 'users.enc');
  try {
    const passphrase = 'office-test-transfer-only-long-key';
    sealAccounts(
      archive,
      [
        {
          id: 'admin-qa',
          email: 'admin@example.test',
          name: 'בדיקה',
          role: 'admin',
          active: 1,
          canUnderwrite: 1,
          canReviewLegal: 1,
          passwordHash: `scrypt-v1$${'1'.repeat(48)}$${'f'.repeat(128)}`,
          passwordChangedAt: '2026-12-01T14:00:00Z',
          mustChangePassword: 0,
          failedAttempts: 0,
          lockedAt: null,
          lastSeenAt: '2026-12-01T14:00:00Z',
        },
      ],
      passphrase,
    );
    expect(() => importAccounts(database, archive, 'wrong-test-transfer-only-long-key')).toThrow();
    expect(importAccounts(database, archive, passphrase)).toBe(1);
    expect(
      database.prepare("SELECT role,canReviewLegal FROM users WHERE id='admin-qa'").get(),
    ).toEqual({ role: 'admin', canReviewLegal: 1 });
    for (const table of ['requests', 'facilities', 'documents', 'sessions'])
      expect(database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count).toBe(0);
    expect(() => importAccounts(database, archive, passphrase)).toThrow('new production database');
  } finally {
    rmSync(archive, { force: true });
    rmdirSync(dir);
  }
});

it.skipIf(process.platform !== 'win32')(
  'serves only supported files inside the configured Windows folder',
  async () => {
    const temp = mkdtempSync(join(tmpdir(), 'bonuss-office-files-'));
    try {
      const share = join(temp, 'share');
      const root = join(share, 'guarantees');
      const unrelated = join(share, 'guarantees-private');
      mkdirSync(root, { recursive: true });
      mkdirSync(unrelated);
      writeFileSync(join(root, 'מסמך לקוח.pdf'), 'example pdf');
      writeFileSync(join(root, 'details.docx'), 'example Word file');
      writeFileSync(join(root, 'script.html'), 'unsupported');
      writeFileSync(join(unrelated, 'private.pdf'), 'private');
      symlinkSync(unrelated, join(root, 'redirect'), 'junction');

      const serve = officeNetworkFiles(root, share);
      const pdf = await serve('X:\\guarantees\\מסמך לקוח.pdf', false);
      expect(pdf?.headers.get('Content-Disposition')).toContain('inline;');
      expect(pdf?.headers.get('Content-Type')).toBe('application/pdf');
      expect(await pdf?.text()).toBe('example pdf');
      const word = await serve(join(root, 'details.docx'), true);
      expect(word?.headers.get('Content-Disposition')).toContain('attachment;');
      expect(word?.body).toBeNull();
      for (const rejected of [
        'X:\\guarantees\\..\\guarantees-private\\private.pdf',
        'X:\\guarantees-private\\private.pdf',
        'X:\\guarantees\\redirect\\private.pdf',
        'X:\\guarantees\\script.html',
        'X:\\guarantees\\מסמך לקוח.pdf:stream.pdf',
        '\\\\other-server\\share\\file.pdf',
        root,
      ])
        expect(await serve(rejected, false)).toBeNull();
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  },
);
