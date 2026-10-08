import { Hono } from 'hono';
import { z } from 'zod';
import type { AuditEvent } from '../shared/domain';
import { pageNumber, requirePermission, type AppContext } from './http';

export const history = new Hono<AppContext>();
history.get('/history', async (c) => {
  const page = pageNumber(c.req.query('page')),
    entityId = c.req.query('entityId'),
    type = c.req.query('entityType');
  const filters: string[] = [],
    bindings: string[] = [];
  if (entityId && type) {
    z.enum(['facility', 'guarantee']).parse(type);
    filters.push('e.entityId=? AND e.entityType=?');
    bindings.push(entityId, type);
  } else requirePermission(c.get('user'), 'audit');
  const search = (c.req.query('search') ?? '').slice(0, 200);
  if (search) {
    filters.push('(e.action LIKE ? OR e.reason LIKE ? OR u.name LIKE ?)');
    bindings.push(...Array<string>(3).fill(`%${search}%`));
  }
  const from =
    ' FROM events e JOIN users u ON u.id=e.actor' +
    (filters.length ? ' WHERE ' + filters.join(' AND ') : '');
  const [rows, count] = await Promise.all([
    c.env.DB.prepare(
      'SELECT e.*,u.name actor' + from + ' ORDER BY e.createdAt DESC,e.id DESC LIMIT 50 OFFSET ?',
    )
      .bind(...bindings, (page - 1) * 50)
      .all<AuditEvent>(),
    c.env.DB.prepare('SELECT COUNT(*) total' + from)
      .bind(...bindings)
      .first<{ total: number }>(),
  ]);
  return c.json({ items: rows.results, total: count?.total ?? 0, page });
});
