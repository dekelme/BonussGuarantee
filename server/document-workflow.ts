import { Hono } from 'hono';
import { z } from 'zod';
import { Buffer } from 'node:buffer';
import {
  templateKinds,
  documentDataSchema,
  emptyDocumentData,
  legalDocumentData,
  DOCX_MIME,
  MAX_DOCUMENT_BYTES,
} from '../shared/document-workflow';
import { today, guaranteeTypes, dayCount } from '../shared/domain';
import { eventStatement, getGuarantee, guardedStatements, versionedStatements } from './db';
import { deny, requirePermission, type AppContext } from './http';
import { fillTemplate, templateHash, validateDocument } from './document-templates';

export const documentWorkflow = new Hono<AppContext>();
export async function getDocumentProfile(db: D1Database, id: string) {
  const p = await db
    .prepare('SELECT dataJson,version FROM document_profiles WHERE requestId=?')
    .bind(id)
    .first<{ dataJson: string; version: number }>();
  return {
    data: p ? documentDataSchema.parse(JSON.parse(p.dataJson)) : emptyDocumentData(),
    version: p?.version ?? 0,
  };
}
const amount = (minor: number) =>
  new Intl.NumberFormat('he-IL', { maximumFractionDigits: 2 }).format(minor / 100);
const date = (s: string) => s.split('-').reverse().join('/');
const kindSchema = z.enum(['request', 'draft', 'fees', 'assignment']);
documentWorkflow.get('/guarantees/:id/document-workflow', async (c) => {
  const id = c.req.param('id');
  const g = await getGuarantee(c.env.DB, id);
  if (!g) deny('הערבות לא נמצאה', 404);
  const profile = await getDocumentProfile(c.env.DB, id);
  const sources = await c.env.DB.prepare(
    "SELECT id,kind FROM documents WHERE entityType='guarantee' AND entityId=? ORDER BY rowid DESC",
  )
    .bind(id)
    .all<{ id: string; kind: string }>();
  const sourceIds: Partial<Record<keyof typeof templateKinds, string>> = {};
  for (const kind of Object.keys(templateKinds) as (keyof typeof templateKinds)[]) {
    sourceIds[kind] = sources.results.find(
      (d) => d.kind === templateKinds[kind] || (kind === 'draft' && d.kind === 'נוסח ערבות'),
    )?.id;
  }
  const signed = await c.env.DB.prepare(
    'SELECT kind,sourceId,documentId,signerName,signedOn,createdAt FROM current_customer_signatures WHERE requestId=? ORDER BY createdAt DESC,id DESC',
  )
    .bind(id)
    .all();
  return c.json({
    ...profile,
    sourceIds,
    signed: signed.results,
    required: !!(g as typeof g & { customerWorkflow: number }).customerWorkflow,
  });
});
documentWorkflow.post('/guarantees/:id/document-data', async (c) => {
  const u = c.get('user');
  requirePermission(u, 'write');
  const x = z
    .object({
      version: z.number().int().min(0),
      requestVersion: z.number().int().positive(),
      data: documentDataSchema,
      reason: z.string().trim().min(3).max(2000),
    })
    .parse(await c.req.json());
  const id = c.req.param('id'),
    g = await getGuarantee(c.env.DB, id);
  if (!g) deny('הערבות לא נמצאה', 404);
  const old = await getDocumentProfile(c.env.DB, id);
  if (old.version !== x.version) deny('נתוני המסמכים עודכנו; יש לרענן', 409);
  if (x.data.assignmentRequired !== old.data.assignmentRequired) {
    requirePermission(u, 'sensitive');
    if (x.data.assignmentReason.trim().length < 3) deny('נדרש תיעוד ההסכמה לגבי המחאת זכות', 422);
  }
  if (x.data.legacyMinimumFeeMinor !== old.data.legacyMinimumFeeMinor)
    requirePermission(u, 'sensitive');
  if (
    ['active', 'expired', 'claimed', 'returned'].includes(g.status) &&
    JSON.stringify(legalDocumentData(x.data)) !== JSON.stringify(legalDocumentData(old.data))
  )
    deny('שינוי תנאים לאחר הנפקה מחייב טיפול בשינוי הערבות', 422);
  await c.env.DB.batch(
    versionedStatements(
      c.env.DB,
      'requests',
      id,
      x.requestVersion,
      guardedStatements(
        c.env.DB,
        x.version
          ? 'SELECT 1 FROM document_profiles WHERE requestId=? AND version=?'
          : 'SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM document_profiles WHERE requestId=?)',
        x.version ? [id, x.version] : [id],
        [
          c.env.DB.prepare(
            "INSERT INTO document_profiles(requestId,dataJson,updatedBy) VALUES(?,?,?) ON CONFLICT(requestId) DO UPDATE SET dataJson=excluded.dataJson,updatedBy=excluded.updatedBy,updatedAt=strftime('%Y-%m-%dT%H:%M:%fZ','now'),version=version+1",
          ).bind(id, JSON.stringify(x.data), u.id),
          eventStatement(c.env.DB, {
            entityType: 'guarantee',
            entityId: id,
            actor: u.id,
            action: 'עדכון נתונים למסמכים ולמעקב',
            before: old.data,
            after: x.data,
            reason: x.reason,
          }),
        ],
      ),
    ),
  );
  return c.json({ version: x.version + 1 });
});

