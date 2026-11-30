import { Hono } from 'hono';
import { z } from 'zod';
import { eventStatement, versionedStatements } from './db';
import { deny, type AppContext } from './http';

const key = 'paymentTransfer';
const defaults = {
  holder: 'א.ר.א.ב. בונוס בע״מ',
  bank: 'בנק לאומי (10)',
  branch: '800',
  account: '264723000',
  iban: 'IL540108000000026472300',
};
const fields = z.object({
  holder: z.string().trim().min(1).max(100),
  bank: z.string().trim().min(1).max(100),
  branch: z
    .string()
    .trim()
    .regex(/^\d{3}$/),
  account: z
    .string()
    .trim()
    .regex(/^\d{1,13}$/),
  iban: z
    .string()
    .trim()
    .toUpperCase()
    .refine(
      (iban) =>
        /^IL\d{21}$/.test(iban) && BigInt(iban.slice(4) + '1821' + iban.slice(2, 4)) % 97n === 1n,
      'מספר הזה״ב אינו תקין',
    ),
});
export function canEditPaymentTransfer(env: Env, email: string) {
  const configured =
    (
      env as Env & { FEE_TRANSFER_EDITOR_EMAIL?: string }
    ).FEE_TRANSFER_EDITOR_EMAIL?.trim().toLowerCase() || 'noam@bonuss.co.il';
  return email.toLowerCase() === configured;
}
export async function paymentTransfer(db: D1Database) {
  const row = await db
    .prepare('SELECT value,version FROM system_settings WHERE key=?')
    .bind(key)
    .first<{ value: string; version: number }>();
  return { ...(row ? fields.parse(JSON.parse(row.value)) : defaults), version: row?.version ?? 0 };
}
export const transferSettings = new Hono<AppContext>();
transferSettings.use('/payment-transfer', async (c, next) => {
  if (!canEditPaymentTransfer(c.env, c.get('account').email))
    deny('עדכון פרטי העברה מוגבל לחשבון שהוסמך לכך', 403);
  await next();
});
transferSettings.get('/payment-transfer', async (c) => c.json(await paymentTransfer(c.env.DB)));
transferSettings.post('/payment-transfer', async (c) => {
  const db = c.env.DB;
  const { version, reason, ...data } = fields
    .extend({
      version: z.number().int().min(0),
      reason: z.string().trim().min(3).max(300),
    })
    .parse(await c.req.json());
  const before = await paymentTransfer(db);
  if (before.version !== version) deny('פרטי ההעברה עודכנו. יש לרענן לפני השמירה.', 409);
  const event = eventStatement(db, {
    entityType: 'settings',
    entityId: key,
    actor: c.get('account').id,
    action: 'עדכון פרטי העברה',
    before,
    after: data,
    reason,
  });
  await db.batch(
    version === 0
      ? [
          db
            .prepare('INSERT INTO system_settings(key,value) VALUES(?,?)')
            .bind(key, JSON.stringify(data)),
          event,
        ]
      : versionedStatements(db, 'system_settings', key, version, [
          db
            .prepare('UPDATE system_settings SET value=?,version=version+1 WHERE key=?')
            .bind(JSON.stringify(data), key),
          event,
        ]),
  );
  return c.json({ ok: true });
});
