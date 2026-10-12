import { Hono } from 'hono';
import { z } from 'zod';
import { safeUrl } from '../shared/domain';
import { eventStatement } from './db';
import { deny, requirePermission, type AppContext } from './http';
export const documents = new Hono<AppContext>();
documents.post('/documents', async (c) => {
  const u = c.get('user');
  requirePermission(u, 'write');
  const x = z
    .object({
      entityId: z.string(),
      entityType: z.enum(['guarantee', 'facility', 'amendment']),
      name: z.string().min(1).max(200),
      kind: z.string().min(1).max(100),
      url: safeUrl.refine((v) => !!v),
      version: z.number().int().positive(),
      notes: z.string().trim().max(2000).default(''),
    })
    .parse(await c.req.json());
  const exists = await c.env.DB.prepare(
    `SELECT id FROM ${x.entityType === 'facility' ? 'facilities' : x.entityType === 'amendment' ? 'guarantee_amendments' : 'requests'} WHERE id=?`,
  )
    .bind(x.entityId)
    .first();
  if (!exists) deny('הרשומה לא נמצאה', 404);
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO documents(id,entityType,entityId,name,kind,url,version,actor,notes) VALUES(?,?,?,?,?,?,?,?,?)',
    ).bind(id, x.entityType, x.entityId, x.name, x.kind, x.url, x.version, u.id, x.notes),
    eventStatement(c.env.DB, {
      entityType: x.entityType,
      entityId: x.entityId,
      actor: u.id,
      action: 'קישור מסמך',
      after: x,
      reason: 'הוספת גרסת מסמך',
    }),
  ]);
  return c.json({ id }, 201);
});
