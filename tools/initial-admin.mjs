import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { z } from 'zod';
import { hashPassword, passwordSchema } from '../server/password.ts';

// Generate a one-time bootstrap migration; never send a password to Wrangler.
// Node 24 runs the shared password implementation without a second KDF implementation.
const { values } = parseArgs({ options: { email: { type: 'string' }, name: { type: 'string' } } });
const email = z.string().email().max(254).parse(values.email).toLowerCase();
const name = z.string().trim().min(2).max(100).parse(values.name);
if (!process.stdin.isTTY)
  throw new Error('Run in an interactive terminal to enter the password securely.');

function secret(prompt) {
  process.stdout.write(prompt);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  return new Promise((resolveSecret, reject) => {
    let value = '';
    const finish = (error) => {
      process.stdin.removeListener('data', input);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write('\n');
      if (error) reject(error);
      else resolveSecret(value);
    };
    const input = (buffer) => {
      for (const character of buffer.toString('utf8')) {
        if (character === '\u0003') return finish(new Error('Cancelled'));
        if (character === '\r' || character === '\n') return finish();
        if (character === '\u007f' || character === '\b') value = value.slice(0, -1);
        else if (character >= ' ' && character !== '\u001b') value += character;
      }
    };
    process.stdin.on('data', input);
  });
}

const password = await secret('Initial password (hidden): ');
passwordSchema.parse(password);
if (password !== (await secret('Repeat password (hidden): ')))
  throw new Error('Passwords do not match.');
const id = randomUUID();
const quote = (s) => `'${s.replaceAll("'", "''")}'`;
const hash = await hashPassword(password);
const guard = randomUUID();
const sql = `-- First administrator only. Fails if an active administrator already has a password.
INSERT INTO transaction_guards(id,valid)
VALUES(${quote(guard)},NOT EXISTS(SELECT 1 FROM users WHERE active=1 AND role='admin' AND passwordHash IS NOT NULL));
INSERT INTO users(id,email,name,role,passwordHash,passwordChangedAt,mustChangePassword)
VALUES(${quote(id)},${quote(email)},${quote(name)},'admin',${quote(hash)},datetime('now'),1);
INSERT INTO events(id,entityType,entityId,actor,action,reason)
VALUES(${quote(randomUUID())},'user',${quote(id)},${quote(id)},'admin_bootstrap','Initial administrator provisioning');
DELETE FROM transaction_guards WHERE id=${quote(guard)};
`;
await mkdir('tmp', { recursive: true });
const file = resolve('tmp/bootstrap-admin.sql');
await writeFile(file, sql, { flag: 'wx', mode: 0o600 });
process.stdout.write(
  `Created ${file}. Apply to the intended database, then remove this hash-bearing file.\n`,
);
