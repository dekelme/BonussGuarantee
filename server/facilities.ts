import { requirePermission, pageNumber, deny } from './http';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { can, facilitySchema, safeUrl, type User } from '../shared/domain';
import {
  eventStatement,
  getEvents,
  getFacility,
  getFacilities,
  getDocuments,
  versionedStatements,
  guaranteeSelect,
  mapGuarantee,
} from './db';
import { pricingRuleSchema } from '../shared/pricing';
import { summarize } from './portfolio';
import { facilitySearch } from './facility-search';
export const facilities = new Hono<{ Bindings: Env; Variables: { user: User } }>();
const updateSchema = facilitySchema.safeExtend({
  version: z.number().int().positive(),
  status: z.enum(['draft', 'active', 'renewal', 'expired', 'cancelled']),
  insuredMinor: z.number().int().min(0),
  underwritingNotes: z.string().max(4000),
  reason: z.string().min(3).max(2000),
});
facilities.post('/', async (c) => {
  const u = c.get('user');
  requirePermission(u, 'sensitive');
  const x = facilitySchema.parse(await c.req.json());
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO facilities(id,name,companyId,limitMinor,expiresOn,minMinor,maxMinor,maxDays,allowedTypes,annualRateBps,minFeeMinor,documentFeeMinor,vatBps,committeeRequired) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    ).bind(
      id,
      x.name,
      x.companyId,
      x.limitMinor,
      x.expiresOn,
      x.minMinor,
      x.maxMinor,
      x.maxDays,
      JSON.stringify(x.allowedTypes),
      x.annualRateBps,
      x.minFeeMinor,
      x.documentFeeMinor,
      x.vatBps,
      x.committeeRequired,
    ),
    ...[...new Set([x.companyId, ...x.companyIds])].map((companyId) =>
      c.env.DB.prepare('INSERT INTO facility_companies(facilityId,companyId) VALUES(?,?)').bind(
        id,
        companyId,
      ),
    ),
    eventStatement(c.env.DB, {
      entityType: 'facility',
      entityId: id,
      actor: u.id,
      action: 'הקמת מסגרת',
      after: x,
      reason: 'הקמת מסגרת מאושרת',
    }),
  ]);
  return c.json({ id }, 201);
});
facilities.get('/', async (c) => {
  const query = facilitySearch(c.req.query());
  const exporting = c.req.query('export') === 'true';
  if (exporting) requirePermission(c.get('user'), 'export');
  const page = pageNumber(c.req.query('page'));
  const count = await c.env.DB.prepare(
    'SELECT COUNT(*) total FROM facility_balances f JOIN companies c ON c.id=f.companyId' +
      query.where,
  )
    .bind(...query.bindings)
    .first<{ total: number }>();
  if (exporting && (count?.total ?? 0) > 10000) deny('יש לצמצם את הדוח לפחות מ־10,001 מסגרות', 422);
  const items = await getFacilities(c.env.DB, undefined, {
    ...query,
    limit: exporting ? 10000 : 20,
    offset: exporting ? 0 : (page - 1) * 20,
  });
  if (exporting)
    await eventStatement(c.env.DB, {
      entityType: 'export',
      entityId: crypto.randomUUID(),
      actor: c.get('user').id,
      action: 'ייצוא ניצולי מסגרות',
      after: { filters: query.view, count: items.length },
      reason: 'ייצוא Excel',
    }).run();
  return c.json({ items, total: count?.total ?? 0, pageSize: 20 });
});
facilities.get('/:id', async (c) => {
  const id = c.req.param('id'),
    facility = await getFacility(c.env.DB, id);
  if (!facility) throw new HTTPException(404, { message: 'מסגרת לא נמצאה' });
  const [collateral, approvals, documents, events, guarantees] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM facility_collateral WHERE facilityId=? ORDER BY createdAt DESC')
      .bind(id)
      .all(),
    c.env.DB.prepare('SELECT * FROM facility_approvals WHERE facilityId=? ORDER BY createdAt DESC')
      .bind(id)
      .all(),
    getDocuments(c.env.DB, 'facility', id),
    getEvents(c.env.DB, id),
    c.env.DB.prepare(guaranteeSelect + ' WHERE r.facilityId=? ORDER BY r.createdAt DESC,r.id')
      .bind(id)
      .all<Parameters<typeof mapGuarantee>[0]>(),
  ]);
  return c.json({
    facility,
    collateral: collateral.results,
    approvals: approvals.results,
    documents,
    events,
    guarantees: guarantees.results.slice(0, 50).map(mapGuarantee),
    analytics: summarize(guarantees.results.map(mapGuarantee), [facility]),
  });
});
facilities.use('/*', async (c, next) => {
  if (!can(c.get('user').role, 'sensitive'))
    throw new HTTPException(403, { message: 'נדרשת הרשאת מנהל עסקי לעדכון מסגרת' });
  await next();
});
facilities.post('/:id', async (c) => {
  const x = updateSchema.parse(await c.req.json()),
    id = c.req.param('id');
  const before = await getFacility(c.env.DB, id);
  if (!before) throw new HTTPException(404, { message: 'מסגרת לא נמצאה' });
  await c.env.DB.batch(
    versionedStatements(c.env.DB, 'facilities', id, x.version, [
      c.env.DB.prepare(
        `UPDATE facilities SET name=?,companyId=?,limitMinor=?,expiresOn=?,minMinor=?,maxMinor=?,maxDays=?,allowedTypes=?,annualRateBps=?,minFeeMinor=?,documentFeeMinor=?,vatBps=?,status=?,insuredMinor=?,underwritingNotes=?,committeeRequired=?,version=version+1 WHERE id=?`,
      ).bind(
        x.name,
        x.companyId,
        x.limitMinor,
        x.expiresOn,
        x.minMinor,
        x.maxMinor,
        x.maxDays,
        JSON.stringify(x.allowedTypes),
        x.annualRateBps,
        x.minFeeMinor,
        x.documentFeeMinor,
        x.vatBps,
        x.status,
        x.insuredMinor,
        x.underwritingNotes,
        x.committeeRequired,
        id,
      ),
      c.env.DB.prepare('DELETE FROM facility_companies WHERE facilityId=?').bind(id),
      ...[...new Set([x.companyId, ...x.companyIds])].map((companyId) =>
        c.env.DB.prepare('INSERT INTO facility_companies(facilityId,companyId) VALUES(?,?)').bind(
          id,
          companyId,
        ),
      ),
      eventStatement(c.env.DB, {
        entityType: 'facility',
        entityId: id,
        actor: c.get('user').id,
        action: 'עדכון תנאי מסגרת',
        before,
        after: x,
        reason: x.reason,
      }),
    ]),
  );
  return c.json({ ok: true });
});
facilities.post('/:id/pricing', async (c) => {
  const x = z
    .object({
      version: z.number().int(),
      reason: z.string().min(3).max(2000),
      rules: z.array(pricingRuleSchema).max(50),
      basis: z.union([z.literal(365), z.literal(366)]),
      utilizationTiming: z.enum(['before', 'after']),
    })
    .parse(await c.req.json());
  if (new Set(x.rules.map((r) => r.id)).size !== x.rules.length)
    throw new HTTPException(422, { message: 'מזהי כללים חייבים להיות ייחודיים' });
  const id = c.req.param('id'),
    before = await getFacility(c.env.DB, id);
  if (!before) throw new HTTPException(404, { message: 'מסגרת לא נמצאה' });
  await c.env.DB.batch(
    versionedStatements(c.env.DB, 'facilities', id, x.version, [
      c.env.DB.prepare(
        'UPDATE facilities SET pricingRules=?,pricingBasis=?,utilizationTiming=?,version=version+1 WHERE id=?',
      ).bind(JSON.stringify(x.rules), x.basis, x.utilizationTiming, id),
      eventStatement(c.env.DB, {
        entityType: 'facility',
        entityId: id,
        actor: c.get('user').id,
        action: 'עדכון כללי תמחור',
        before: {
          rules: before.pricingRules,
          basis: before.pricingBasis,
          utilizationTiming: before.utilizationTiming,
        },
        after: x,
        reason: x.reason,
      }),
    ]),
  );
  return c.json({ ok: true });
});
facilities.post('/:id/collateral', async (c) => {
  const x = z
    .object({
      kind: z.string().min(1).max(100),
      description: z.string().min(1).max(1000),
      amountMinor: z.number().int().min(0),
      percentageBps: z.number().int().min(0).max(10000),
      expiresOn: z.iso.date(),
      url: safeUrl,
      notes: z.string().max(2000),
      reason: z.string().min(3).max(1000),
    })
    .parse(await c.req.json());
  const id = crypto.randomUUID(),
    facilityId = c.req.param('id'),
    actor = c.get('user').id;
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO facility_collateral(id,facilityId,kind,description,amountMinor,percentageBps,expiresOn,url,notes,actor) VALUES(?,?,?,?,?,?,?,?,?,?)',
    ).bind(
      id,
      facilityId,
      x.kind,
      x.description,
      x.amountMinor,
      x.percentageBps,
      x.expiresOn,
      x.url,
      x.notes,
      actor,
    ),
    eventStatement(c.env.DB, {
      entityType: 'facility',
      entityId: facilityId,
      actor,
      action: 'הוספת בטוחה',
      after: { id, ...x },
      reason: x.reason,
    }),
  ]);
  return c.json({ id }, 201);
});
facilities.post('/:id/approvals', async (c) => {
  const x = z
    .object({
      approver: z.string().min(1).max(200),
      approvedOn: z.iso.date(),
      limitMinor: z.number().int().positive(),
      expiresOn: z.iso.date(),
      restrictions: z.string().max(3000),
      url: safeUrl,
      reason: z.string().min(3).max(1000),
    })
    .refine((x) => x.expiresOn >= x.approvedOn, { message: 'תוקף האישור קודם למועד האישור' })
    .parse(await c.req.json());
  const id = crypto.randomUUID(),
    facilityId = c.req.param('id'),
    actor = c.get('user').id;
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO facility_approvals(id,facilityId,approver,approvedOn,limitMinor,expiresOn,restrictions,url,actor) VALUES(?,?,?,?,?,?,?,?,?)',
    ).bind(
      id,
      facilityId,
      x.approver,
      x.approvedOn,
      x.limitMinor,
      x.expiresOn,
      x.restrictions,
      x.url,
      actor,
    ),
    eventStatement(c.env.DB, {
      entityType: 'facility',
      entityId: facilityId,
      actor,
      action: 'קליטת אישור ועדה',
      after: { id, ...x },
      reason: x.reason,
    }),
    c.env.DB.prepare('UPDATE facilities SET version=version+1 WHERE id=?').bind(facilityId),
  ]);
  return c.json({ id }, 201);
});