documentWorkflow.post('/guarantees/:id/generate-document', async (c) => {
  const u = c.get('user');
  requirePermission(u, 'write');
  requirePermission(u, 'export');
  const x = z
    .object({
      kind: kindSchema,
      version: z.number().int().positive(),
      profileVersion: z.number().int().min(0),
    })
    .parse(await c.req.json());
  const id = c.req.param('id'),
    g = await getGuarantee(c.env.DB, id);
  if (!g) deny('הערבות לא נמצאה', 404);
  const profile = await getDocumentProfile(c.env.DB, id),
    p = profile.data;
  const agreementReference = p.agreementReference || g.contractNumber;
  if (profile.version !== x.profileVersion || g.version !== x.version)
    deny('נתוני הערבות השתנו; יש לרענן', 409);
  if (x.kind === 'draft' && !p.wording.trim())
    deny('יש להזין את נוסח הלקוח ולשמור לפני הפקת טיוטה', 422);
  if (
    x.kind === 'fees' &&
    (g.pricing.principalMinor !== g.principalMinor ||
      g.pricing.days !== dayCount(g.startsOn, g.endsOn))
  )
    deny(
      'תנאי הערבות השתנו מאז התמחור; יש לבדוק ולתעד נספח עמלות מתאים לשינוי במקום להפיק סכומים ישנים לתקופה החדשה',
      422,
    );
  if (x.kind === 'fees' && !agreementReference)
    deny('יש להשלים מספר הסכם / חוזה בנתוני המסמכים', 422);
  if (
    x.kind === 'fees' &&
    g.pricing.minFeeMinor === undefined &&
    !g.pricing.minimumApplied &&
    p.legacyMinimumFeeMinor === null
  )
    deny('בתמחור הישן לא נשמרה עמלת המינימום; מנהל צריך להזין אותה לפי ההסכם בנתוני המסמכים', 422);
  if (x.kind === 'request' && (!p.purpose || p.contractAmountMinor === null || !p.contractEndsOn))
    deny('יש להשלים מטרת ערבות, סכום ותוקף חוזה', 422);
  if (
    x.kind === 'assignment' &&
    (!p.assignmentRequired ||
      !p.debtorName ||
      !p.purpose ||
      !agreementReference ||
      p.contractAmountMinor === null ||
      !p.contractAmountWords)
  )
    deny('נדרשים הסכמה להמחאה, חייב, מספר חוזה, מטרה וסכום החוזה במספרים ובמילים', 422);
  if (x.kind === 'assignment' && p.contractCurrency !== 'ILS')
    deny('תבנית המחאת הזכות שסופקה היא בשקלים; נדרשת תבנית מתאימה לחוזה במטבע אחר', 422);
  const owner = await c.env.DB.prepare('SELECT name,registration FROM companies WHERE id=?')
    .bind(g.ownerId ?? g.companyId)
    .first<{ name: string; registration: string }>();
  const company = await c.env.DB.prepare('SELECT name,registration FROM companies WHERE id=?')
    .bind(g.companyId)
    .first<{ name: string; registration: string }>();
  const b = await c.env.DB.prepare('SELECT address FROM beneficiaries WHERE id=?')
    .bind(g.beneficiaryId)
    .first<{ address: string }>();
  const bases = (
    await c.env.DB.prepare(
      'SELECT s.name,v.period,v.value,c.weightBps FROM index_components c JOIN index_values v ON v.id=c.baseValueId JOIN index_series s ON s.code=v.seriesCode WHERE c.requestId=? ORDER BY c.rowid',
    )
      .bind(id)
      .all<{ name: string; period: string; value: number; weightBps: number }>()
  ).results;
  const indexation = bases.length
    ? bases.map((b) => b.name + ' (' + b.weightBps / 100 + '%)').join('; ')
    : 'ללא הצמדה';
  const baseIndex = bases.length ? bases.map((b) => b.period + ': ' + b.value).join('; ') : 'לא חל';
  const fields: Record<string, string> = {
    date: date(today()),
    reference: p.wordingReference || g.externalNumber || g.number || 'בקשה ' + g.id.slice(0, 8),
    contractNumber: agreementReference || '________',
    principal: amount(g.pricing.principalMinor),
    principalCurrency: amount(g.principalMinor) + ' ' + g.currency,
    indexation,
    baseIndex,
    indexationFull: indexation + (bases.length ? ' · ' + baseIndex : ''),
    startsOn: date(g.startsOn),
    endsOn: date(g.endsOn),
    period:
      date(g.startsOn) +
      ' – ' +
      date(g.endsOn) +
      ' (' +
      g.pricing.days +
      ' ימים; בסיס ' +
      g.pricing.basis +
      ')',
    annualRate: String(g.pricing.annualRateBps / 100),
    fee: amount(g.pricing.feeMinor),
    documentFee: amount(g.pricing.documentFeeMinor),
    feeTotal: amount(g.pricing.feeMinor + g.pricing.documentFeeMinor),
    minFee:
      g.pricing.minFeeMinor !== undefined
        ? amount(g.pricing.minFeeMinor)
        : g.pricing.minimumApplied
          ? amount(g.pricing.feeMinor)
          : p.legacyMinimumFeeMinor !== null
            ? amount(p.legacyMinimumFeeMinor)
            : '________',
    companyName: company!.name,
    companyRegistration: company!.registration,
    companyFull: company!.name + ' · ח.פ ' + company!.registration,
    ownerName: owner!.name,
    ownerRegistration: owner!.registration,
    beneficiaryName: g.beneficiaryName,
    beneficiaryAddress: b?.address || '________',
    type: guaranteeTypes[g.type],
    purpose: p.purpose,
    contractAmount: p.contractAmountMinor === null ? '________' : amount(p.contractAmountMinor),
    contractAmountCurrency:
      p.contractAmountMinor === null
        ? '________'
        : amount(p.contractAmountMinor) + ' ' + p.contractCurrency,
    contractEndsOn: p.contractEndsOn ? date(p.contractEndsOn) : '________',
    wording: p.wording,
    existingChoice: p.wordingSource === 'existing' ? '☑' : '☐',
    attachedChoice: p.wordingSource === 'attached' ? '☑' : '☐',
    debtorName: p.debtorName,
    debtorAlias: p.debtorAlias || p.debtorName,
    contractAmountWords: p.contractAmountWords,
  };
  const bytes = await fillTemplate(x.kind, fields);
  const terms = await c.env.DB.prepare(
    'SELECT termsJson FROM customer_document_terms WHERE requestId=?',
  )
    .bind(id)
    .first<{ termsJson: string }>();
  const docId = crypto.randomUUID(),
    name = templateKinds[x.kind];
  const next = await c.env.DB.prepare(
    "SELECT COALESCE(MAX(version),0)+1 version FROM documents WHERE entityType='guarantee' AND entityId=? AND name=?",
  )
    .bind(id, name)
    .first<{ version: number }>();
  const sha256 = Buffer.from(
    await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes)),
  ).toString('hex');
  await c.env.DB.batch(
    versionedStatements(
      c.env.DB,
      'requests',
      id,
      x.version,
      guardedStatements(
        c.env.DB,
        profile.version
          ? 'SELECT 1 FROM document_profiles WHERE requestId=? AND version=?'
          : 'SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM document_profiles WHERE requestId=?)',
        profile.version ? [id, profile.version] : [id],
        guardedStatements(
          c.env.DB,
          'SELECT 1 FROM customer_document_terms WHERE requestId=? AND termsJson=?',
          [id, terms!.termsJson],
          [
            c.env.DB.prepare(
              "INSERT INTO documents(id,entityType,entityId,name,kind,url,version,actor,notes) VALUES(?,'guarantee',?,?,?,?,?,?,?)",
            ).bind(
              docId,
              id,
              name,
              name,
              '/api/documents/' + docId + '/file',
              next!.version,
              u.id,
              'הופק מהתבנית המקורית; נדרשת חתימה מחוץ למערכת',
            ),
            c.env.DB.prepare(
              'INSERT INTO document_files(documentId,contentBase64,mime,size,sha256,templateKind,templateHash,snapshotJson) VALUES(?,?,?,?,?,?,?,?)',
            ).bind(
              docId,
              Buffer.from(bytes).toString('base64'),
              DOCX_MIME,
              bytes.length,
              sha256,
              x.kind,
              templateHash(x.kind),
              JSON.stringify({
                termsJson: terms!.termsJson,
                requestVersion: g.version,
                profileVersion: profile.version,
                fields,
                pricing: g.pricing,
              }),
            ),
            eventStatement(c.env.DB, {
              entityType: 'guarantee',
              entityId: id,
              actor: u.id,
              action: 'הפקת ' + name,
              after: {
                documentId: docId,
                version: next!.version,
                templateHash: templateHash(x.kind),
                sha256,
              },
              reason: 'מילוי תבנית מתוך נתוני העסקה ותמונת התמחור השמורה',
            }),
          ],
        ),
      ),
    ),
  );
  return c.json({ id: docId, url: '/api/documents/' + docId + '/file' }, 201);
});

