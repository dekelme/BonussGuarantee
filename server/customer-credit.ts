import type { Database } from './runtime-env';
import { Hono } from 'hono';
import { z } from 'zod';
import { deny, requirePermission, type AppContext } from './http';
import { eventStatement, getGuarantee, versionedStatements } from './db';

export const customerCredit = new Hono<AppContext>();
export async function creditSummary(db: Database, facilityId: string, requestId: string) {
  return (await db
    .prepare(
      'SELECT COALESCE(SUM(m.amountMinor),0) balanceMinor, COALESCE(SUM(CASE WHEN m.requestId=? AND (m.amountMinor<0 OR m.reversalOf IS NOT NULL) THEN -m.amountMinor ELSE 0 END),0) appliedMinor FROM customer_credit_movements m JOIN requests r ON r.id=m.requestId WHERE r.facilityId=?',
    )
    .bind(requestId, facilityId)
    .first<{ balanceMinor: number; appliedMinor: number }>())!;
}
export function reverseCreditOnCancellation(
  db: Database,
  requestId: string,
  actor: string,
  reason: string,
) {
  return db
    .prepare(
      `INSERT INTO customer_credit_movements(id,companyId,requestId,reversalOf,amountMinor,reference,actor)
    SELECT 'cancel:'||m.id,m.companyId,m.requestId,m.id,-m.amountMinor,?,?
    FROM customer_credit_movements m WHERE m.requestId=? AND m.amountMinor<0
    AND NOT EXISTS(SELECT 1 FROM customer_credit_movements reversal WHERE reversal.reversalOf=m.id)`,
    )
    .bind(reason, actor, requestId);
}
customerCredit.get('/guarantees/:id/customer-credit', async (c) => {
  const g = await getGuarantee(c.env.DB, c.req.param('id'));
  if (!g) deny('הערבות לא נמצאה', 404);
  return c.json(await creditSummary(c.env.DB, g.facilityId, g.id));
});
customerCredit.post('/guarantees/:id/customer-credit', async (c) => {
  const user = c.get('user');
  requirePermission(user, 'sensitive');
  const x = z
    .object({
      version: z.number().int().positive(),
      amountMinor: z.number().int().positive().max(1e12),
      reference: z.string().trim().min(3).max(300),
    })
    .parse(await c.req.json());
  const db = c.env.DB,
    g = await getGuarantee(db, c.req.param('id'));
  if (!g) deny('הערבות לא נמצאה', 404);
  if (g.status !== 'payment') deny('קיזוז זמין בבקשה שממתינה לתשלום', 422);
  const movementId = crypto.randomUUID();
  await db.batch(
    versionedStatements(db, 'requests', g.id, x.version, [
      db
        .prepare(
          'INSERT INTO customer_credit_movements(id,companyId,requestId,amountMinor,reference,actor) VALUES(?,?,?,?,?,?)',
        )
        .bind(movementId, g.companyId, g.id, -x.amountMinor, x.reference, user.id),
      db.prepare('UPDATE requests SET version=version+1 WHERE id=?').bind(g.id),
      eventStatement(db, {
        entityType: 'guarantee',
        entityId: g.id,
        actor: user.id,
        action: 'קיזוז יתרת זכות לקוח',
        reason: x.reference,
        after: { ...x, movementId },
      }),
    ]),
  );
  return c.json({ ok: true }, 201);
});
