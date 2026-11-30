import { Hono } from 'hono';
import { z } from 'zod';
import { today } from '../shared/domain';
import { eventStatement, getGuarantee, versionedStatements } from './db';
import { type AppContext, deny, requirePermission } from './http';

export const claims = new Hono<AppContext>();
claims.get('/guarantees/:id/claim-recovery', async (c) => {
  const recovery = await c.env.DB.prepare(
    'SELECT outcome,amountMinor,recordedOn,reference FROM claim_recovery WHERE requestId=? ORDER BY rowid DESC LIMIT 1',
  )
    .bind(c.req.param('id'))
    .first();
  return c.json({ recovery });
});
claims.post('/guarantees/:id/claim-recovery', async (c) => {
  const user = c.get('user'),
    db = c.env.DB,
    id = c.req.param('id');
  requirePermission(user, 'sensitive');
  const x = z
    .object({
      version: z.number().int().positive(),
      outcome: z.enum(['received', 'unpaid']),
      amountMinor: z.number().int().positive().max(1e12).nullable(),
      recordedOn: z.iso.date(),
      reference: z.string().trim().min(3).max(300),
    })
    .refine(
      (r) =>
        r.recordedOn <= today() &&
        (r.outcome === 'unpaid' ? r.amountMinor === null : r.amountMinor !== null),
      'יש לתעד מועד תקין וסכום שהתקבל אם התקבל תשלום',
    )
    .parse(await c.req.json());
  const g = await getGuarantee(db, id);
  if (!g) deny('ערבות לא נמצאה', 404);
  if (g.status !== 'claimed') deny('תיעוד השבה זמין בחילוט פתוח', 422);
  await db.batch(
    versionedStatements(db, 'requests', id, x.version, [
      db
        .prepare(
          'INSERT INTO claim_recovery(id,requestId,outcome,amountMinor,recordedOn,reference,actor) VALUES(?,?,?,?,?,?,?)',
        )
        .bind(
          crypto.randomUUID(),
          id,
          x.outcome,
          x.amountMinor,
          x.recordedOn,
          x.reference,
          user.id,
        ),
      db.prepare('UPDATE requests SET version=version+1 WHERE id=?').bind(id),
      eventStatement(db, {
        entityType: 'guarantee',
        entityId: id,
        actor: user.id,
        action: 'תיעוד השבת כספי חילוט',
        after: x,
        reason: x.reference,
      }),
    ]),
  );
  return c.json({ ok: true }, 201);
});
