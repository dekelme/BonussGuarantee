import type { Database } from './runtime-env';
import { Hono } from 'hono';
import { z } from 'zod';
import { canRecordIssuanceEvidence, type IssuanceReadiness } from '../shared/issuance';
import { canReviewRecord, type Alert } from '../shared/domain';
import { eventStatement, getGuarantee, guardedStatements, versionedStatements } from './db';
import { deny, requirePermission, type AppContext } from './http';

export const issuance = new Hono<AppContext>();
export async function issuanceAlerts(db: Database, asOf: string): Promise<Alert[]> {
  const rows = await db
    .prepare(
      `SELECT i.*,r.version,r.status,c.name companyName,
    (SELECT id FROM documents WHERE entityType='guarantee' AND entityId=r.id AND kind='ערבות סופית' ORDER BY rowid DESC LIMIT 1) finalId
    FROM requests r JOIN issuance_readiness i ON i.requestId=r.id JOIN companies c ON c.id=r.companyId
    WHERE r.status IN ('approval','payment','ready')
      AND (i.wordingApproved=0 OR (r.status IN ('payment','ready') AND r.fronterId IS NOT NULL AND i.evidenceId IS NULL))`,
    )
    .all<
      IssuanceReadiness & {
        version: number;
        status: string;
        companyName: string;
        finalId: string | null;
      }
    >();
  return rows.results.map((x) => ({
    id: `issuance:${x.requestId}:${x.version}:${x.draftId ?? '-'}:${x.reviewId ?? '-'}:${x.finalId ?? '-'}`,
    entityId: x.requestId,
    title: !x.draftId
      ? 'חסר נוסח ערבות לבדיקה'
      : !x.wordingApproved
        ? 'נדרש אישור נוסח עדכני'
        : 'נדרש אימות מסמך חתום',
    detail: x.companyName,
    severity: x.status === 'ready' ? 'warning' : 'info',
    dueOn: asOf,
    owner: x.draftId && !x.wordingApproved ? 'מאשר עסקי' : 'תפעול ערבויות',
  }));
}
export function getIssuanceReadiness(db: Database, id: string) {
  return db
    .prepare('SELECT * FROM issuance_readiness WHERE requestId=?')
    .bind(id)
    .first<IssuanceReadiness>();
}
export function wordingReviewStatement(
  db: Database,
  requestId: string,
  input: {
    id: string;
    documentId: string;
    decision: 'approved' | 'rejected';
    actor: string;
    reference: string;
    reason: string;
  },
) {
  return db
    .prepare(
      'INSERT INTO wording_reviews(id,requestId,documentId,decision,termsJson,baseTermsJson,actor,reference,reason) SELECT ?,requestId,?,?,termsJson,baseTermsJson,?,?,? FROM customer_document_terms WHERE requestId=?',
    )
    .bind(
      input.id,
      input.documentId,
      input.decision,
      input.actor,
      input.reference,
      input.reason,
      requestId,
    );
}
issuance.get('/guarantees/:id/issuance', async (c) => {
  const id = c.req.param('id');
  const readiness = await getIssuanceReadiness(c.env.DB, id);
  if (!readiness) deny('הערבות לא נמצאה', 404);
  const reviews = await c.env.DB.prepare(
    'SELECT w.id,w.documentId,w.decision,u.name actor,w.reference,w.reason,w.createdAt,d.name documentName,d.version documentVersion FROM wording_reviews w JOIN users u ON u.id=w.actor JOIN documents d ON d.id=w.documentId WHERE w.requestId=? ORDER BY w.rowid DESC',
  )
    .bind(id)
    .all();
  return c.json({ readiness, reviews: reviews.results });
});
const evidenceSchema = z.object({
  version: z.number().int().positive(),
  documentId: z.string().min(1),
  reference: z.string().trim().min(1).max(200),
  reason: z.string().trim().min(3).max(2000),
});
issuance.post('/guarantees/:id/wording-review', async (c) => {
  const user = c.get('user');
  requirePermission(user, 'approve');
  const x = evidenceSchema
    .extend({ decision: z.enum(['approved', 'rejected']) })
    .parse(await c.req.json());
  const id = c.req.param('id'),
    g = await getGuarantee(c.env.DB, id);
  if (!g) deny('הערבות לא נמצאה', 404);
  if (!['draft', 'approval', 'payment', 'ready'].includes(g.status))
    deny('אישור נוסח זמין לפני הנפקה בלבד', 422);
  if (!canReviewRecord(user, g.createdBy)) deny('אישור נוסח דורש משתמש אחר מיוצר הבקשה', 403);
  const document = await c.env.DB.prepare(
    "SELECT actor FROM documents WHERE id=? AND entityType='guarantee' AND entityId=?",
  )
    .bind(x.documentId, id)
    .first<{ actor: string }>();
  if (!document) deny('המסמך אינו שייך לערבות', 422);
  if (!canReviewRecord(user, document.actor)) deny('מעלה הנוסח אינו יכול לאשר את הנוסח שהעלה', 403);
  const state = await getIssuanceReadiness(c.env.DB, id);
  if (state?.draftId !== x.documentId) deny('יש לבדוק את גרסת הנוסח האחרונה שקושרה', 422);
  if (state.wordingApproved) deny('הנוסח הנוכחי כבר אושר. לבדיקה חדשה יש לצרף נוסח חדש.', 409);
  const reviewId = crypto.randomUUID();
  await c.env.DB.batch(
    versionedStatements(c.env.DB, 'requests', id, x.version, [
      wordingReviewStatement(c.env.DB, id, { ...x, id: reviewId, actor: user.id }),
      eventStatement(c.env.DB, {
        entityType: 'guarantee',
        entityId: id,
        actor: user.id,
        action: x.decision === 'approved' ? 'אישור נוסח חיצוני' : 'דחיית נוסח חיצוני',
        after: { id: reviewId, ...x },
        reason: x.reason,
      }),
    ]),
  );
  return c.json({ id: reviewId }, 201);
});
issuance.post('/guarantees/:id/issuance-evidence', async (c) => {
  const user = c.get('user');
  requirePermission(user, 'write');
  const x = evidenceSchema
    .extend({ reviewId: z.string().min(1), verified: z.literal(true) })
    .parse(await c.req.json());
  const id = c.req.param('id'),
    g = await getGuarantee(c.env.DB, id);
  if (!g) deny('הערבות לא נמצאה', 404);
  if (!canRecordIssuanceEvidence(g.status))
    deny('אפשר לאמת את המסמך הסופי לאחר אישור הבקשה ולפני רישום ההנפקה', 422);
  const state = await getIssuanceReadiness(c.env.DB, id);
  if (!state?.wordingApproved || state.reviewId !== x.reviewId)
    deny('נדרש אישור לגרסת הנוסח ולתנאי הערבות הנוכחיים', 422);
  const document = await c.env.DB.prepare(
    "SELECT id FROM documents WHERE id=? AND entityType='guarantee' AND entityId=? AND kind='ערבות סופית'",
  )
    .bind(x.documentId, id)
    .first();
  if (!document) deny('יש לבחור מסמך מסוג ערבות סופית השייך לערבות זו', 422);
  const evidenceId = crypto.randomUUID();
  await c.env.DB.batch(
    versionedStatements(
      c.env.DB,
      'requests',
      id,
      x.version,
      guardedStatements(
        c.env.DB,
        'SELECT 1 FROM issuance_readiness WHERE requestId=? AND reviewId=? AND wordingApproved=1',
        [id, x.reviewId],
        [
          c.env.DB.prepare(
            'INSERT INTO issuance_evidence(id,requestId,reviewId,documentId,actor,reference) VALUES(?,?,?,?,?,?)',
          ).bind(evidenceId, id, x.reviewId, x.documentId, user.id, x.reference),
          eventStatement(c.env.DB, {
            entityType: 'guarantee',
            entityId: id,
            actor: user.id,
            action: 'אימות מסמך חתום חיצוני',
            after: { id: evidenceId, ...x },
            reason: x.reason,
          }),
        ],
      ),
    ),
  );
  return c.json({ id: evidenceId }, 201);
});
