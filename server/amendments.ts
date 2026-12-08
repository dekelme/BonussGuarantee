import type { Database, DatabaseStatement } from './runtime-env';
import { Hono } from 'hono';
import { z } from 'zod';
import { Buffer } from 'node:buffer';
import {
  amendmentSchema,
  isTermExtension,
  suggestedAmendmentPricing,
  amendmentWordingTemplate,
  amendmentWordingTemplates,
  approvedAmendmentPricing,
  earlyReturnPricing,
  type Amendment,
} from '../shared/amendments';
import {
  can,
  canReviewRecord,
  requestSchema,
  today,
  validateFacility,
  type Guarantee,
} from '../shared/domain';
import { DOCX_MIME } from '../shared/document-workflow';
import { deny, requirePermission, type AppContext } from './http';
import {
  getGuarantee,
  getFacility,
  getDocuments,
  guardedStatements,
  versionedStatements,
  eventStatement,
} from './db';
import { calculateValuation, calculationStatement } from './indexation';
import { documentAmount, documentFields } from './document-fields';
import { getDocumentProfile } from './document-workflow';
import { fillTemplate, templateHash } from './document-templates';
import { fillAmendmentPdf } from './amendment-wording-pdf';

export const amendments = new Hono<AppContext>();
type AmendmentRow = Omit<
  Amendment,
  'before' | 'proposed' | 'suggestedPricing' | 'approvedPricing' | 'documents'
> & {
  beforeJson: string;
  proposedJson: string;
  suggestedPricing: string;
  approvedPricing: string | null;
};
const mapRow = ({
  beforeJson,
  proposedJson,
  suggestedPricing,
  approvedPricing,
  ...r
}: AmendmentRow): Amendment => ({
  ...r,
  before: JSON.parse(beforeJson),
  proposed: JSON.parse(proposedJson),
  suggestedPricing: JSON.parse(suggestedPricing),
  approvedPricing: approvedPricing ? JSON.parse(approvedPricing) : null,
  documents: [],
});
const select =
  'SELECT a.*,u.name creatorName FROM guarantee_amendments a JOIN users u ON u.id=a.createdBy';
