import { getWorkflowChecklist } from './workflow-checklist';
import { receivedDocumentSchema } from '../shared/received-document';
import { receivedDocumentStatements } from './received-document';
import { getReviewState, getReviewReadiness } from './reviews';
import { z } from 'zod';
import { Hono } from 'hono';
import {
  actionLabels,
  can,
  canReviewRecord,
  changeSchema,
  isIssuedGuaranteeStatus,
  nextStatus,
  price,
  requestSchema,
  today,
  validateFacility,
  withManualFee,
  type Facility,
} from '../shared/domain';
import { deny, requirePermission, pageNumber, type AppContext } from './http';
import {
  eventStatement,
  getEvents,
  getFacility,
  getDocuments,
  guardedStatements,
  versionedStatements,
  getGuarantee,
  guaranteeSelect,
  mapGuarantee,
} from './db';
import { guaranteeFilters } from './search';
import { calculateValuation, calculationStatement } from './indexation';
import { isReleaseAction, releaseEligibleOn } from '../shared/release';
import { getIssuanceReadiness } from './issuance';
import { creditClasses, isSelectableCreditClass } from '../shared/credit-conversion';
import { defaultAlertOn } from '../shared/development';
import { getVatBps } from './vat';
import { reverseCreditOnCancellation } from './customer-credit';
export const guarantees = new Hono<AppContext>();
guarantees.get('/request-form-draft', async (c) => {
  const user = c.get('user');
  requirePermission(user, 'write');
  const draft = await c.env.DB.prepare(
    'SELECT id,dataJson,revision FROM request_form_drafts WHERE userId=? AND closed=0 ORDER BY updatedAt DESC,rowid DESC LIMIT 1',
  )
    .bind(user.id)
    .first<{ id: string; dataJson: string; revision: number }>();
  return c.json({
    draft: draft
      ? { id: draft.id, data: JSON.parse(draft.dataJson), revision: draft.revision }
      : null,
  });
});
guarantees.post('/request-form-draft', async (c) => {
  const user = c.get('user');
  requirePermission(user, 'write');
  const x = z
    .object({
      id: z.uuid(),
      revision: z.number().int().nonnegative(),
      expectedRevision: z.number().int().nonnegative().optional(),
      data: z.record(z.string(), z.unknown()),
    })
    .parse(await c.req.json());
  const json = JSON.stringify(x.data);
  if (new TextEncoder().encode(json).length > 1450 * 1024) deny('טיוטת הטופס גדולה מדי', 422);
  const result = await c.env.DB.prepare(
    `INSERT INTO request_form_drafts(id,userId,dataJson,revision) VALUES(?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET dataJson=excluded.dataJson,revision=excluded.revision,updatedAt=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE request_form_drafts.userId=excluded.userId AND request_form_drafts.closed=0 AND request_form_drafts.revision<excluded.revision
    AND (? IS NULL OR request_form_drafts.revision=?)`,
  )
    .bind(x.id, user.id, json, x.revision, x.expectedRevision ?? null, x.expectedRevision ?? null)
    .run();
  if (!result.meta.changes)
    deny('הטיוטה עודכנה בחלון אחר או נסגרה. יש לרענן לפני המשך עריכה.', 409);
  return c.json({ ok: true, revision: x.revision });
});
guarantees.post('/request-form-draft/discard', async (c) => {
  const user = c.get('user');
  requirePermission(user, 'write');
  const { id } = z.object({ id: z.uuid() }).parse(await c.req.json());
  await c.env.DB.prepare(
    "UPDATE request_form_drafts SET closed=1,dataJson='{}' WHERE id=? AND userId=?",
  )
    .bind(id, user.id)
    .run();
  return c.json({ ok: true });
});
guarantees.get('/guarantees', async (c) => {
  const q = c.req.query();
  const page = pageNumber(q.page);
  const size = 12;
  const { where, bindings } = guaranteeFilters(q);
  const count = await c.env.DB.prepare(`SELECT COUNT(*) total FROM (${guaranteeSelect + where})`)
    .bind(...bindings)
    .first<{ total: number }>();
  const rows = await c.env.DB.prepare(
    guaranteeSelect + where + ' ORDER BY r.createdAt DESC,r.id LIMIT ? OFFSET ?',
  )
    .bind(...bindings, size, (page - 1) * size)
    .all<Parameters<typeof mapGuarantee>[0]>();
  return c.json({
    items: rows.results.map(mapGuarantee),
    total: count?.total ?? 0,
    page,
    pageSize: size,
  });
});
guarantees.get('/guarantees/counts', async (c) => {
  const rows = await c.env.DB.prepare(
    'SELECT status,COUNT(*) count FROM requests GROUP BY status',
  ).all<{ status: string; count: number }>();
  return c.json(Object.fromEntries(rows.results.map((r) => [r.status, r.count])));
});
guarantees.get('/guarantees/:id', async (c) => {
  const g = await getGuarantee(c.env.DB, c.req.param('id'));
  if (!g) deny('הערבות לא נמצאה', 404);
  const [reviews, events, documents] = await Promise.all([
    getReviewState(c.env.DB, g.id),
    getEvents(c.env.DB, g.id),
    getDocuments(c.env.DB, 'guarantee', g.id),
  ]);
  return c.json({
    guarantee: g,
    workflow: await getWorkflowChecklist(c.env.DB, g, reviews),
    reviews,
    events,
    documents,
  });
});
guarantees.post('/guarantees', async (c) => {
  const user = c.get('user');
  requirePermission(user, 'write');
  const raw = await c.req.json();
  const input = requestSchema.parse(raw);
  const receipt = receivedDocumentSchema.parse(raw.application);
  if (!input.industrySector) deny('יש לבחור ענף משק עיקרי', 422);
  if (input.creditClass && !isSelectableCreditClass(input.creditClass))
    deny('סיווג המרה לאשראי אינו תקין', 422);
  if (input.startsOn < today()) deny('תחילת תוקף ערבות חדשה אינה יכולה להיות בעבר', 422);
  if (
    input.industrySector &&
    !(await c.env.DB.prepare('SELECT 1 FROM industry_sectors WHERE name=? AND active=1')
      .bind(input.industrySector)
      .first())
  )
    deny('ענף משק לא תקין', 422);
  if (input.industrySector === 'אחר' && !input.industryOther.trim())
    deny('יש לפרט את ענף המשק האחר', 422);
  if (input.endsOn < today()) deny('תאריך סיום התוקף אינו יכול להיות בעבר', 422);
  const party = await c.env.DB.prepare(
    'SELECT c.groupName,c.version FROM companies c JOIN beneficiaries b ON b.id=? WHERE c.id=? AND c.active=1 AND b.active=1',
  )
    .bind(input.beneficiaryId, input.companyId)
    .first<{ groupName: string; version: number }>();
  if (!party) deny('החברה או המוטב אינם פעילים', 422);
  for (const beneficiaryId of input.additionalBeneficiaryIds ?? []) {
    if (
      !(await c.env.DB.prepare('SELECT 1 FROM beneficiaries WHERE id=? AND active=1')
        .bind(beneficiaryId)
        .first())
    )
      deny('מוטב נוסף אינו פעיל או לא נמצא', 422);
  }
  if (input.groupOverride) {
    requirePermission(user, 'sensitive');
    if (!input.groupOverrideReason) deny('נדרש נימוק לשינוי השיוך הקבוצתי בעסקה', 422);
  }
  const groupSnapshot = input.groupOverride ?? party.groupName;
  const guarantor = input.guarantorId
    ? await c.env.DB.prepare(
        'SELECT name,registration,version FROM companies WHERE id=? AND active=1',
      )
        .bind(input.guarantorId)
        .first<{ name: string; registration: string; version: number }>()
    : null;
  if (input.guarantorId && !guarantor) deny('החברה הערבה אינה פעילה או לא נמצאה', 422);
  if (
    input.fronterId &&
    !(await c.env.DB.prepare('SELECT 1 FROM fronters WHERE id=? AND active=1')
      .bind(input.fronterId)
      .first())
  )
    deny('הפרונטר אינו פעיל או לא נמצא', 422);
  const standalone = !input.facilityId;
  if (standalone && !input.standaloneTerms) deny('יש להגדיר תמחור לעסקה ללא מסגרת', 422);
  const requestedFacility = input.facilityId ? await getFacility(c.env.DB, input.facilityId) : null;
  const ownerId = input.ownerId ?? requestedFacility?.companyId ?? input.companyId;
  if (
    !(await c.env.DB.prepare('SELECT 1 FROM companies WHERE id=? AND active=1')
      .bind(ownerId)
      .first())
  )
    deny('בעל המסגרת אינו פעיל', 422);
  const standaloneId = crypto.randomUUID();
  const vatBps = await getVatBps(c.env.DB);
  const f = standalone
    ? {
        id: standaloneId,
        name: 'ללא מסגרת',
        companyId: ownerId,
        companyName: '',
        limitMinor: input.principalMinor,
        currency: 'ILS',
        expiresOn: input.endsOn,
        status: 'active',
        minMinor: 1,
        maxMinor: input.principalMinor,
        maxDays: 3650,
        allowedTypes: [input.type],
        ...input.standaloneTerms!,
        vatBps,
        pricingBasis: 360 as const,
        activeMinor: 0,
        reservedMinor: 0,
        availableMinor: input.principalMinor,
        exposureMinor: 0,
        companyIds: [input.companyId],
        version: 1,
        kind: 'standalone' as const,
        committee: null,
      }
    : requestedFacility;
  if (!f) deny('מסגרת לא נמצאה', 404);
  if (!standalone && f.kind === 'standalone') deny('אין להשתמש בעסקה מזדמנת כמסגרת', 422);
  if (!standalone && ownerId !== f.companyId) deny('המסגרת אינה שייכת ללקוח שנבחר', 422);
  input.ownerId = ownerId;
  input.facilityId = f.id;
  const checks = validateFacility(input, f);
  const capacityException =
    !!input.capacityExceptionAcknowledged &&
    !standalone &&
    checks.some((check) => check.id === 'capacity' && !check.pass);
  const failures = checks.filter((v) => !v.pass && !(v.id === 'capacity' && capacityException));
  if (failures.length) deny(failures.map((v) => v.label).join(' · '), 422);
  const id = crypto.randomUUID();
  const parts =
    input.initialIndexComponents ??
    (input.initialIndexBaseId ? [{ weightBps: 10000, baseValueId: input.initialIndexBaseId }] : []);
  const initialIndex = parts.length
    ? await calculateValuation(c.env.DB, id, input.principalMinor, parts)
    : null;
  if (
    initialIndex &&
    new Set(initialIndex.snapshot.map((part) => part.series)).size !== parts.length
  )
    deny('כל מדד יכול להופיע פעם אחת בלבד', 422);
  if (input.manualFee) requirePermission(user, 'sensitive');
  const receiptStatements = await receivedDocumentStatements(
    c.env.DB,
    id,
    user.id,
    'request',
    receipt,
  );
  const pricing = price(
    input.principalMinor,
    input.startsOn,
    input.endsOn,
    { ...f, vatBps },
    input.type,
    input.manualFee,
  );
  const standaloneStatements = standalone
    ? [
        c.env.DB.prepare(
          'INSERT INTO facilities(id,name,companyId,limitMinor,expiresOn,minMinor,maxMinor,maxDays,allowedTypes,annualRateBps,minFeeMinor,documentFeeMinor,minDocumentFeeMinor,vatBps,kind) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        ).bind(
          f.id,
          f.name,
          ownerId,
          f.limitMinor,
          f.expiresOn,
          1,
          f.maxMinor,
          3650,
          JSON.stringify(f.allowedTypes),
          f.annualRateBps,
          f.minFeeMinor,
          f.documentFeeMinor,
          f.minDocumentFeeMinor ?? 0,
          f.vatBps,
          'standalone',
        ),
        c.env.DB.prepare('INSERT INTO facility_companies(facilityId,companyId) VALUES(?,?)').bind(
          f.id,
          input.companyId,
        ),
      ]
    : [];
  await c.env.DB.batch([
    ...standaloneStatements,
    ...guardedStatements(
      c.env.DB,
      `SELECT 1 FROM facility_balances WHERE id=? AND version=? AND activeMinor=? AND reservedMinor=?
       AND EXISTS(SELECT 1 FROM companies WHERE id=? AND version=? AND active=1)
       AND EXISTS(SELECT 1 FROM companies WHERE id=? AND active=1)
       AND EXISTS(SELECT 1 FROM beneficiaries WHERE id=? AND active=1)
       AND NOT EXISTS(SELECT 1 FROM json_each(?) j LEFT JOIN beneficiaries b ON b.id=j.value WHERE b.id IS NULL OR b.active!=1)
       AND EXISTS(SELECT 1 FROM industry_sectors WHERE name=? AND active=1)
       AND (? IS NULL OR EXISTS(SELECT 1 FROM companies WHERE id=? AND version=? AND active=1))
       AND (? IS NULL OR EXISTS(SELECT 1 FROM fronters WHERE id=? AND active=1))
       AND (? IS NULL OR NOT EXISTS(SELECT 1 FROM request_form_drafts WHERE id=? AND (userId!=? OR closed!=0)))`,
      [
        f.id,
        f.version,
        f.activeMinor,
        f.reservedMinor,
        input.companyId,
        party.version,
        ownerId,
        input.beneficiaryId,
        JSON.stringify(input.additionalBeneficiaryIds ?? []),
        input.industrySector,
        input.guarantorId ?? null,
        input.guarantorId ?? null,
        guarantor?.version ?? null,
        input.fronterId,
        input.fronterId,
        input.formDraftId ?? null,
        input.formDraftId ?? null,
        user.id,
      ],
      [
        c.env.DB.prepare(
          `INSERT INTO requests(id,facilityId,companyId,beneficiaryId,fronterId,type,principalMinor,indexedMinor,startsOn,endsOn,releaseOn,claimDays,contractNumber,folderUrl,crmReference,notes,pricing,createdBy,status,ownerId,outsideCompanyAcknowledged,industrySector,industryOther,creditClass,additionalBeneficiaryIds,capacityException) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'approval',?,?,?,?,?,?,?)`,
        ).bind(
          id,
          input.facilityId,
          input.companyId,
          input.beneficiaryId,
          input.fronterId,
          input.type,
          input.principalMinor,
          initialIndex?.indexedMinor ?? input.principalMinor,
          input.startsOn,
          input.endsOn,
          input.releaseOn,
          input.claimDays,
          input.contractNumber,
          input.folderUrl,
          input.crmReference,
          input.notes,
          JSON.stringify(pricing),
          user.id,
          ownerId,
          input.outsideCompanyAcknowledged ? 1 : 0,
          input.industrySector,
          input.industryOther,
          input.creditClass,
          JSON.stringify(input.additionalBeneficiaryIds ?? []),
          capacityException ? 'requested' : 'none',
        ),
        ...(initialIndex
          ? [
              ...parts.map((part) =>
                c.env.DB.prepare(
                  'INSERT INTO index_components(id,requestId,weightBps,baseValueId) VALUES(?,?,?,?)',
                ).bind(crypto.randomUUID(), id, part.weightBps, part.baseValueId),
              ),
              calculationStatement(c.env.DB, id, input.principalMinor, initialIndex, user.id),
            ]
          : []),
        ...(input.formDraftId
          ? [
              c.env.DB.prepare(
                `INSERT INTO request_form_drafts(id,userId,dataJson,revision,closed) VALUES(?,?,'{}',0,1)
          ON CONFLICT(id) DO UPDATE SET closed=1,dataJson='{}' WHERE request_form_drafts.userId=excluded.userId`,
              ).bind(input.formDraftId, user.id),
            ]
          : []),
        eventStatement(c.env.DB, {
          entityType: 'guarantee',
          entityId: id,
          actor: user.id,
          action: 'יצירת בקשה',
          after: {
            ...input,
            guarantorName: guarantor?.name ?? null,
            guarantorRegistration: guarantor?.registration ?? null,
            groupSnapshot,
            pricing,
            underwriting: {
              facilityVersion: f.version,
              checks: validateFacility(input, f),
              committee: f.committee,
            },
          },
          reason: 'פתיחת בקשת ערבות',
        }),
        c.env.DB.prepare(
          'UPDATE requests SET guarantorId=?,guarantorName=?,guarantorRegistration=?,groupSnapshot=?,alertOn=?,customerWorkflow=1 WHERE id=?',
        ).bind(
          input.guarantorId ?? null,
          guarantor?.name ?? null,
          guarantor?.registration ?? null,
          groupSnapshot,
          input.alertOn === undefined ? defaultAlertOn(input.endsOn) : input.alertOn,
          id,
        ),
        ...receiptStatements,
      ],
    ),
  ]);
  return c.json({ id }, 201);
});
guarantees.post('/guarantees/:id/draft', async (c) => {
  const user = c.get('user');
  requirePermission(user, 'write');
  const id = c.req.param('id');
  const g = await getGuarantee(c.env.DB, id);
  if (!g) deny('הבקשה לא נמצאה', 404);
  if (
    g.status !== 'draft' ||
    (g.createdBy !== user.id && !['admin', 'manager'].includes(user.role))
  )
    deny('ניתן לערוך רק טיוטה שהוחזרה אליך', 403);
  const raw = await c.req.json();
  const version = Number(raw.version);
  if (version !== g.version) deny('הרשומה השתנתה. יש לרענן', 409);
  const x = requestSchema.parse({ ...g, ...raw, facilityId: g.facilityId });
  if (
    x.industrySector &&
    x.industrySector !== g.industrySector &&
    !(await c.env.DB.prepare('SELECT 1 FROM industry_sectors WHERE name=? AND active=1')
      .bind(x.industrySector)
      .first())
  )
    deny('ענף משק אינו תקין', 422);
  if (x.industrySector === 'אחר' && !x.industryOther.trim()) deny('יש לפרט את ענף המשק האחר', 422);
  if (x.creditClass && !Object.hasOwn(creditClasses, x.creditClass))
    deny('סיווג המרה לאשראי אינו תקין', 422);
  if (x.groupOverride !== g.groupSnapshot && x.groupOverride)
    deny('שינוי שיוך קבוצתי דורש טיפול נפרד בכרטיס הבקשה', 422);
  if (
    x.companyId !== g.companyId ||
    x.ownerId !== g.ownerId ||
    x.beneficiaryId !== g.beneficiaryId ||
    JSON.stringify(x.additionalBeneficiaryIds ?? []) !==
      JSON.stringify(g.additionalBeneficiaryIds ?? []) ||
    x.guarantorId !== g.guarantorId ||
    x.fronterId !== g.fronterId
  )
    deny('לא ניתן לשנות צדדים בטיוטה קיימת. יש לפתוח בקשה חדשה', 422);
  const f = await getFacility(c.env.DB, g.facilityId);
  if (!f) deny('מסגרת לא נמצאה', 404);
  if (f.kind === 'standalone' && x.principalMinor !== g.principalMinor)
    deny('שינוי סכום עסקה ללא מסגרת מחייב בקשה חדשה', 422);
  const checks = validateFacility(x, f);
  const capacityException =
    !!x.capacityExceptionAcknowledged &&
    f.kind !== 'standalone' &&
    checks.some((check) => check.id === 'capacity' && !check.pass);
  const failures = checks.filter((v) => !v.pass && !(v.id === 'capacity' && capacityException));
  if (failures.length) deny(failures.map((v) => v.label).join(' · '), 422);
  const priorFee = g.pricing.manualFee ?? null;
  const manualFee = x.manualFee === undefined ? priorFee : x.manualFee;
  if (JSON.stringify(manualFee) !== JSON.stringify(priorFee) && !can(user.role, 'sensitive'))
    deny('נדרשת הרשאת מנהל לקביעת עמלה ידנית', 403);
  const pricing = price(
    x.principalMinor,
    x.startsOn,
    x.endsOn,
    { ...f, vatBps: g.pricing.vatBps },
    x.type,
    manualFee,
  );
  const valuation =
    x.principalMinor !== g.principalMinor
      ? await calculateValuation(c.env.DB, id, x.principalMinor)
      : undefined;
  await c.env.DB.batch(
    guardedStatements(
      c.env.DB,
      'SELECT 1 FROM facility_balances WHERE id=? AND version=? AND activeMinor=? AND reservedMinor=?',
      [f.id, f.version, f.activeMinor, f.reservedMinor],
      versionedStatements(c.env.DB, 'requests', id, version, [
        c.env.DB.prepare(
          'UPDATE requests SET type=?,principalMinor=?,indexedMinor=?,startsOn=?,endsOn=?,releaseOn=?,claimDays=?,contractNumber=?,folderUrl=?,crmReference=?,notes=?,pricing=?,alertOn=?,industrySector=?,industryOther=?,creditClass=?,capacityException=?,version=version+1 WHERE id=?',
        ).bind(
          x.type,
          x.principalMinor,
          valuation?.indexedMinor ?? g.indexedMinor,
          x.startsOn,
          x.endsOn,
          x.releaseOn,
          x.claimDays,
          x.contractNumber,
          x.folderUrl,
          x.crmReference,
          x.notes,
          JSON.stringify(pricing),
          x.alertOn === undefined ? defaultAlertOn(x.endsOn) : x.alertOn,
          x.industrySector,
          x.industryOther,
          x.creditClass,
          capacityException ? 'requested' : 'none',
          id,
        ),
        ...(valuation?.parts.length
          ? [calculationStatement(c.env.DB, id, x.principalMinor, valuation, user.id)]
          : []),
        eventStatement(c.env.DB, {
          entityType: 'guarantee',
          entityId: id,
          actor: user.id,
          action: 'תיקון טיוטה שהוחזרה',
          before: g,
          after: { ...x, pricing },
          reason: 'תיקון לפני הגשה חוזרת לאישור',
        }),
      ]),
    ),
  );
  return c.json({ id });
});
guarantees.post('/guarantees/:id/manual-fee', async (c) => {
  const user = c.get('user');
  requirePermission(user, 'sensitive');
  const x = z
    .object({
      version: z.number().int().positive(),
      amountMinor: z.number().int().min(0).max(1e12).nullable(),
      reason: z.string().trim().min(3).max(1000),
    })
    .parse(await c.req.json());
  const id = c.req.param('id'),
    db = c.env.DB,
    g = await getGuarantee(db, id);
  if (!g) deny('הערבות לא נמצאה', 404);
  if (g.facilityKind === 'standalone' || !['draft', 'approval'].includes(g.status))
    deny('עמלה ידנית זמינה לערבות במסגרת לפני אישור לתשלום', 422);
  if (x.amountMinor === null && !g.pricing.manualFee) deny('לא הוגדרה עמלה ידנית', 422);
  const pricing = withManualFee(
    g.pricing,
    x.amountMinor === null
      ? null
      : {
          amountMinor: x.amountMinor,
          reason: x.reason,
        },
  );
  await db.batch(
    versionedStatements(db, 'requests', id, x.version, [
      db
        .prepare('UPDATE requests SET pricing=?,version=version+1 WHERE id=?')
        .bind(JSON.stringify(pricing), id),
      eventStatement(db, {
        entityType: 'guarantee',
        entityId: id,
        actor: user.id,
        action: x.amountMinor === null ? 'חזרה לתעריף המסגרת' : 'קביעת עמלה ידנית לערבות',
        before: g.pricing,
        after: pricing,
        reason: x.reason,
      }),
    ]),
  );
  return c.json({ pricing });
});
guarantees.post('/guarantees/:id/reserve-number', async (c) => {
  const user = c.get('user'),
    db = c.env.DB,
    id = c.req.param('id');
  requirePermission(user, 'write');
  const { version } = z.object({ version: z.number().int().positive() }).parse(await c.req.json());
  const g = await getGuarantee(db, id);
  if (!g) deny('הערבות לא נמצאה', 404);
  if (g.number || g.reservedNumber) return c.json({ number: g.number ?? g.reservedNumber });
  const workflow = await getWorkflowChecklist(db, g, await getReviewState(db, id));
  if (!workflow.readyForNumber) deny('יש להשלים את בדיקות החובה ואישור הנוסח לפני הקצאת מספר', 422);
  const missing = 'NOT EXISTS(SELECT 1 FROM guarantee_number_reservations WHERE requestId=?)';
  try {
    await db.batch(
      versionedStatements(
        db,
        'requests',
        id,
        version,
        guardedStatements(
          db,
          `SELECT 1 FROM issuance_readiness i JOIN workflow_review_readiness w ON w.requestId=i.requestId
       WHERE i.requestId=? AND i.wordingApproved=1 AND w.ready=1 AND ${missing}`,
          [id, id],
          [
            db
              .prepare(
                `UPDATE sqlite_sequence SET seq=seq+1 WHERE name='guarantees' AND ${missing}`,
              )
              .bind(id),
            db
              .prepare(
                `INSERT INTO guarantee_number_reservations(requestId,sequence,number)
      SELECT r.id,s.seq,COALESCE(json_extract(cfg.value,'$.prefixes.'||r.type),'BG')
      ||'-'||printf('%0*d',json_extract(cfg.value,'$.digits'),s.seq)
      FROM requests r JOIN system_settings cfg ON cfg.key='numbering' JOIN sqlite_sequence s ON s.name='guarantees'
      WHERE r.id=? AND ${missing}`,
              )
              .bind(id, id),
            eventStatement(db, {
              entityType: 'guarantee',
              entityId: id,
              actor: user.id,
              action: 'הקצאת מספר לפני הנפקה',
              reason: 'מספר למסמך הערבות',
            }),
          ],
        ),
      ),
    );
  } catch (error) {
    const saved = await getGuarantee(db, id);
    if (!saved?.number && !saved?.reservedNumber) throw error;
    return c.json({ number: saved.number ?? saved.reservedNumber });
  }
  return c.json({ number: (await getGuarantee(db, id))?.reservedNumber });
});
guarantees.post('/guarantees/:id/actions', async (c) => {
  const user = c.get('user');
  const input = changeSchema.parse(await c.req.json());
  const id = c.req.param('id');
  const current = await getGuarantee(c.env.DB, id);
  if (!current) deny('הערבות לא נמצאה', 404);
  const g = current!;
  if (g.version !== input.version) deny('הרשומה השתנתה. יש לרענן ולנסות שוב.', 409);
  if (input.action === 'amend')
    deny('שינוי סכום / תקופה מתבצע בבקשת שינוי נפרדת בלשונית שינויים והחזרה', 422);
  const recordingDeferredPayment = input.action === 'payment' && isIssuedGuaranteeStatus(g.status);
  if (recordingDeferredPayment && !g.paymentDeferred) deny('כבר תועד תשלום לערבות זו', 422);
  if (input.action === 'issue' && g.status === 'payment' && !input.deferPayment)
    deny('יש לאשר במפורש הנפקה לפני תיעוד תשלום', 422);
  let status;
  try {
    status = nextStatus(g.status, input.action, user.role);
  } catch (e) {
    deny((e as Error).message, 403);
  }
  if (
    ['approve', 'reject', 'sendBack'].includes(input.action) &&
    !canReviewRecord(user, g.createdBy)
  )
    deny('אישור הבקשה נדרש ממשתמש אחר מיוצר הבקשה', 403);
  if (
    ['approve', 'payment', 'issue'].includes(input.action) &&
    !recordingDeferredPayment &&
    !(await getReviewReadiness(c.env.DB, id))?.ready
  )
    deny('יש להשלים את כל הבדיקות שנבחרו, לתנאים ולנוסח הנוכחיים, לפני מעבר לתשלום', 422);
  if (input.action === 'issue') {
    const readiness = await getIssuanceReadiness(c.env.DB, id);
    if (!readiness?.wordingApproved) deny('יש להשלים אישור נוסח בלשונית נוסח והנפקה', 422);
    if (g.fronterId && !readiness.evidenceId)
      deny('יש לאמת את המסמך החתום מהפרונטר בלשונית נוסח והנפקה', 422);
  }
  if (['return', 'claim', 'settleClaim'].includes(input.action) && !input.reference.trim())
    deny('נדרשת אסמכתה לפעולה', 422);
  const businessDate = today();
  if (isReleaseAction(input.action) && businessDate < releaseEligibleOn(g))
    deny(
      `ניתן לשחרר מסגרת רק מתאריך ${releaseEligibleOn(g)}, לפי מדיניות השחרור; דרישת חילוט פתוחה מחייבת טיפול מנהל`,
      422,
    );
  if (input.action === 'expire' && g.endsOn >= today())
    deny('ניתן לסמן פקיעה רק לאחר תאריך הסיום', 422);
  if (input.action === 'external' && !input.externalNumber?.trim())
    deny('יש להזין מספר אצל הפרונטר', 422);
  let checkedFacility: Facility | undefined;
  let committeeReviewReference = g.committeeReviewReference ?? '';
  let committeeApprovalId = g.committeeApprovalId ?? null;
  let checks: ReturnType<typeof validateFacility> | undefined;
  let capacityExceptionState = g.capacityException ?? 'none';
  if (['submit', 'approve', 'issue', 'reviewCommittee'].includes(input.action)) {
    const f = await getFacility(c.env.DB, g.facilityId);
    if (!f) deny('מסגרת לא נמצאה', 404);
    const parsed = requestSchema.parse(g);
    checks = validateFacility(
      parsed,
      f,
      g.status === 'draft' || capacityExceptionState === 'requested' ? 0 : g.principalMinor,
    );
    if (input.action === 'approve' && capacityExceptionState === 'requested') {
      requirePermission(user, 'sensitive');
      if (!input.reference.trim()) deny('נדרשת אסמכתה לאישור חריגה מהקפסיטי', 422);
      capacityExceptionState = 'approved';
    }
    const failures = checks.filter(
      (v) =>
        !v.pass &&
        !(
          v.id === 'capacity' &&
          (capacityExceptionState === 'approved' ||
            (capacityExceptionState === 'requested' && input.action !== 'issue'))
        ),
    );
    if (failures.length) deny(failures.map((v) => v.label).join(' · '), 422);
    const committee = f.committeeRequired ? f.committee : null;
    if (committeeApprovalId !== committee?.id) committeeReviewReference = '';
    committeeApprovalId = committee?.id ?? null;
    if (input.action === 'reviewCommittee' && !committee)
      deny('אין אישור ועדה נדרש לבדיקה במסגרת זו', 422);
    if (committee?.restrictions.trim()) {
      if (['approve', 'reviewCommittee'].includes(input.action)) {
        requirePermission(user, 'sensitive');
        if (!input.reference.trim())
          deny('נדרשת אסמכתה לבדיקת עמידה במגבלות הוועדה בידי מנהל עסקי', 422);
        committeeReviewReference = input.reference.trim();
      } else if (input.action === 'issue' && !committeeReviewReference) {
        deny('לפני הנפקה נדרש אישור מנהל עסקי לעמידה במגבלות אישור הוועדה הנוכחי', 422);
      }
    }
    checkedFacility = f;
  }
  // Expiry does not imply release; claimed guarantees retain capacity until a reviewed release.
  const releasedAt = ['return', 'settleClaim', 'cancel', 'reject'].includes(input.action)
    ? new Date().toISOString()
    : g.releasedAt;
  const externalNumber = input.action === 'external' ? input.externalNumber! : g.externalNumber;
  const after = {
    ...g,
    status,
    releasedAt,
    externalNumber,
    indexedMinor: g.indexedMinor,
    approvedBy:
      input.action === 'approve' ? user.id : input.action === 'sendBack' ? null : g.approvedBy,
    paymentReference:
      input.action === 'payment' ? input.reference || input.reason : g.paymentReference,
    paymentDeferred:
      input.action === 'issue' && g.status === 'payment'
        ? 1
        : input.action === 'payment'
          ? 0
          : (g.paymentDeferred ?? 0),
    capacityException: capacityExceptionState,
    version: g.version + 1,
    committeeApprovalId,
    committeeReviewReference,
    ...(checks
      ? {
          underwriting: {
            facilityVersion: checkedFacility!.version,
            checks,
            committee: checkedFacility!.committee,
          },
        }
      : {}),
  };
  const statements = versionedStatements(c.env.DB, 'requests', id, input.version, [
    ...(isReleaseAction(input.action)
      ? [
          c.env.DB.prepare(
            'INSERT INTO release_authorizations(id,requestId,requestVersion,actor,businessDate,releasedAt,reference,reason,action) VALUES(?,?,?,?,?,?,?,?,?)',
          ).bind(
            crypto.randomUUID(),
            id,
            g.version,
            user.id,
            businessDate,
            releasedAt,
            input.reference.trim(),
            input.reason,
            input.action,
          ),
        ]
      : []),
    c.env.DB.prepare(
      `UPDATE requests SET status=?,principalMinor=?,indexedMinor=?,endsOn=?,releaseOn=?,releasedAt=?,externalNumber=?,approvedBy=?,paymentReference=?,paymentDeferred=?,capacityException=?,committeeApprovalId=?,committeeReviewReference=?,version=version+1 WHERE id=? AND version=?`,
    ).bind(
      status!,
      g.principalMinor,
      after.indexedMinor,
      g.endsOn,
      g.releaseOn,
      releasedAt,
      externalNumber,
      after.approvedBy,
      after.paymentReference,
      after.paymentDeferred,
      after.capacityException,
      committeeApprovalId,
      committeeReviewReference,
      id,
      input.version,
    ),
    ...(input.action === 'cancel'
      ? [reverseCreditOnCancellation(c.env.DB, id, user.id, input.reason)]
      : []),
    eventStatement(c.env.DB, {
      entityType: 'guarantee',
      entityId: id,
      actor: user.id,
      action: actionLabels[input.action],
      before: g,
      after,
      reason: input.reason + (input.reference ? ` · אסמכתה: ${input.reference}` : ''),
    }),
  ]);
  // Conditions and request version are checked in the same write transaction.
  await c.env.DB.batch(
    checkedFacility
      ? guardedStatements(
          c.env.DB,
          'SELECT 1 FROM facility_balances WHERE id=? AND version=? AND activeMinor=? AND reservedMinor=?',
          [
            checkedFacility.id,
            checkedFacility.version,
            checkedFacility.activeMinor,
            checkedFacility.reservedMinor,
          ],
          statements,
        )
      : statements,
  );
  return c.json({ ok: true });
});
guarantees.get('/export', async (c) => {
  const u = c.get('user');
  requirePermission(u, 'export');
  const { where, bindings } = guaranteeFilters(c.req.query());
  const data = await c.env.DB.prepare(
    guaranteeSelect + where + ' ORDER BY r.createdAt DESC LIMIT 10001',
  )
    .bind(...bindings)
    .all<Parameters<typeof mapGuarantee>[0]>();
  if (data.results.length > 10000) deny('הייצוא מוגבל ל־10,000 רשומות. נדרש פיצול הדוח.', 422);
  await eventStatement(c.env.DB, {
    entityType: 'export',
    entityId: crypto.randomUUID(),
    actor: u.id,
    action: 'ייצוא ערבויות',
    after: { count: data.results.length },
    reason: 'ייצוא Excel',
  }).run();
  return c.json(data.results.map(mapGuarantee));
});
