import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { z } from 'zod';
export const passwordSchema = z
  .string()
  .min(12, 'נדרשים לפחות 12 תווים')
  .max(128)
  .regex(/[a-zA-Zא-ת]/, 'נדרשת אות')
  .regex(/[0-9]/, 'נדרשת ספרה');
// OWASP scrypt N=2^14, r=8, p=5 keeps memory bounded on Workers.
const derive = (password: string, salt: string) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 16384, r: 8, p: 5, maxmem: 32 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
export async function hashPassword(password: string) {
  const salt = randomBytes(24).toString('hex');
  return `scrypt-v1$${salt}$${(await derive(password, salt)).toString('hex')}`;
}
export async function verifyPassword(password: string, stored: string) {
  const [version, salt, expected] = stored.split('$');
  if (version !== 'scrypt-v1' || !salt || !expected || expected.length !== 128) return false;
  return timingSafeEqual(await derive(password, salt), Buffer.from(expected, 'hex'));
}
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');