documentWorkflow.get('/documents/:id/file', async (c) => {
  const f = await c.env.DB.prepare(
    'SELECT f.*,d.name FROM document_files f JOIN documents d ON d.id=f.documentId WHERE f.documentId=?',
  )
    .bind(c.req.param('id'))
    .first<{ contentBase64: string; mime: string; name: string; size: number }>();
  if (!f) deny('הקובץ לא נמצא', 404);
  c.header(
    'Content-Disposition',
    "attachment; filename*=UTF-8''" +
      encodeURIComponent(f.name + (f.mime === DOCX_MIME ? '.docx' : '.pdf')),
  );
  c.header('Content-Type', f.mime);
  return c.body(Uint8Array.from(Buffer.from(f.contentBase64, 'base64')));
});

documentWorkflow.post('/documents/upload', async (c) => {
  const u = c.get('user');
  requirePermission(u, 'write');
  const x = z
    .object({
      entityId: z.string(),
      entityType: z.enum(['guarantee', 'facility']),
      name: z.string().trim().min(1).max(200),
      kind: z.string().trim().min(1).max(100),
      version: z.number().int().positive(),
      notes: z.string().max(2000).default(''),
      mime: z.enum(['application/pdf', DOCX_MIME]),
      base64: z
        .string()
        .max(Math.ceil(MAX_DOCUMENT_BYTES / 3) * 4)
        .regex(/^[A-Za-z0-9+/]+={0,2}$/),
    })
    .parse(await c.req.json());
  let bytes: Buffer;
  try {
    bytes = await validateDocument(x.base64, x.mime);
  } catch {
    deny('קובץ לא תקין; ניתן להעלות PDF או DOCX ללא מאקרו', 422);
  }
  if (!bytes.length || bytes.length > MAX_DOCUMENT_BYTES)
    deny('גודל קובץ מרבי הוא 1MB; אפשר לקשר קובץ גדול ב־HTTPS', 422);
  if (
    !(await c.env.DB.prepare(
      'SELECT id FROM ' + (x.entityType === 'facility' ? 'facilities' : 'requests') + ' WHERE id=?',
    )
      .bind(x.entityId)
      .first())
  )
    deny('הרשומה לא נמצאה', 404);
  const id = crypto.randomUUID(),
    url = '/api/documents/' + id + '/file';
  const sha256 = Buffer.from(
    await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes)),
  ).toString('hex');
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO documents(id,entityType,entityId,name,kind,url,version,actor,notes) VALUES(?,?,?,?,?,?,?,?,?)',
    ).bind(id, x.entityType, x.entityId, x.name, x.kind, url, x.version, u.id, x.notes),
    c.env.DB.prepare(
      'INSERT INTO document_files(documentId,contentBase64,mime,size,sha256) VALUES(?,?,?,?,?)',
    ).bind(id, bytes.toString('base64'), x.mime, bytes.length, sha256),
    eventStatement(c.env.DB, {
      entityType: x.entityType,
      entityId: x.entityId,
      actor: u.id,
      action: 'העלאת קובץ מסמך',
      after: { id, name: x.name, kind: x.kind, size: bytes.length, sha256 },
      reason: x.notes || 'שמירת קובץ פרטי',
    }),
  ]);
  return c.json({ id, url }, 201);
});

