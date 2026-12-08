import type { Database } from './runtime-env';
import { requestSchema, validateFacility, type Guarantee } from '../shared/domain';
import type { ReviewState } from '../shared/reviews';
import type { WorkflowCheck, WorkflowChecklist } from '../shared/workflow-checklist';
import { getFacility } from './db';
import { getIssuanceReadiness } from './issuance';
import { getDocumentProfile } from './document-workflow';

/** Uses the same live views and facility checks as the transition guards. No inferred signatures. */
export async function getWorkflowChecklist(
  db: Database,
  g: Guarantee,
  reviews: ReviewState,
): Promise<WorkflowChecklist> {
  if (!['draft', 'approval', 'payment', 'ready'].includes(g.status))
    return { items: [], readyForNumber: false, readyToIssue: false };
  const [facility, issuance, profile, signatures, creator, flags] = await Promise.all([
    getFacility(db, g.facilityId),
    getIssuanceReadiness(db, g.id),
    getDocumentProfile(db, g.id),
    db
      .prepare('SELECT DISTINCT kind FROM current_customer_signatures WHERE requestId=?')
      .bind(g.id)
      .all<{ kind: string }>(),
    db
      .prepare('SELECT name FROM users WHERE id=?')
      .bind(g.createdBy ?? '')
      .first<{ name: string }>(),
    db
      .prepare('SELECT customerWorkflow FROM requests WHERE id=?')
      .bind(g.id)
      .first<{ customerWorkflow: number }>(),
  ]);
  const operator = creator?.name ?? 'תפעול';
  const items: WorkflowCheck[] = [];
  const add = (
    id: string,
    label: string,
    done: boolean,
    owner: string,
    target: WorkflowCheck['target'],
    detail = '',
    optional = false,
  ) => items.push({ id, label, done, owner, target, detail, optional });
  if (flags?.customerWorkflow) {
    for (const [kind, label] of [
      ['request', 'בקשה חתומה מהלקוח'],
      ['draft', 'נוסח שאושר בחתימת הלקוח'],
      ['fees', 'נספח עמלות חתום'],
      ...(profile.data.assignmentRequired ? [['assignment', 'המחאת זכות חתומה']] : []),
    ])
      add(
        kind,
        label,
        signatures.results.some((s) => s.kind === kind),
        operator,
        'documents',
        kind === 'fees'
          ? 'אפשר לתעד את הנספח החתום גם לאחר ההנפקה'
          : 'נדרשת חתימה תקפה לתנאי הבקשה',
        kind === 'fees',
      );
  }
  const parsed = requestSchema.safeParse(g);
  const failures =
    facility && parsed.success
      ? validateFacility(
          parsed.data,
          facility,
          g.status === 'draft' || g.capacityException === 'requested' ? 0 : g.principalMinor,
        ).filter(
          (check) =>
            !check.pass &&
            !(
              check.id === 'capacity' &&
              (g.capacityException === 'approved' || g.capacityException === 'requested')
            ),
        )
      : [{ label: 'פרטי מסגרת או בקשה חסרים' }];
  add(
    'facility',
    'עמידה בתנאי המסגרת ובאישור הוועדה',
    failures.length === 0,
    'מנהל עסקי',
    'facility',
    failures.map((f) => f.label).join(' · '),
  );
  if (facility?.committeeRequired && facility.committee?.restrictions.trim())
    add(
      'committee',
      'בדיקת מגבלות ועדה',
      g.committeeApprovalId === facility.committee.id && !!g.committeeReviewReference,
      'מנהל עסקי',
      'action',
      facility.committee.restrictions,
    );
  add('submission', 'הגשת הבקשה לאישור', g.status !== 'draft', operator, 'action');
  add(
    'reviews',
    'בדיקות חיתום ומשפט שנדרשו',
    !!reviews.ready,
    reviews.tasks
      .filter((t) => !t.decision || t.current === 0)
      .map((t) => t.assigneeName)
      .join(', ') || 'חיתום / משפטי',
    'reviews',
    !reviews.current && reviews.roundId ? 'יש לחדש את הבדיקה שסומנה בכרטיס האישורים' : '',
  );
  add(
    'approval',
    'אישור עסקי',
    g.status === 'payment' || g.status === 'ready',
    'מאשר / מנהל',
    'action',
    g.capacityException === 'requested' ? 'נדרש אישור מנהל מתועד לחריגה מהקפסיטי' : '',
  );
  add(
    'payment',
    'תיעוד תשלום',
    g.status === 'ready',
    operator,
    'action',
    'ניתן להשלים גם אחרי ההנפקה',
    true,
  );
  add('wording', 'אישור נוסח להנפקה', !!issuance?.wordingApproved, 'מאשר / מנהל', 'issuance');
  add(
    'evidence',
    g.fronterId ? 'אסמכתת הנפקה ומסמך חתום מהפרונטר' : 'אסמכתת הנפקה ומסמך חתום',
    !!issuance?.evidenceId,
    operator,
    'issuance',
    g.fronterId ? '' : 'אופציונלי בערבות ללא פרונטר',
    !g.fronterId,
  );
  const readyForNumber =
    ['payment', 'ready'].includes(g.status) &&
    items.every((item) => item.done || item.optional || item.id === 'evidence');
  return {
    items,
    readyForNumber,
    readyToIssue: readyForNumber && (!g.fronterId || !!issuance?.evidenceId),
  };
}