async function getAmendment(db: Database, id: string) {
  const r = await db
    .prepare(select + ' WHERE a.id=?')
    .bind(id)
    .first<AmendmentRow>();
  if (!r) deny('בקשת השינוי לא נמצאה', 404);
  return mapRow(r);
}
async function latestDocument(db: Database, id: string, kind: string) {
  return db
    .prepare(
      "SELECT id FROM documents WHERE entityType='amendment' AND entityId=? AND kind=? ORDER BY rowid DESC LIMIT 1",
    )
    .bind(id, kind)
    .first<{ id: string }>();
}
async function requiredDocument(db: Database, id: string, kind: string) {
  const d = await latestDocument(db, id, kind);
  if (!d) deny('חסר מסמך: ' + kind, 422);
  return d.id;
}
async function checkCapacity(db: Database, g: Guarantee, a: Amendment) {
  const f = await getFacility(db, g.facilityId);
  if (!f) deny('המסגרת לא נמצאה', 404);
  const own = await db
    .prepare('SELECT reservedMinor FROM amendment_reservations WHERE id=?')
    .bind(a.id)
    .first<{ reservedMinor: number }>();
  const checks = validateFacility(
    requestSchema.parse({ ...g, ...a.proposed }),
    {
      ...f,
      reservedMinor: f.reservedMinor - (own?.reservedMinor ?? 0),
      availableMinor: f.availableMinor + (own?.reservedMinor ?? 0),
    },
    g.principalMinor,
    { existingGuarantee: true },
  );
  const failures = checks.filter((x) => !x.pass);
  if (failures.length) deny(failures.map((x) => x.label).join(' · '), 422);
  return f;
}
amendments.get('/guarantees/:id/amendments', async (c) => {
  const g = await getGuarantee(c.env.DB, c.req.param('id'));
  if (!g) deny('הערבות לא נמצאה', 404);
  const rows = await c.env.DB.prepare(
    select + ' WHERE a.requestId=? ORDER BY a.rowid DESC LIMIT 100',
  )
    .bind(g.id)
    .all<AmendmentRow>();
  return c.json(rows.results.map(mapRow));
});
amendments.get('/amendments/:id', async (c) => {
  const a = await getAmendment(c.env.DB, c.req.param('id'));
  a.documents = await getDocuments(c.env.DB, 'amendment', a.id);
  return c.json(a);
});
amendments.post('/guarantees/:id/amendments', async (c) => {
  const u = c.get('user');
  requirePermission(u, 'write');
  const x = amendmentSchema
    .and(z.object({ version: z.number().int().positive() }))
    .parse(await c.req.json());
  const g = await getGuarantee(c.env.DB, c.req.param('id'));
  if (!g) deny('הערבות לא נמצאה', 404);
  if (!['active', 'expired'].includes(g.status) || g.releasedAt)
    deny('שינוי או החזרה מוקדמת זמינים בערבות שהונפקה וטרם שוחררה, ללא דרישת חילוט פתוחה', 422);
  if (x.kind === 'amend' && (x.endsOn < today() || x.endsOn < g.startsOn))
    deny('תוקף השינוי חייב להיות מהיום ואילך', 422);
  if (
    x.kind === 'amend' &&
    x.principalMinor === g.principalMinor &&
    x.endsOn === g.endsOn &&
    x.releaseOn === g.releaseOn
  )
    deny('לא הוזן שינוי בסכום או בתקופה', 422);
  if (!Number.isSafeInteger(g.pricing.totalMinor) || !Number.isSafeInteger(g.pricing.feeMinor))
    deny('חסר תמחור מקור תקין לבדיקת ההתחשבנות', 422);
  const proposed = amendmentSchema.parse(
    x.kind === 'earlyReturn'
      ? { ...x, principalMinor: g.principalMinor, endsOn: g.endsOn, releaseOn: g.releaseOn }
      : x,
  );
  const facility = isTermExtension(g, proposed) ? await getFacility(c.env.DB, g.facilityId) : null;
  const id = crypto.randomUUID(),
    comparison = suggestedAmendmentPricing(g, proposed, facility);
  const statements = versionedStatements(c.env.DB, 'requests', g.id, x.version, [
    c.env.DB.prepare(
      'INSERT INTO guarantee_amendments(id,requestId,kind,baseVersion,beforeJson,proposedJson,suggestedPricing,createdBy) VALUES(?,?,?,?,?,?,?,?)',
    ).bind(
      id,
      g.id,
      x.kind,
      g.version,
      JSON.stringify(g),
      JSON.stringify(proposed),
      JSON.stringify(comparison),
      u.id,
    ),
    eventStatement(c.env.DB, {
      entityType: 'guarantee',
      entityId: g.id,
      actor: u.id,
      action: 'פתיחת ' + (x.kind === 'amend' ? 'בקשת שינוי' : 'בקשת החזרה מוקדמת'),
      before: g,
      after: { id, proposed, comparison },
      reason: x.reason,
    }),
  ]);
  await c.env.DB.batch(
    facility
      ? guardedStatements(
          c.env.DB,
          'SELECT 1 FROM facilities WHERE id=? AND version=?',
          [facility.id, facility.version],
          statements,
        )
      : statements,
  );
  return c.json({ id }, 201);
});
const money = z.number().int().min(0).max(1_000_000_000_000);
const actionSchema = z.object({
  version: z.number().int().positive(),
  action: z.enum([
    'submit',
    'approve',
    'reject',
    'cancel',
    'settle',
    'reverse',
    'verifyRefund',
    'apply',
  ]),
  reason: z.string().trim().min(3).max(2000),
  reference: z.string().trim().max(300).default(''),
  feeMinor: money.optional(),
  additionalDocumentFeeMinor: money.optional(),
  paidBeforeMinor: money.optional(),
  minimumFeeMinor: money.optional(),
  minimumDocumentFeeMinor: money.optional(),
  physicalReturned: z.boolean().default(false),
  physicalReturnedOn: z.iso.date().optional(),
  physicalReturnReference: z.string().trim().max(300).default(''),
  returnOn: z.iso.date().optional(),
  settlementKind: z.enum(['cash', 'credit']).default('cash'),
  verified: z.boolean().default(false),
  liabilityEnded: z.boolean().default(false),
});
amendments.post('/amendments/:id/actions', async (c) => {
  const db = c.env.DB,
    u = c.get('user'),
    x = actionSchema.parse(await c.req.json()),
    a = await getAmendment(db, c.req.param('id'));
  const g = await getGuarantee(db, a.requestId);
  if (!g) deny('הערבות לא נמצאה', 404);
  if (a.version !== x.version) deny('בקשת השינוי עודכנה; יש לרענן', 409);
  if (['applied', 'rejected', 'cancelled'].includes(a.status))
    deny('בקשה שהסתיימה אינה ניתנת לשינוי', 422);
  const cancellation = ['cancel', 'reject', 'reverse'].includes(x.action);
  if (
    !cancellation &&
    (g.version !== a.baseVersion || g.releasedAt || !['active', 'expired'].includes(g.status))
  )
    deny('הערבות השתנתה מאז פתיחת הבקשה. יש לבטל אותה ולפתוח בקשה עדכנית', 409);
  const changes: Record<string, string | number | null> = {
    version: a.version + 1,
    updatedAt: new Date().toISOString(),
  };
  let f: Awaited<ReturnType<typeof checkCapacity>> | undefined;
  let extra: DatabaseStatement[] = [];
  let guaranteeAfter: Record<string, unknown> | undefined;
  if (x.action === 'submit') {
    requirePermission(u, 'write');
    if (a.status !== 'draft') deny('רק טיוטה ניתנת להגשה', 422);
    if (a.createdBy !== u.id && !can(u.role, 'sensitive'))
      deny('רק מקים הבקשה או מנהל יכול להגישה', 403);
    if (a.kind === 'amend') {
      await requiredDocument(db, a.id, 'טופס בקשת שינוי חתום');
      f = await checkCapacity(db, g, a);
    }
    changes.status = 'approval';
  } else if (x.action === 'cancel') {
    requirePermission(u, 'write');
    if (a.createdBy !== u.id && !can(u.role, 'sensitive'))
      deny('רק מקים הבקשה או מנהל יכול לבטלה', 403);
    if (a.settlementReference)
      deny('נרשמה התחשבנות בפועל. מנהל צריך לתעד קודם השבת הכסף לפני ביטול הבקשה', 422);
    changes.status = 'cancelled';
  } else if (x.action === 'approve' || x.action === 'reject') {
    requirePermission(u, 'sensitive');
    if (a.status !== 'approval') deny('הבקשה אינה ממתינה לאישור', 422);
    if (!canReviewRecord(u, a.createdBy)) deny('נדרש אישור משתמש אחר ממקים הבקשה', 403);
    if (x.action === 'reject') changes.status = 'rejected';
    else {
      if (
        !x.verified ||
        !x.reference ||
        (a.kind === 'amend' &&
          (x.feeMinor === undefined || x.additionalDocumentFeeMinor === undefined)) ||
        x.paidBeforeMinor === undefined
      )
        deny('נדרשים אימות המסמכים והסכום ששולם, חיוב מאושר ואסמכתה לאישור', 422);
      if (a.kind === 'amend') f = await checkCapacity(db, g, a);
      if (a.kind === 'earlyReturn' && !x.liabilityEnded)
        deny('להחזרה מוקדמת נדרש אישור מנהל שהחבות הסתיימה', 422);
      const earlyReturn = a.kind === 'earlyReturn';
      const requestDocumentId = earlyReturn
        ? null
        : await requiredDocument(db, a.id, 'טופס בקשת שינוי חתום');
      const evidence = earlyReturn ? await refundEvidence(db, a, x, u.id) : null;
      const draftDocumentId = evidence?.beneficiaryCancellationDocumentId ?? null;
      if (a.kind === 'amend' && x.minimumFeeMinor === undefined)
        deny('יש לאשר את עמלת המינימום לפי ההסכם, גם אם היא אפס', 422);
      if (a.kind === 'amend' && x.minimumDocumentFeeMinor === undefined)
        deny('יש לאשר מינימום לעריכת מסמכים לפי ההסכם, גם אם הוא אפס', 422);
      const returnOn = earlyReturn ? (x.returnOn ?? evidence?.physicalReturnedOn ?? today()) : null;
      if (returnOn && (returnOn > today() || returnOn < (g.issuedAt?.slice(0, 10) ?? g.startsOn)))
        deny('מועד סיום החבות חייב להיות ממועד ההנפקה ועד היום', 422);
      const pricing = returnOn
        ? earlyReturnPricing(g, returnOn)
        : approvedAmendmentPricing(
            g,
            a.proposed,
            x.feeMinor!,
            x.additionalDocumentFeeMinor!,
            x.minimumFeeMinor,
            x.minimumDocumentFeeMinor,
            a.suggestedPricing.extensionDiscount,
          );
      const deltaMinor = pricing.totalMinor - x.paidBeforeMinor;
      if (evidence) Object.assign(changes, evidence);
      Object.assign(changes, {
        status: deltaMinor === 0 ? 'ready' : 'payment',
        approvedBy: u.id,
        requestDocumentId,
        draftDocumentId,
        returnOn,
        approvedPricing: JSON.stringify(pricing),
        paidBeforeMinor: x.paidBeforeMinor,
        deltaMinor,
        approvalReason: x.reason,
        approvalReference: x.reference,
        underwritingJson: f
          ? JSON.stringify({ facilityVersion: f.version, committeeId: f.committee?.id ?? null })
          : null,
      });
    }
  } else if (x.action === 'verifyRefund') {
    requirePermission(u, 'sensitive');
    if (
      !canReviewRecord(u, a.createdBy) ||
      !['payment', 'ready'].includes(a.status) ||
      !(a.deltaMinor! < 0) ||
      a.kind !== 'amend'
    )
      deny('אימות זכאות להחזר דורש מנהל ובקשה עם יתרה להחזר', 422);
    Object.assign(changes, await refundEvidence(db, a, x, u.id));
  } else if (x.action === 'settle') {
    requirePermission(u, 'write');
    if (a.status !== 'payment' || !x.reference || !x.verified)
      deny('יש לתעד גבייה או החזר שבוצעו בפועל, עם אסמכתה ואימות', 422);
    if (x.settlementKind === 'credit') {
      requirePermission(u, 'sensitive');
      if (!(a.deltaMinor! < 0)) deny('יתרת זכות זמינה רק כאשר יש סכום להחזר', 422);
    }
    Object.assign(changes, {
      status: 'ready',
      settlementReference: x.reference,
      settlementKind: x.settlementKind,
    });
  } else if (x.action === 'reverse') {
    requirePermission(u, 'sensitive');
    if (a.status !== 'ready' || !a.settlementReference || !x.reference || !x.verified)
      deny('נדרש לאמת השבת כסף שבוצעה בפועל עבור ההתחשבנות המתועדת, עם אסמכתה', 422);
    Object.assign(changes, { status: 'payment', settlementReference: null, settlementKind: null });
  } else {
    requirePermission(u, 'write');
    if (a.status !== 'ready' || !x.verified || !x.reference || !a.approvedPricing)
      deny('נדרשים אישור, התחשבנות ומסמך סופי מאומת', 422);
    const finalId =
      a.kind === 'amend' ? await requiredDocument(db, a.id, 'שינוי סופי') : a.draftDocumentId;
    const feesId =
      a.kind === 'amend' ? await requiredDocument(db, a.id, 'נספח עמלות שינוי חתום') : null;
    Object.assign(changes, { status: 'applied', finalDocumentId: finalId, feesDocumentId: feesId });
    if (a.kind === 'amend') {
      f = await checkCapacity(db, g, a);
      const approvedUnderwriting = a.underwritingJson ? JSON.parse(a.underwritingJson) : null;
      if (
        !approvedUnderwriting ||
        approvedUnderwriting.facilityVersion !== f.version ||
        approvedUnderwriting.committeeId !== (f.committee?.id ?? null)
      )
        deny(
          'תנאי המסגרת או אישור הוועדה השתנו מאז האישור. יש לפתוח בקשה ולאשר לפי התנאים העדכניים',
          409,
        );
      const valuation = await calculateValuation(db, g.id, a.proposed.principalMinor);
      guaranteeAfter = {
        ...g,
        principalMinor: a.proposed.principalMinor,
        indexedMinor: valuation.indexedMinor,
        endsOn: a.proposed.endsOn,
        releaseOn: a.proposed.releaseOn,
        pricing: a.approvedPricing,
        status: 'active',
        version: g.version + 1,
      };
      extra.push(
        db
          .prepare(
            "UPDATE requests SET principalMinor=?,indexedMinor=?,endsOn=?,releaseOn=?,pricing=?,status='active',version=version+1 WHERE id=? AND version=?",
          )
          .bind(
            a.proposed.principalMinor,
            valuation.indexedMinor,
            a.proposed.endsOn,
            a.proposed.releaseOn,
            JSON.stringify(a.approvedPricing),
            g.id,
            g.version,
          ),
      );
      if (valuation.parts.length)
        extra.push(calculationStatement(db, g.id, a.proposed.principalMinor, valuation, u.id));
    } else {
      const releasedAt = new Date().toISOString();
      guaranteeAfter = { ...g, status: 'returned', releasedAt, version: g.version + 1 };
      extra.push(
        db
          .prepare(
            "UPDATE requests SET status='returned',releasedAt=?,version=version+1 WHERE id=? AND version=?",
          )
          .bind(releasedAt, g.id, g.version),
      );
    }
  }
  if (x.action === 'apply' && a.settlementKind === 'credit') {
    extra.push(
      db
        .prepare(
          'INSERT INTO customer_credit_movements(id,companyId,requestId,amendmentId,amountMinor,reference,actor) VALUES(?,?,?,?,?,?,?)',
        )
        .bind(
          crypto.randomUUID(),
          g.companyId,
          g.id,
          a.id,
          -(a.deltaMinor ?? 0),
          a.settlementReference,
          u.id,
        ),
    );
  }
  const keys = Object.keys(changes);
  const statements = [
    db
      .prepare(
        'UPDATE guarantee_amendments SET ' + keys.map((k) => k + '=?').join(',') + ' WHERE id=?',
      )
      .bind(...Object.values(changes), a.id),
    ...extra,
    eventStatement(db, {
      entityType: 'guarantee',
      entityId: g.id,
      actor: u.id,
      action: 'בקשת שינוי: ' + x.action,
      before: a,
      after: {
        amendmentId: a.id,
        ...changes,
        reference: x.reference,
        verified: x.verified,
        liabilityEnded: x.liabilityEnded,
        ...(guaranteeAfter ? { guaranteeBefore: g, guaranteeAfter } : {}),
      },
      reason: x.reason,
    }),
  ];
  let guarded = versionedStatements(db, 'guarantee_amendments', a.id, x.version, statements);
  if (!cancellation) guarded = versionedStatements(db, 'requests', g.id, a.baseVersion, guarded);
  if (f)
    guarded = guardedStatements(
      db,
      'SELECT 1 FROM facility_balances WHERE id=? AND version=? AND activeMinor=? AND reservedMinor=?',
      [f.id, f.version, f.activeMinor, f.reservedMinor],
      guarded,
    );
  await db.batch(guarded);
  return c.json({ ok: true });
});
async function refundEvidence(
  db: Database,
  a: Amendment,
  x: z.infer<typeof actionSchema>,
  actor: string,
) {
  const returned =
    x.physicalReturned &&
    x.physicalReturnedOn &&
    x.physicalReturnedOn <= today() &&
    x.physicalReturnReference;
  const letter =
    (await latestDocument(db, a.id, 'מכתב ביטול מהמוטב')) ??
    (a.kind === 'earlyReturn' ? await latestDocument(db, a.id, 'מסמך ביטול ממוטב / מנפיק') : null);
  if (!x.verified || (a.kind === 'earlyReturn' ? !returned && !letter : !returned || !letter))
    deny(
      a.kind === 'earlyReturn'
        ? 'נדרש מכתב ביטול מהמוטב או תיעוד מאומת של החזרה פיזית'
        : 'להחזר על שינוי נדרשים תיעוד החזרה פיזית וגם מכתב ביטול מהמוטב',
      422,
    );
  return {
    physicalReturnedOn: returned ? x.physicalReturnedOn! : null,
    physicalReturnReference: returned ? x.physicalReturnReference : null,
    refundVerifiedBy: actor,
    beneficiaryCancellationDocumentId: letter?.id ?? null,
  };
}
amendments.post('/amendments/:id/generate-document', async (c) => {
  const db = c.env.DB,
    u = c.get('user');
  requirePermission(u, 'write');
  requirePermission(u, 'documents');
  const x = z
    .object({ version: z.number().int().positive(), kind: z.enum(['draft', 'fees']) })
    .parse(await c.req.json());
  const a = await getAmendment(db, c.req.param('id'));
  if (a.kind !== 'amend') deny('החזרה מוקדמת דורשת מסמך ביטול אמיתי מהמוטב / המנפיק', 422);
  if (a.status === 'applied' || a.status === 'cancelled' || a.status === 'rejected')
    deny('הבקשה כבר הסתיימה', 422);
  if (x.kind === 'draft' && !['draft', 'approval'].includes(a.status))
    deny('אין לשנות את גרסת הנוסח לאחר האישור; ניתן לבטל ולפתוח בקשה חדשה', 422);
  const suppliedTemplate =
    x.kind === 'draft' && !a.proposed.wording ? amendmentWordingTemplate(a) : null;
  if (x.kind === 'draft' && !suppliedTemplate && !a.proposed.wording)
    deny('לבקשה זו יש לצרף טיוטה מהמנפיק או להזין נוסח חיצוני בבקשה', 422);
  if (x.kind === 'fees' && !a.approvedPricing)
    deny('נספח לשינוי מופק לאחר אישור החיוב בידי מנהל', 422);
  const g = await getGuarantee(db, a.requestId);
  if (!g || g.version !== a.baseVersion) deny('הערבות השתנתה; יש לפתוח בקשה עדכנית', 409);
  const p = await getDocumentProfile(db, g.id);
  const target: Guarantee = {
    ...g,
    principalMinor: a.proposed.principalMinor,
    endsOn: a.proposed.endsOn,
    releaseOn: a.proposed.releaseOn,
    pricing: a.approvedPricing ?? a.suggestedPricing,
  };
  const fields = await documentFields(db, target, {
    ...p.data,
    wording: a.proposed.wording,
    wordingReference: (g.externalNumber || g.number || g.id) + ' / שינוי ' + a.id.slice(0, 8),
  });
  if (suppliedTemplate) {
    if (!g.number) deny('נדרש מספר הערבות שהונפקה להפקת נוסח שינוי', 422);
    if (!fields.ownerRegistration.trim()) deny('נדרש ח.פ. של מבקש הערבות', 422);
    Object.assign(fields, {
      guaranteeNumber: g.number,
      previousPrincipal: documentAmount(a.before.principalMinor),
      newPrincipal: documentAmount(a.proposed.principalMinor),
    });
  }
  if (x.kind === 'fees') {
    if (!p.data.agreementReference && !g.contractNumber)
      deny('חסר מספר הסכם במקור; יש לצרף נספח מאושר חיצוני במקום להמציא מספר הסכם', 422);
    fields.feeTotal += ' (חיוב מצטבר)';
    fields.reconciliationNote =
      (fields.reconciliationNote ? fields.reconciliationNote + ' ' : '') +
      'התחשבנות לשינוי בלבד: ' +
      ((a.deltaMinor ?? 0) < 0 ? 'להחזר' : 'יתרה לגבייה') +
      ' כולל מע״מ: ' +
      new Intl.NumberFormat('he-IL').format(Math.abs(a.deltaMinor ?? 0) / 100) +
      ' ₪. יתרה זו כבר כוללת מע״מ.';
  }
  const template = suppliedTemplate ?? x.kind,
    { bytes, sourceSha256 } = suppliedTemplate
      ? await fillAmendmentPdf(suppliedTemplate, fields)
      : { bytes: await fillTemplate(x.kind, fields), sourceSha256: templateHash(x.kind) },
    id = crypto.randomUUID(),
    kind = x.kind === 'draft' ? 'טיוטת שינוי' : 'נספח עמלות שינוי';
  const version = await db
    .prepare(
      "SELECT COALESCE(MAX(version),0)+1 n FROM documents WHERE entityType='amendment' AND entityId=? AND name=?",
    )
    .bind(a.id, kind)
    .first<{ n: number }>();
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes))).toString(
    'hex',
  );
  await db.batch(
    versionedStatements(
      db,
      'requests',
      g.id,
      a.baseVersion,
      versionedStatements(db, 'guarantee_amendments', a.id, x.version, [
        db
          .prepare(
            "INSERT INTO documents(id,entityType,entityId,name,kind,url,version,actor,notes) VALUES(?,'amendment',?,?,?,?,?,?,?)",
          )
          .bind(
            id,
            a.id,
            kind,
            kind,
            '/api/documents/' + id + '/file',
            version!.n,
            u.id,
            suppliedTemplate
              ? `תבנית בונוס · ${amendmentWordingTemplates[suppliedTemplate]} · חתימה מחוץ למערכת`
              : 'בקשת שינוי ' + a.id + '; חתימה מחוץ למערכת',
          ),
        db
          .prepare(
            'INSERT INTO document_files(documentId,contentBase64,mime,size,sha256,templateKind,templateHash,snapshotJson) VALUES(?,?,?,?,?,?,?,?)',
          )
          .bind(
            id,
            Buffer.from(bytes).toString('base64'),
            suppliedTemplate ? 'application/pdf' : DOCX_MIME,
            bytes.length,
            hash,
            x.kind,
            sourceSha256,
            JSON.stringify({
              amendmentId: a.id,
              template,
              proposed: a.proposed,
              pricing: target.pricing,
              fields,
            }),
          ),
        eventStatement(db, {
          entityType: 'guarantee',
          entityId: g.id,
          actor: u.id,
          action: 'הפקת ' + kind,
          after: { id, amendmentId: a.id, sha256: hash },
          reason: 'מסמך נפרד לבקשת השינוי',
        }),
      ]),
    ),
  );
  return c.json({ id }, 201);
});
