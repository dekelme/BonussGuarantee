import type { RuntimeEnv } from './runtime-env';
import { requirePermission, pageNumber, deny } from './http';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { can, facilitySchema, safeUrl, today, type User } from '../shared/domain';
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
import { discountBpsSchema, pricingRuleSchema } from '../shared/pricing';
import { summarize } from './portfolio';
import { facilitySearch } from './facility-search';
import { facilityStatusSchema } from '../shared/facility-status';
import { getVatBps } from './vat';
export const facilities = new Hono<{ Bindings: RuntimeEnv; Variables: { user: User } }>();
const updateSchema = facilitySchema.safeExtend({
  version: z.number().int().positive(),
  status: facilityStatusSchema,
  insuredMinor: z.number().int().min(0),
  underwritingNotes: z.string().max(4000),
  reason: z.string().min(3).max(2000),
});
facilities.post('/', async (c) => {
  const u = c.get('user');
  requirePermission(u, 'write');
  const x = {
    ...facilitySchema
      .safeExtend({
        agentEligibility: z
          .object({
            agentId: z.string().min(1),
            startsOn: z.iso.date(),
            endsOn: z.iso.date(),
          })
          .refine((a) => a.startsOn <= a.endsOn, 'סיום הזכאות חייב להיות אחרי תחילתה')
          .optional(),
      })
      .parse(await c.req.json()),
    vatBps: await getVatBps(c.env.DB),
  };
  if (
    x.agentEligibility &&
    !(await c.env.DB.prepare('SELECT id FROM agents WHERE id=? AND active=1')
      .bind(x.agentEligibility.agentId)
      .first())
  )
    deny('יש לבחור סוכן פעיל', 422);
  const startsOn = x.startsOn ?? today();
  const backdated = startsOn < today();
  if (backdated && x.startApprovalReason.trim().length < 3)
    deny('נדרש נימוק לפתיחת מסגרת בדיעבד', 422);
  const approved = !backdated || can(u.role, 'sensitive');
  const id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO facilities(id,name,companyId,limitMinor,expiresOn,minMinor,maxMinor,maxDays,allowedTypes,annualRateBps,minFeeMinor,documentFeeMinor,minDocumentFeeMinor,vatBps,committeeRequired,startsOn,status,startApprovedBy,startApprovalReason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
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
      x.minDocumentFeeMinor,
      x.vatBps,
      x.committeeRequired,
      startsOn,
      approved ? 'active' : 'draft',
      backdated && approved ? u.id : null,
      x.startApprovalReason,
    ),
    ...[...new Set([x.companyId, ...x.companyIds])].map((companyId) =>
      c.env.DB.prepare('INSERT INTO facility_companies(facilityId,companyId) VALUES(?,?)').bind(
        id,
        companyId,
      ),
    ),
    ...(x.agentEligibility
      ? [
          c.env.DB.prepare(
            'INSERT INTO facility_agent_eligibility(facilityId,agentId,startsOn,endsOn) VALUES(?,?,?,?)',
          ).bind(
            id,
            x.agentEligibility.agentId,
            x.agentEligibility.startsOn,
            x.agentEligibility.endsOn,
          ),
        ]
      : []),
    eventStatement(c.env.DB, {
      entityType: 'facility',
      entityId: id,
      actor: u.id,
      action: 'הקמת מסגרת',
      after: x,
      reason: approved ? 'הקמת מסגרת' : 'מסגרת בדיעבד ממתינה לאישור מנהל',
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
  const [collateral, approvals, documents, events, guarantees, agentEligibility] =
    await Promise.all([
      c.env.DB.prepare(
        'SELECT * FROM facility_collateral WHERE facilityId=? ORDER BY createdAt DESC',
      )
        .bind(id)
        .all(),
      c.env.DB.prepare(
        'SELECT * FROM facility_approvals WHERE facilityId=? ORDER BY createdAt DESC',
      )
        .bind(id)
        .all(),
      getDocuments(c.env.DB, 'facility', id),
      getEvents(c.env.DB, id),
      c.env.DB.prepare(guaranteeSelect + ' WHERE r.facilityId=? ORDER BY r.createdAt DESC,r.id')
        .bind(id)
        .all<Parameters<typeof mapGuarantee>[0]>(),
      c.env.DB.prepare(
        'SELECT e.*,a.name FROM facility_agent_eligibility e JOIN agents a ON a.id=e.agentId WHERE facilityId=?',
      )
        .bind(id)
        .first(),
    ]);
  return c.json({
    facility,
    agentEligibility,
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
  const x = { ...updateSchema.parse(await c.req.json()), vatBps: await getVatBps(c.env.DB) },
    id = c.req.param('id');
  const before = await getFacility(c.env.DB, id);
  if (!before) throw new HTTPException(404, { message: 'מסגרת לא נמצאה' });
  if (before.maxDocumentFeeMinor != null && x.minDocumentFeeMinor > before.maxDocumentFeeMinor)
    deny('עמלת המינימום למסמכים אינה יכולה לעלות על העמלה המרבית שהוגדרה', 422);
  if (x.status === 'cancelled' && before.activeMinor + before.reservedMinor > 0)
    deny(
      'לא ניתן לבטל מסגרת שיש בה ערבויות קיימות או שריון. לסגירה להנפקות חדשות יש לבחור Run-Off.',
      422,
    );
  const startsOn = x.startsOn ?? before.startsOn ?? null;
  if (
    startsOn &&
    startsOn < today() &&
    startsOn !== before.startsOn &&
    x.startApprovalReason.trim().length < 3
  )
    deny('נדרש נימוק לשינוי תחילת מסגרת בדיעבד', 422);
  await c.env.DB.batch(
    versionedStatements(c.env.DB, 'facilities', id, x.version, [
      c.env.DB.prepare(
        `UPDATE facilities SET name=?,companyId=?,limitMinor=?,expiresOn=?,minMinor=?,maxMinor=?,maxDays=?,allowedTypes=?,annualRateBps=?,minFeeMinor=?,documentFeeMinor=?,minDocumentFeeMinor=?,vatBps=?,status=?,insuredMinor=?,underwritingNotes=?,committeeRequired=?,startsOn=?,startApprovedBy=?,startApprovalReason=?,version=version+1 WHERE id=?`,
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
        x.minDocumentFeeMinor,
        x.vatBps,
        x.status,
        x.insuredMinor,
        x.underwritingNotes,
        x.committeeRequired,
        startsOn,
        startsOn && startsOn < today() ? c.get('user').id : null,
        x.startApprovalReason,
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
      basis: z.union([z.literal(360), z.literal(365), z.literal(366)]),
      documentFeeTiers: z
        .array(
          z.object({
            upToMinor: z.number().int().positive().nullable(),
            rateBps: z.number().int().min(0).max(10000),
          }),
        )
        .max(20)
        .optional(),
      maxDocumentFeeMinor: z
        .number()
        .int()
        .nonnegative()
        .max(1_000_000_000_000)
        .nullable()
        .optional(),
      utilizationTiming: z.enum(['before', 'after']),
      extensionGuaranteeDiscountBps: discountBpsSchema.optional(),
      extensionDocumentDiscountBps: discountBpsSchema.optional(),
    })
    .parse(await c.req.json());
  if (new Set(x.rules.map((r) => r.id)).size !== x.rules.length)
    throw new HTTPException(422, { message: 'מזהי כללים חייבים להיות ייחודיים' });
  const id = c.req.param('id'),
    before = await getFacility(c.env.DB, id);
  if (!before) throw new HTTPException(404, { message: 'מסגרת לא נמצאה' });
  const tiers = x.documentFeeTiers ?? before.documentFeeTiers ?? [];
  const maxDocumentFeeMinor =
    x.maxDocumentFeeMinor === undefined
      ? (before.maxDocumentFeeMinor ?? null)
      : x.maxDocumentFeeMinor;
  if (maxDocumentFeeMinor !== null && maxDocumentFeeMinor < (before.minDocumentFeeMinor ?? 0))
    deny('עמלת המסמכים המרבית אינה יכולה להיות נמוכה מעמלת המינימום', 422);
  const extensionGuaranteeDiscountBps =
    x.extensionGuaranteeDiscountBps ?? before.extensionGuaranteeDiscountBps ?? 0;
  const extensionDocumentDiscountBps =
    x.extensionDocumentDiscountBps ?? before.extensionDocumentDiscountBps ?? 0;
  if (x.basis !== before.pricingBasis) requirePermission(c.get('user'), 'admin');
  if (
    tiers.some((t, i) =>
      t.upToMinor === null
        ? i !== tiers.length - 1
        : i > 0 && (tiers[i - 1].upToMinor === null || t.upToMinor <= tiers[i - 1].upToMinor!),
    ) ||
    (tiers.length && tiers.at(-1)!.upToMinor !== null)
  )
    deny('מדרגות מסמכים חייבות לעלות ולסיים במדרגה ללא תקרה', 422);
  await c.env.DB.batch(
    versionedStatements(c.env.DB, 'facilities', id, x.version, [
      c.env.DB.prepare(
        'UPDATE facilities SET pricingRules=?,dayBasis=?,documentFeeTiers=?,utilizationTiming=?,maxDocumentFeeMinor=?,extensionGuaranteeDiscountBps=?,extensionDocumentDiscountBps=?,version=version+1 WHERE id=?',
      ).bind(
        JSON.stringify(x.rules),
        x.basis,
        JSON.stringify(tiers),
        x.utilizationTiming,
        maxDocumentFeeMinor,
        extensionGuaranteeDiscountBps,
        extensionDocumentDiscountBps,
        id,
      ),
      eventStatement(c.env.DB, {
        entityType: 'facility',
        entityId: id,
        actor: c.get('user').id,
        action: 'עדכון כללי תמחור',
        before: {
          rules: before.pricingRules,
          basis: before.pricingBasis,
          documentFeeTiers: before.documentFeeTiers,
          maxDocumentFeeMinor: before.maxDocumentFeeMinor,
          utilizationTiming: before.utilizationTiming,
          extensionGuaranteeDiscountBps: before.extensionGuaranteeDiscountBps,
          extensionDocumentDiscountBps: before.extensionDocumentDiscountBps,
        },
        after: { ...x, extensionGuaranteeDiscountBps, extensionDocumentDiscountBps },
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
