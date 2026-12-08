import type { RuntimeEnv } from './runtime-env';
import { requirePermission } from './http';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { can, companySchema, beneficiarySchema, type User } from '../shared/domain';
import { eventStatement, versionedStatements } from './db';
const fronterTerms = {
  limitMinor: z.number().int().nonnegative().default(0),
  annualRateBps: z.number().int().min(0).max(10000).default(0),
  documentFeeMinor: z.number().int().nonnegative().default(0),
};
export const directories = new Hono<{ Bindings: RuntimeEnv; Variables: { user: User } }>();
directories.get('/companies/registry-lookup', async (c) => {
  requirePermission(c.get('user'), 'write');
  const registration = companySchema.shape.registration.parse(c.req.query('registration'));
  const url = new URL('https://data.gov.il/api/3/action/datastore_search');
  url.search = new URLSearchParams({
    resource_id: 'f004176c-b85f-4542-8901-7b3176f9a054',
    filters: JSON.stringify({ 'מספר חברה': registration }),
    limit: '1',
  }).toString();
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(5000),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error('Registry request failed');
    const payload = z
      .object({
        success: z.literal(true),
        result: z.object({
          records: z.array(
            z.object({
              'מספר חברה': z.coerce.string(),
              'שם חברה': z.string(),
              'סטטוס חברה': z.string().nullish(),
            }),
          ),
        }),
      })
      .parse(await response.json());
    const match = payload.result.records.find((r) => r['מספר חברה'] === registration);
    return c.json(
      match
        ? { status: 'found', name: match['שם חברה'], companyStatus: match['סטטוס חברה'] }
        : { status: 'notFound' },
    );
  } catch {
    return c.json({ status: 'unavailable' });
  }
});
for (const kind of ['companies', 'beneficiaries'] as const) {
  directories.post(`/${kind}/:id`, async (c) => {
    if (!can(c.get('user').role, 'write'))
      throw new HTTPException(403, { message: 'אין הרשאת עריכה' });
    const id = c.req.param('id'),
      raw = await c.req.json(),
      meta = z
        .object({
          version: z.number().int().positive(),
          active: z.boolean(),
          reason: z.string().min(3).max(2000),
        })
        .parse(raw);
    const input = (kind === 'companies' ? companySchema : beneficiarySchema).parse(raw);
    const before = await c.env.DB.prepare(`SELECT * FROM ${kind} WHERE id=?`).bind(id).first();
    if (!before) throw new HTTPException(404, { message: 'הרשומה לא נמצאה' });
    if (kind === 'companies' && 'parentId' in input && input.parentId) {
      const cycle = await c.env.DB.prepare(
        'WITH RECURSIVE ancestors(id,parentId) AS (SELECT id,parentId FROM companies WHERE id=? UNION SELECT c.id,c.parentId FROM companies c JOIN ancestors a ON c.id=a.parentId) SELECT 1 FROM ancestors WHERE id=?',
      )
        .bind(input.parentId, id)
        .first();
      if (input.parentId === id || cycle)
        throw new HTTPException(422, { message: 'שיוך חברת האם יוצר מעגל בהיררכיית החברות' });
    }
    const entries = Object.entries(input);
    await c.env.DB.batch(
      versionedStatements(c.env.DB, kind, id, meta.version, [
        c.env.DB.prepare(
          `UPDATE ${kind} SET ${entries.map(([key]) => `${key}=?`).join(',')},active=?,version=version+1 WHERE id=?`,
        ).bind(...entries.map(([, value]) => value), meta.active ? 1 : 0, id),
        eventStatement(c.env.DB, {
          entityType: kind === 'companies' ? 'company' : 'beneficiary',
          entityId: id,
          actor: c.get('user').id,
          action: 'עדכון פרטי מאגר',
          before,
          after: { ...input, active: meta.active },
          reason: meta.reason,
        }),
      ]),
    );
    return c.json({ ok: true });
  });
}
directories.post('/fronters', async (c) => {
  if (!can(c.get('user').role, 'sensitive'))
    throw new HTTPException(403, { message: 'ניהול פרונטרים דורש מנהל עסקי או מנהל מערכת' });
  const input = z
      .object({ name: z.string().trim().min(2).max(200), ...fronterTerms })
      .parse(await c.req.json()),
    id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO fronters(id,name,limitMinor,annualRateBps,documentFeeMinor) VALUES(?,?,?,?,?)',
    ).bind(id, input.name, input.limitMinor, input.annualRateBps, input.documentFeeMinor),
    eventStatement(c.env.DB, {
      entityType: 'fronter',
      entityId: id,
      actor: c.get('user').id,
      action: 'הקמת פרונטר',
      after: input,
      reason: 'עדכון רשימת פרונטרים',
    }),
  ]);
  return c.json({ id }, 201);
});

directories.post('/fronters/:id', async (c) => {
  requirePermission(c.get('user'), 'sensitive');
  const x = z
    .object({
      name: z.string().trim().min(2).max(200),
      ...fronterTerms,
      active: z.boolean(),
      version: z.number().int().positive(),
      reason: z.string().trim().min(3).max(2000),
    })
    .parse(await c.req.json());
  const id = c.req.param('id');
  const before = await c.env.DB.prepare('SELECT * FROM fronters WHERE id=?').bind(id).first();
  if (!before) throw new HTTPException(404, { message: 'הפרונטר לא נמצא' });
  await c.env.DB.batch(
    versionedStatements(c.env.DB, 'fronters', id, x.version, [
      c.env.DB.prepare(
        'UPDATE fronters SET name=?,limitMinor=?,annualRateBps=?,documentFeeMinor=?,active=?,version=version+1 WHERE id=?',
      ).bind(x.name, x.limitMinor, x.annualRateBps, x.documentFeeMinor, x.active ? 1 : 0, id),
      eventStatement(c.env.DB, {
        entityType: 'fronter',
        entityId: id,
        actor: c.get('user').id,
        action: 'עדכון פרונטר',
        before,
        after: x,
        reason: x.reason,
      }),
    ]),
  );
  return c.json({ ok: true });
});

directories.post('/companies', async (c) => {
  const u = c.get('user');
  requirePermission(u, 'write');
  const x = companySchema.parse(await c.req.json());
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO companies(id,name,registration,groupName,parentId,industry) VALUES(?,?,?,?,?,?)',
    ).bind(id, x.name, x.registration, x.groupName, x.parentId, x.industry),
    eventStatement(c.env.DB, {
      entityType: 'company',
      entityId: id,
      actor: u.id,
      action: 'הקמת חברה',
      after: x,
      reason: 'הקמת חברה',
    }),
  ]);
  return c.json({ id }, 201);
});
directories.post('/beneficiaries', async (c) => {
  const u = c.get('user');
  requirePermission(u, 'write');
  const x = beneficiarySchema.parse(await c.req.json());
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO beneficiaries(id,name,kind,registration,address) VALUES(?,?,?,?,?)',
    ).bind(id, x.name, x.kind, x.registration, x.address),
    eventStatement(c.env.DB, {
      entityType: 'beneficiary',
      entityId: id,
      actor: u.id,
      action: 'הקמת מוטב',
      after: x,
      reason: 'הקמת מוטב',
    }),
  ]);
  return c.json({ id }, 201);
});
