import type { RuntimeEnv } from './runtime-env';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { guaranteeTypes, type User } from '../shared/domain';
import { eventStatement, versionedStatements } from './db';
export const settings = new Hono<{ Bindings: RuntimeEnv; Variables: { user: User } }>();
settings.use('/*', async (c, next) => {
  if (c.get('user').role !== 'admin')
    throw new HTTPException(403, { message: 'נדרשת הרשאת מנהל מערכת' });
  await next();
});
settings.get('/numbering', async (c) => {
  const row = await c.env.DB.prepare(
    "SELECT value,version FROM system_settings WHERE key='numbering'",
  ).first<{ value: string; version: number }>();
  return c.json({ ...JSON.parse(row!.value), version: row!.version });
});
settings.post('/numbering', async (c) => {
  const input = z
    .object({
      prefixes: z
        .partialRecord(
          z.enum(Object.keys(guaranteeTypes) as [string, ...string[]]),
          z.string().regex(/^[A-Za-z0-9א-ת]{1,12}$/),
        )
        .refine(
          (prefixes) =>
            Object.keys(guaranteeTypes)
              .filter((type) => type !== 'other')
              .every((type) => prefixes[type]),
          'נדרשת קידומת לכל סוג קיים',
        ),
      digits: z.number().int().min(3).max(12),
      version: z.number().int().positive(),
      reason: z.string().min(3).max(2000),
    })
    .parse(await c.req.json());
  const before = await c.env.DB.prepare(
      "SELECT value FROM system_settings WHERE key='numbering'",
    ).first<{ value: string }>(),
    after = { prefixes: input.prefixes, digits: input.digits };
  await c.env.DB.batch(
    versionedStatements(c.env.DB, 'system_settings', 'numbering', input.version, [
      c.env.DB.prepare(
        "UPDATE system_settings SET value=?,version=version+1 WHERE key='numbering'",
      ).bind(JSON.stringify(after)),
      eventStatement(c.env.DB, {
        entityType: 'settings',
        entityId: 'numbering',
        actor: c.get('user').id,
        action: 'עדכון כללי מספור',
        before: JSON.parse(before!.value),
        after,
        reason: input.reason,
      }),
    ]),
  );
  return c.json({ ok: true });
});
