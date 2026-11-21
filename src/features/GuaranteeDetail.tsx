import { WorkflowChecklist } from './WorkflowChecklist';
import type {
  WorkflowCheck,
  WorkflowChecklist as Checklist,
} from '../../shared/workflow-checklist';
import { ResourceReference } from '../components/ResourceReference';
import { ReviewPanel } from './ReviewPanel';
import type { ReviewState } from '../../shared/reviews';
import { updateView, useQueryState } from '../lib/query-state';
import { DocumentsPanel } from './DocumentsPanel';
import { DocumentWorkflowPanel } from './DocumentWorkflowPanel';
import { IssuancePanel } from './IssuancePanel';
import { AmendmentsPanel } from './AmendmentsPanel';
import { HistoryPanel } from './HistoryPanel';
import { useState, useEffect, useRef, type FormEvent } from 'react';
import { ArrowLeft, ExternalLink, FileText, CheckCircle2 } from 'lucide-react';
import {
  type Guarantee,
  type AuditEvent,
  type DocumentLink,
  type Bootstrap,
  type ChangeInput,
  guaranteeTypes,
  can,
  canReviewRecord,
  availableActions,
  actionLabels,
} from '../../shared/domain';
import { api, useApi } from '../lib/api';
import { money, date } from '../lib/format';
import { Modal, Field, ErrorBox, Loading, Badge, Progress } from '../components/ui';
import { GuaranteeIndexation } from './Indexation';
import { GuaranteeAgent } from './AgentCommissions';
import { NewGuarantee } from './NewGuarantee';
import { CustomerCredit } from './CustomerCredit';
import { ManualFeeForm } from './ManualFeeForm';
import { isReleaseAction, releaseEligibleOn } from '../../shared/release';
import { today } from '../../shared/domain';
const workflowActions: Record<string, ChangeInput['action']> = {
  submission: 'submit',
  approval: 'approve',
  payment: 'payment',
  committee: 'reviewCommittee',
};
const nextWorkflowItems: Partial<Record<Guarantee['status'], string[]>> = {
  draft: ['facility', 'request', 'submission'],
  approval: ['facility', 'request', 'reviews', 'committee', 'approval'],
  payment: ['facility', 'reviews', 'payment'],
  ready: ['facility', 'reviews', 'request', 'draft', 'fees', 'assignment', 'wording', 'evidence'],
};
export function GuaranteeDetail({
  id,
  bootstrap,
  revision,
  onClose,
  onChanged,
  onReuse,
}: {
  id: string;
  bootstrap: Bootstrap;
  revision: number;
  onClose: () => void;
  onChanged: () => void;
  onReuse: (source: Guarantee) => void;
}) {
  const { data, error, loading } = useApi<{
    guarantee: Guarantee;
    workflow: Checklist;
    reviews: ReviewState;
    events: AuditEvent[];
    documents: DocumentLink[];
  }>(`/guarantees/${encodeURIComponent(id)}`, revision);
  const [tab, setTab] = useQueryState('guarantee.tab', 'workflow', [
    'workflow',
    'details',
    'pricing',
    'indexation',
    'agent',
    'issuance',
    'reviews',
    'changes',
    'documents',
    'history',
  ]);
  const [action, setAction] = useState<ChangeInput['action']>();
  const actionForm = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (action) actionForm.current?.scrollIntoView({ block: 'nearest' });
  }, [action]);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [editingDraft, setEditingDraft] = useState(false);
  const g = data?.guarantee;
  const role = bootstrap.user.role;
  const facility = bootstrap.facilities.find((f) => f.id === g?.facilityId);
  const restrictions = facility?.committeeRequired ? facility.committee?.restrictions : '';
  const actions = g
    ? availableActions(g.status, role).filter(
        (a) =>
          (!['approve', 'reject', 'sendBack'].includes(a) ||
            canReviewRecord(bootstrap.user, g.createdBy)) &&
          (a !== 'approve' || !restrictions || can(role, 'sensitive')) &&
          (a !== 'reviewCommittee' || !!facility?.committeeRequired) &&
          a !== 'amend',
      )
    : [];
  const next = actions.find((a) => ['submit', 'approve', 'payment', 'issue'].includes(a));
  const additional = actions.filter((a) => a !== next);
  function openAction(wanted: ChangeInput['action']) {
    setAction(wanted);
    setActionError('');
  }
  const canOpenCheck = (item: WorkflowCheck) =>
    item.target !== 'action' ||
    (actions.includes(workflowActions[item.id]) &&
      (!['approval', 'payment'].includes(item.id) || !!data?.reviews.ready));
  function openCheck(item: WorkflowCheck) {
    if (!g || !canOpenCheck(item)) return;
    if (item.target === 'facility')
      updateView({ guarantee: undefined, facility: g.facilityId }, 'push');
    else if (item.target === 'action') openAction(workflowActions[item.id]);
    else setTab(item.target);
  }
  async function saveAction(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!action || !g) return;
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setActionError('');
    try {
      await api(`/guarantees/${encodeURIComponent(id)}/actions`, {
        version: g.version,
        action,
        reason: form.get('reason'),
        reference: form.get('reference') ?? '',
        ...(action === 'external' ? { externalNumber: form.get('externalNumber') } : {}),
      });
      setAction(undefined);
      onChanged();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (editingDraft && g)
    return (
      <NewGuarantee
        bootstrap={bootstrap}
        initial={g}
        onClose={() => setEditingDraft(false)}
        onSaved={() => {
          setEditingDraft(false);
          onChanged();
        }}
      />
    );
  return (
    <Modal
      title={g?.number ?? 'כרטיס בקשת ערבות'}
      subtitle={g ? `${g.companyName} · ${guaranteeTypes[g.type]}` : ''}
      onClose={onClose}
      wide
    >
      {loading ? (
        <Loading />
      ) : error ? (
        <ErrorBox message={error} />
      ) : (
        g && (
          <>
            <div className="detail-hero">
              <div>
                <span>סכום הערבות</span>
                <strong>{money(g.principalMinor)}</strong>
                <small>{g.beneficiaryName}</small>
              </div>
              <Badge status={g.status} />
              <div className="detail-end">
                <span>בתוקף עד</span>
                <strong>{date(g.endsOn)}</strong>
              </div>
            </div>
            <div className="detail-progress">
              <Progress status={g.status} full />
            </div>
            {g.number && can(role, 'write') && (
              <div className="request-reuse">
                <button type="button" className="button secondary" onClick={() => onReuse(g)}>
                  בקשה חדשה על בסיס ערבות זו
                </button>
              </div>
            )}
            <div className="tabs">
              {[
                ['workflow', 'תהליך הטיפול'],
                ['details', 'פרטי הערבות'],
                ['pricing', 'תמחור'],
                ['indexation', 'הצמדה'],
                ['agent', 'סוכן ועמלות'],
                ['issuance', 'נוסח והנפקה'],
                ['reviews', 'אישורים חיתומיים ומשפטיים'],
                ['documents', `מסמכים (${data!.documents.length})`],
                ['changes', 'שינויים והחזרה'],
                ['history', 'היסטוריית פעולות'],
              ].map(([k, label]) => (
                <button className={tab === k ? 'active' : ''} key={k} onClick={() => setTab(k)}>
                  {label}
                </button>
              ))}
            </div>
            <div className="modal-body detail-body">
              <ErrorBox message={actionError} />
              {tab === 'workflow' && (
                <WorkflowChecklist
                  checklist={data!.workflow}
                  priority={nextWorkflowItems[g.status] ?? []}
                  canOpen={canOpenCheck}
                  onOpen={openCheck}
                  onIssue={
                    next === 'issue' && data!.workflow.readyToIssue
                      ? () => openAction('issue')
                      : undefined
                  }
                />
              )}

              {tab === 'reviews' && (
                <ReviewPanel
                  guarantee={g}
                  user={bootstrap.user}
                  state={data!.reviews}
                  onChanged={onChanged}
                  onDocuments={() => setTab('documents')}
                  facility={bootstrap.facilities.find((facility) => facility.id === g.facilityId)}
                  onFacility={() =>
                    updateView({ guarantee: undefined, facility: g.facilityId }, 'push')
                  }
                />
              )}
              {tab !== 'reviews' && !data!.reviews.ready && (
                <p className="info-box">
                  נדרשת השלמת הבדיקות לפני מעבר לתשלום.{' '}
                  <button className="button secondary" onClick={() => setTab('reviews')}>
                    צפייה באישורים ובהערות
                  </button>
                </p>
              )}
              {tab === 'issuance' && (
                <IssuancePanel
                  guarantee={g}
                  documents={data!.documents}
                  user={bootstrap.user}
                  revision={revision}
                  onChanged={onChanged}
                  onDocuments={() => setTab('documents')}
                />
              )}
              {tab === 'agent' && (
                <GuaranteeAgent id={id} user={bootstrap.user} onChanged={onChanged} />
              )}
              {tab === 'indexation' && (
                <GuaranteeIndexation guarantee={g} user={bootstrap.user} onChanged={onChanged} />
              )}
              {tab === 'details' && (
                <>
                  <dl className="details-grid">
                    {[
                      ['לקוח / בעל מסגרת', g.ownerName ?? g.companyName],
                      ['חברה נערבת', g.companyName],
                      [
                        'ענף משק עיקרי',
                        g.industrySector === 'אחר'
                          ? (g.industryOther ?? 'אחר')
                          : (g.industrySector ?? 'לא הוזן'),
                      ],
                      ['חברה ערבה', g.guarantorName ?? 'לא הוזנה'],
                      ['ח.פ. חברה ערבה', g.guarantorRegistration ?? '—'],
                      ['קבוצה בעסקה', g.groupSnapshot ?? 'לא נשמרה בעת ההקמה (רשומה קודמת)'],
                      ['מזהה עסקה', g.id],
                      ['מסגרת', g.facilityName],
                      ['מוטב', g.beneficiaryName],
                      ['סוג הערבות', guaranteeTypes[g.type]],
                      ['תחילת תוקף', date(g.startsOn)],
                      ['תאריך הנפקה', g.issuedAt ? date(g.issuedAt.slice(0, 10)) : 'טרם הונפקה'],
                      ['התראה ייעודית', g.alertOn ? date(g.alertOn) : 'לא הוגדרה'],
                      ['סיום תוקף', date(g.endsOn)],
                      ['שחרור צפוי', date(g.releaseOn)],
                      ['ימי חילוט', String(g.claimDays)],
                      [
                        g.status === 'claimed'
                          ? 'שחרור חילוט אפשרי החל מ־'
                          : 'שחרור אוטומטי החל מ־',
                        date(releaseEligibleOn(g)),
                      ],
                      ['חשיפה משוערכת', money(g.indexedMinor)],
                      ['מספר חוזה', g.contractNumber || '—'],
                      ['מספר פרונטר', g.externalNumber || '—'],
                      ['מזהה Fireberry', g.crmReference || '—'],
                    ].map(([k, v]) => (
                      <div key={k}>
                        <dt>{k}</dt>
                        <dd>{v}</dd>
                      </div>
                    ))}
                  </dl>
                  {g.folderUrl && (
                    <ResourceReference reference={g.folderUrl} className="document-link">
                      <FileText size={18} />
                      לתיקיית המסמכים
                      <ExternalLink size={15} />
                    </ResourceReference>
                  )}
                  {g.notes && <p className="form-note">{g.notes}</p>}
                  {g.status === 'expired' && !g.releasedAt && (
                    <p className="form-note">
                      ערבות ללא חילוט פתוח משתחררת אוטומטית בבדיקת השחרור הקרובה.
                    </p>
                  )}
                  {g.status === 'claimed' && (
                    <p className="form-note">
                      המסגרת נשארת תפוסה עד להשלמת בירור החילוט והסדרת החשיפה.
                    </p>
                  )}
                </>
              )}
              {tab === 'pricing' && (
                <>
                  {can(role, 'documents') && (
                    <div className="inline-actions">
                      <a
                        className="button primary"
                        href={`/api/guarantees/${encodeURIComponent(g.id)}/payment-notice`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        תדפיס עמלות ללקוח
                      </a>
                      <a
                        className="button secondary"
                        href={`/api/guarantees/${encodeURIComponent(g.id)}/payment-notice?view=internal`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        דוח בקרה פנימי
                      </a>
                      <button className="button secondary" onClick={() => setTab('documents')}>
                        לנספח העמלות ולמסמכים
                      </button>
                    </div>
                  )}
                  <p className="form-note">
                    תמונת התמחור שנשמרה בעת יצירת הבקשה. שינויים בסכום או בתקופה מתועדים בנפרד ואינם
                    משנים את התמחור המקורי.
                  </p>
                  <div className="price-breakdown">
                    {[
                      ['קרן בעת התמחור', money(g.pricing.principalMinor)],
                      ['ימי ערבות', `${g.pricing.days} · בסיס ${g.pricing.basis}`],
                      ['שיעור שנתי', `${g.pricing.annualRateBps / 100}%`],
                      ['עמלה מחושבת', money(g.pricing.calculatedMinor)],
                      [
                        g.pricing.manualFee ? 'עמלה ידנית שאושרה' : 'עמלה לאחר מינימום',
                        money(g.pricing.feeMinor),
                      ],
                      ['עמלת מסמכים', money(g.pricing.documentFeeMinor)],
                      ['מע״מ', money(g.pricing.vatMinor)],
                      ['סך לתשלום', money(g.pricing.totalMinor)],
                    ].map(([k, v]) => (
                      <div key={k}>
                        <span>{k}</span>
                        <b>{v}</b>
                      </div>
                    ))}
                  </div>
                  {g.pricing.manualFee && (
                    <p className="form-note">נימוק התמחור החריג: {g.pricing.manualFee.reason}</p>
                  )}
                  {can(role, 'sensitive') &&
                    g.facilityKind !== 'standalone' &&
                    ['draft', 'approval'].includes(g.status) && (
                      <ManualFeeForm guarantee={g} onChanged={onChanged} />
                    )}
                  <CustomerCredit
                    guarantee={g}
                    role={role}
                    revision={revision}
                    onChanged={onChanged}
                  />
                </>
              )}
              {tab === 'documents' && (
                <>
                  <DocumentWorkflowPanel
                    guarantee={g}
                    user={bootstrap.user}
                    documents={data!.documents}
                    revision={revision}
                    onSaved={onChanged}
                  />
                  <DocumentsPanel
                    entityId={id}
                    entityType="guarantee"
                    documents={data!.documents}
                    editable={can(role, 'write')}
                    onSaved={onChanged}
                  />
                </>
              )}
              {tab === 'history' && (
                <HistoryPanel entityType="guarantee" entityId={id} revision={revision} />
              )}
              {tab === 'changes' && (
                <AmendmentsPanel
                  guarantee={g}
                  user={bootstrap.user}
                  revision={revision}
                  onSaved={onChanged}
                />
              )}
              {action && (
                <form ref={actionForm} onSubmit={saveAction} className="action-form">
                  <h3>{actionLabels[action]}</h3>
                  {action === 'payment' && tab !== 'pricing' && (
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => setTab('pricing')}
                    >
                      הצגת סכום לתשלום ויתרת זכות
                    </button>
                  )}
                  {restrictions && <p className="form-note">מגבלות ועדה לבדיקה: {restrictions}</p>}
                  {action === 'issue' && (
                    <p className="form-note">
                      פעולה זו מקצה מספר מערכת ורושמת ערבות כפעילה. היא אינה חותמת או שולחת מסמך
                      ערבות משפטי.
                    </p>
                  )}
                  <div className="form-grid">
                    <Field label="נימוק / תיעוד הפעולה *">
                      <textarea name="reason" required minLength={3} rows={2} />
                    </Field>
                    {(['return', 'claim', 'settleClaim', 'reviewCommittee'].includes(action) ||
                      (restrictions && action === 'approve')) && (
                      <Field label="מספר אסמכתה *">
                        <input name="reference" required />
                      </Field>
                    )}
                    {action === 'external' && (
                      <Field label="מספר ערבות אצל הפרונטר">
                        <input name="externalNumber" required defaultValue={g.externalNumber} />
                      </Field>
                    )}
                  </div>
                  <div className="button-group">
                    <button className="button primary" disabled={busy}>
                      {busy ? 'שומר…' : 'אישור הפעולה'}
                      <CheckCircle2 size={16} />
                    </button>
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => setAction(undefined)}
                    >
                      ביטול
                    </button>
                  </div>
                </form>
              )}
            </div>
            <footer className="detail-footer">
              {g.status === 'draft' &&
                can(role, 'write') &&
                (g.createdBy === bootstrap.user.id || ['admin', 'manager'].includes(role)) && (
                  <button className="button secondary" onClick={() => setEditingDraft(true)}>
                    תיקון פרטי הבקשה
                  </button>
                )}
              {next && can(role, next === 'approve' ? 'approve' : 'write') && (
                <button
                  className="button primary"
                  disabled={
                    (['approve', 'payment', 'issue'].includes(next) && !data!.reviews.ready) ||
                    (next === 'issue' && !data!.workflow.readyToIssue)
                  }
                  onClick={() => openAction(next)}
                >
                  {actionLabels[next]}
                  <ArrowLeft size={16} />
                </button>
              )}
              {additional.length > 0 && (
                <select
                  aria-label="פעולות נוספות"
                  value=""
                  onChange={(e) => {
                    setAction(e.target.value as ChangeInput['action']);
                    setActionError('');
                  }}
                >
                  <option value="">פעולות נוספות</option>
                  {additional.map((a) => (
                    <option
                      key={a}
                      value={a}
                      disabled={isReleaseAction(a) && today() < releaseEligibleOn(g)}
                    >
                      {actionLabels[a as ChangeInput['action']]}
                      {isReleaseAction(a) && today() < releaseEligibleOn(g)
                        ? ` — החל מ־${date(releaseEligibleOn(g))}`
                        : ''}
                    </option>
                  ))}
                </select>
              )}
              <small>כל פעולה נשמרת בהיסטוריית הערבות</small>
            </footer>
          </>
        )
      )}
    </Modal>
  );
}
