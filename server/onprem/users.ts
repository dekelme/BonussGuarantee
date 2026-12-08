import { createCipheriv, createDecipheriv, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { hashPassword, passwordSchema } from '../password';
import { transaction } from './sqlite';

const bit = z.union([z.literal(0), z.literal(1)]);
const account = z.object({
  id: z.string().min(1).max(256),
  email: z.email().max(254),
  name: z.string().min(1).max(200),
  role: z.enum(['admin', 'manager', 'approver', 'operator', 'viewer']),
  active: bit,
  canUnderwrite: bit,
  canReviewLegal: bit,
  passwordHash: z
    .string()
    .regex(/^scrypt-v1\$[a-f0-9]{48}\$[a-f0-9]{128}$/)
    .nullable(),
  passwordChangedAt: z.string().nullable(),
  mustChangePassword: bit,
  failedAttempts: z.number().int().nonnegative(),
  lockedAt: z.string().nullable(),
  lastSeenAt: z.string(),
});
const accounts = z.array(account).min(1).max(10000);
const format = 'bonuss-office-users-v1';
const systemIds = ['system-index', 'system-expiry', 'demo-manager'];
const hasStaff = (db: DatabaseSync) =>
  !!db
    .prepare(
      "SELECT 1 FROM users WHERE id NOT IN ('system-index','system-expiry','demo-manager') LIMIT 1",
    )
    .get();

function archiveKey(passphrase: string, salt: Buffer) {
  if (passphrase.length < 20 || passphrase.length > 256)
    throw new Error('The transfer passphrase must be 20 to 256 characters.');
  return scryptSync(passphrase, salt, 32, { N: 65536, r: 8, p: 1, maxmem: 96 * 1024 * 1024 });
}

export function sealAccounts(file: string, input: unknown, passphrase: string) {
  const list = accounts.parse(input);
  const salt = randomBytes(32),
    iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', archiveKey(passphrase, salt), iv);
  cipher.setAAD(Buffer.from(format));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(list), 'utf8'), cipher.final()]);
  writeFileSync(
    file,
    JSON.stringify({
      format,
      salt: salt.toString('base64'),
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      payload: encrypted.toString('base64'),
    }),
    { flag: 'wx', mode: 0o600 },
  );
  return list.length;
}

export function importAccounts(db: DatabaseSync, file: string, passphrase: string) {
  const data = readFileSync(file, 'utf8');
  if (data.length > 10_000_000) throw new Error('Users archive is too large.');
  const archive = z
    .object({
      format: z.literal(format),
      salt: z.base64(),
      iv: z.base64(),
      tag: z.base64(),
      payload: z.base64(),
    })
    .parse(JSON.parse(data));
  const decode = (value: string) => Buffer.from(value, 'base64');
  const salt = decode(archive.salt),
    iv = decode(archive.iv),
    tag = decode(archive.tag);
  if (salt.length !== 32 || iv.length !== 12 || tag.length !== 16)
    throw new Error('Invalid archive.');
  const cipher = createDecipheriv('aes-256-gcm', archiveKey(passphrase, salt), iv);
  cipher.setAAD(Buffer.from(format));
  cipher.setAuthTag(tag);
  const cleartext = Buffer.concat([cipher.update(decode(archive.payload)), cipher.final()]);
  const list = accounts.parse(JSON.parse(cleartext.toString('utf8')));
  if (list.some(({ id }) => systemIds.includes(id)))
    throw new Error('Users archive contains a system account.');
  if (
    !list.some(
      (user) => user.role === 'admin' && user.active && user.passwordHash && !user.lockedAt,
    )
  )
    throw new Error('The archive must contain an active, unlocked administrator.');
  const add = db.prepare(`INSERT INTO users(id,email,name,role,active,canUnderwrite,canReviewLegal,
     passwordHash,passwordChangedAt,mustChangePassword,failedAttempts,lockedAt,lastSeenAt) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  transaction(db, () => {
    if (hasStaff(db)) throw new Error('Import requires a new production database.');
    for (const user of list)
      add.run(
        user.id,
        user.email,
        user.name,
        user.role,
        user.active,
        user.canUnderwrite,
        user.canReviewLegal,
        user.passwordHash,
        user.passwordChangedAt,
        user.mustChangePassword,
        user.failedAttempts,
        user.lockedAt,
        user.lastSeenAt,
      );
  });
  return list.length;
}

export async function bootstrapAdmin(db: DatabaseSync, input: unknown) {
  const data = z
    .object({
      email: z.email().max(254),
      name: z.string().trim().min(2).max(100),
      password: passwordSchema,
    })
    .parse(input);
  const passwordHash = await hashPassword(data.password);
  transaction(db, () => {
    if (hasStaff(db)) throw new Error('First administrator can only be created on a new database.');
    db.prepare(
      `INSERT INTO users(id,email,name,role,passwordHash,passwordChangedAt,mustChangePassword)
      VALUES(?,?,?,'admin',?,?,1)`,
    ).run(
      randomUUID(),
      data.email.toLowerCase(),
      data.name,
      passwordHash,
      new Date().toISOString(),
    );
  });
}
