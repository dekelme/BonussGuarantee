import { Hono } from 'hono';
import { z } from 'zod';
import { eventStatement, guardedStatements } from './db';
import { deny, requirePermission, type AppContext } from './http';

export const industrySectorRoutes = new Hono<AppContext>();
industrySectorRoutes.get('/industry-sectors', async (c) => {
  requirePermission(c.get('user'), 'sensitive');
  const rows = await c.env.DB.prepare(
    'SELECT name,active,version FROM industry_sectors ORDER BY rowid',
  ).all();
  return c.json(rows.results);
});
industrySectorRoutes.post('/industry-sectors', async (c) => {
  requirePermission(c.get('user'), 'sensitive');
  const x = z
    .object({
      name: z.string().trim().min(1).max(200),
      active: z.boolean(),
      version: z.number().int().positive().nullable(),
      reason: z.string().trim().min(3).max(2000),
    })
    .parse(await c.req.json());
  const before = await c.env.DB.prepare(
    'SELECT name,active,version FROM industry_sectors WHERE name=?',
  )
    .bind(x.name)
    .first<{ name: string; active: number; version: number }>();
  if ((before?.version ?? null) !== x.version) deny('הרשימה השתנתה. יש לרענן.', 409);
  if (!before && !x.active) deny('יש להוסיף ענף חדש כפעיל', 422);
  if (before && !x.active) {
    const count = await c.env.DB.prepare(
      'SELECT COUNT(*) n FROM industry_sectors WHERE active=1',
    ).first<{ n: number }>();
    if (before.active && (count?.n ?? 0) <= 1) deny('נדרש לפחות ענף פעיל אחד', 422);
  }
  const sql = before
    ? 'UPDATE industry_sectors SET active=?,version=version+1 WHERE name=?'
    : 'INSERT INTO industry_sectors(active,name) VALUES(?,?)';
  await c.env.DB.batch(
    guardedStatements(
      c.env.DB,
      before
        ? 'SELECT 1 FROM industry_sectors WHERE name=? AND version=? AND (?=1 OR active=0 OR (SELECT COUNT(*) FROM industry_sectors WHERE active=1)>1)'
        : 'SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM industry_sectors WHERE name=?)',
      before ? [x.name, before.version, x.active ? 1 : 0] : [x.name],
      [
        c.env.DB.prepare(sql).bind(x.active ? 1 : 0, x.name),
        eventStatement(c.env.DB, {
          entityType: 'settings',
          entityId: 'industry-sectors',
          actor: c.get('user').id,
          action: 'עדכון ענף משק',
          before,
          after: { name: x.name, active: x.active },
          reason: x.reason,
        }),
      ],
    ),
  );
  return c.json({ ok: true });
});
