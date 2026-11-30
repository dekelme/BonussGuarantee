import { Hono } from 'hono';
import { z } from 'zod';
import { eventStatement } from './db';
import { deny, pageNumber, requirePermission, type AppContext } from './http';
import { portfolio } from './portfolio';
export const alerts = new Hono<AppContext>();
alerts.post('/alerts/resolve', async (c) => {
  const u = c.get('user');
  requirePermission(u, 'write');
  const x = z
    .object({ id: z.string().min(1).max(200), reason: z.string().trim().min(3).max(500) })
    .parse(await c.req.json());
  if (x.id.startsWith('pending-payment:')) deny('ההתראה נסגרת עם תיעוד תשלום בכרטיס הערבות', 422);
  const alert = (await portfolio(c.env.DB)).alerts.find((a) => a.id === x.id);
  if (!alert) deny('ההתראה אינה פתוחה או שאינה קיימת. יש לרענן את הרשימה.', 409);
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO alert_resolutions(id,actor,reason,snapshotJson) VALUES(?,?,?,?)',
    ).bind(x.id, u.id, x.reason, JSON.stringify(alert)),
    eventStatement(c.env.DB, {
      entityType: 'alert',
      entityId: x.id,
      actor: u.id,
      action: 'טיפול בהתראה',
      before: alert,
      after: { status: 'resolved' },
      reason: x.reason,
    }),
  ]);
  return c.json({ ok: true });
});
alerts.get('/alerts/resolved', async (c) => {
  const page = pageNumber(c.req.query('page'));
  const rows = await c.env.DB.prepare(
    'SELECT r.id,r.reason,r.createdAt,r.snapshotJson,u.name actor FROM alert_resolutions r JOIN users u ON u.id=r.actor ORDER BY r.createdAt DESC,r.id LIMIT 50 OFFSET ?',
  )
    .bind((page - 1) * 50)
    .all();
  const count = await c.env.DB.prepare('SELECT COUNT(*) total FROM alert_resolutions').first<{
    total: number;
  }>();
  return c.json({ items: rows.results, page, total: count?.total ?? 0 });
});