documentWorkflow.post('/guarantees/:id/customer-signature', async (c) => {
  const u = c.get('user');
  requirePermission(u, 'write');
  const x = z
    .object({
      kind: kindSchema,
      version: z.number().int().positive(),
      sourceId: z.string(),
      documentId: z.string(),
      signerName: z.string().trim().min(1).max(200),
      signedOn: z.iso.date(),
      verified: z.literal(true),
      reason: z.string().trim().min(3).max(2000),
    })
    .parse(await c.req.json());
  const id = c.req.param('id');
  if (!(await getGuarantee(c.env.DB, id))) deny('הערבות לא נמצאה', 404);
  if (x.signedOn > today()) deny('תאריך חתימה אינו יכול להיות בעתיד', 422);
  const signatureId = crypto.randomUUID();
  await c.env.DB.batch(
    versionedStatements(c.env.DB, 'requests', id, x.version, [
      c.env.DB.prepare(
        'INSERT INTO customer_signatures(id,requestId,kind,sourceId,documentId,signerName,signedOn,termsJson,actor,reason) SELECT ?,requestId,?,?,?,?,?,termsJson,?,? FROM customer_document_terms WHERE requestId=?',
      ).bind(
        signatureId,
        x.kind,
        x.sourceId,
        x.documentId,
        x.signerName,
        x.signedOn,
        u.id,
        x.reason,
        id,
      ),
      eventStatement(c.env.DB, {
        entityType: 'guarantee',
        entityId: id,
        actor: u.id,
        action: 'אימות חתימת לקוח: ' + templateKinds[x.kind],
        after: { id: signatureId, ...x },
        reason: x.reason,
      }),
    ]),
  );
  return c.json({ id: signatureId }, 201);
});
