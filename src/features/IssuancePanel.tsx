import { SearchableSelect } from '../components/SearchableSelect';
import { ResourceReference } from '../components/ResourceReference';
import { useState, type FormEvent } from 'react';
import {
  can,
  canReviewRecord,
  type Bootstrap,
  type DocumentLink,
  type Guarantee,
} from '../../shared/domain';
import {
  canRecordIssuanceEvidence,
  type IssuanceReadiness,
  type WordingReview,
} from '../../shared/issuance';
import { api, useApi } from '../lib/api';
import { datetime } from '../lib/format';
import { ErrorBox, Field, Loading } from '../components/ui';

export function IssuancePanel({
  guarantee: g,
  documents,
  user,
  revision,
  onChanged,
  onDocuments,
  workflowTarget,
}: {
  guarantee: Guarantee;
  documents: DocumentLink[];
  user: Bootstrap['user'];
  revision: number;
  onChanged: () => void;
  onDocuments: () => void;
  workflowTarget?: string;
}) {
  const { data, loading, error } = useApi<{
    readiness: IssuanceReadiness;
    reviews: WordingReview[];
  }>(`/guarantees/${encodeURIComponent(g.id)}/issuance`, revision);
  const [busy, setBusy] = useState(false),
    [saveError, setSaveError] = useState('');
  const state = data?.readiness;
  const draft = documents.find((d) => d.id === state?.draftId);
  const signed = documents.find((d) => d.id === state?.signedDocumentId);
  const beforeIssue = ['draft', 'approval', 'payment', 'ready'].includes(g.status);
  const canReview =
    beforeIssue &&
    !state?.wordingApproved &&
    can(user.role, 'approve') &&
    canReviewRecord(user, g.createdBy) &&
    draft &&
    canReviewRecord(user, draft.actorId);
  async function save(
    event: FormEvent<HTMLFormElement>,
    kind: 'wording-review' | 'issuance-evidence',
  ) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setSaveError('');
    try {
      await api(`/guarantees/${encodeURIComponent(g.id)}/${kind}`, {
        version: g.version,
        reference: form.get('reference'),
        reason: form.get('reason'),
        ...(kind === 'wording-review'
          ? { documentId: draft?.id, decision: form.get('decision') }
          : {
              documentId: form.get('documentId'),
              reviewId: state?.reviewId,
              verified: form.get('verified') === 'on',
            }),
      });
      onChanged();
    } catch (e) {
      setSaveError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (loading) return <Loading />;
  if (error || !state) return <ErrorBox message={error || 'לא ניתן לטעון את מצב ההנפקה'} />;
  return (
    <>
      <p className="form-note" data-workflow-target={workflowTarget} tabIndex={-1}>
        טיוטת הערבות ניתנת להפקה בלשונית מסמכים. הלקוח מאשר את הנוסח בחתימה, והמסמך המחייב נחתם מחוץ
        למערכת בידי הגורם המנפיק. כאן מתעדים את בדיקת הנוסח ואת המסמך הסופי החתום.
      </p>
      {can(user.role, 'documents') && (
        <a
          className="button secondary"
          href={`/api/guarantees/${encodeURIComponent(g.id)}/signer-checklist`}
          target="_blank"
          rel="noreferrer"
        >
          תדפיס בדיקות לחותם
        </a>
      )}
      <dl className="details-grid">
        <div>
          <dt>גרסת הנוסח האחרונה</dt>
          <dd>
            {draft ? (
              <ResourceReference reference={draft.url} record={{ kind: 'document', id: draft.id }}>
                {draft.name} · גרסה {draft.version}
              </ResourceReference>
            ) : (
              'יש לקשר טיוטת ערבות או נוסח ערבות'
            )}
          </dd>
        </div>
        <div>
          <dt>אישור נוסח</dt>
          <dd>
            {state.wordingApproved
              ? 'מאושר לתנאי הערבות הנוכחיים'
              : state.decision === 'rejected'
                ? 'הנוסח נדחה — נדרש תיקון ואישור'
                : 'נדרש אישור לגרסה ולתנאים הנוכחיים'}
          </dd>
        </div>
        <div>
          <dt>מסמך חתום</dt>
          <dd>
            {signed && state.wordingApproved ? (
              <ResourceReference
                reference={signed.url}
                record={{ kind: 'document', id: signed.id }}
              >
                {signed.name} · גרסה {signed.version}
              </ResourceReference>
            ) : g.fronterId ? (
              'טרם אומת מסמך חתום לנוסח המאושר'
            ) : (
              'תיעוד מסמך סופי אופציונלי בערבות ללא פרונטר'
            )}
          </dd>
        </div>
      </dl>
      <button className="button secondary" onClick={onDocuments}>
        פתיחת מסמכים וקישור גרסה
      </button>
      <ErrorBox message={saveError} />
      {beforeIssue && draft && !canReview && !state.wordingApproved && (
        <p className="form-note">
          נדרש אישור של מאשר או מנהל עסקי, שאינו יוצר הבקשה ואינו מעלה הנוסח.
        </p>
      )}
      {canReview && (
        <form
          className="record-form"
          data-workflow-target="wording"
          tabIndex={-1}
          onSubmit={(e) => save(e, 'wording-review')}
        >
          <h3>בדיקת הנוסח האחרון</h3>
          <div className="form-grid">
            <Field label="החלטה">
              <SearchableSelect label="החלטה" name="decision">
                <option value="approved">אישור הנוסח</option>
                <option value="rejected">דחיית הנוסח</option>
              </SearchableSelect>
            </Field>
            <ReviewFields />
          </div>
          <button className="button primary" disabled={busy}>
            {busy ? 'שומר…' : 'שמירת החלטה'}
          </button>
        </form>
      )}
      {canRecordIssuanceEvidence(g.status) &&
        !!state.wordingApproved &&
        can(user.role, 'write') && (
          <form
            className="record-form"
            data-workflow-target="evidence"
            tabIndex={-1}
            onSubmit={(e) => save(e, 'issuance-evidence')}
          >
            <h3>{g.fronterId ? 'אימות המסמך החתום אצל הפרונטר' : 'אימות מסמך סופי (אופציונלי)'}</h3>
            <div className="form-grid">
              <Field label="מסמך ערבות סופית">
                <SearchableSelect
                  label="מסמך ערבות סופית"
                  name="documentId"
                  required
                  defaultValue=""
                >
                  <option value="" disabled>
                    בחירת מסמך מקושר
                  </option>
                  {documents
                    .filter((d) => d.kind === 'ערבות סופית')
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} · גרסה {d.version}
                      </option>
                    ))}
                </SearchableSelect>
              </Field>
              <ReviewFields />
            </div>
            <label className="check-line">
              <input type="checkbox" name="verified" required />
              בדקתי שהמסמך חתום ותואם לנוסח המאושר ולתנאי הערבות
            </label>
            <button className="button primary" disabled={busy}>
              {busy ? 'שומר…' : 'תיעוד אימות מסמך חתום'}
            </button>
          </form>
        )}
      {!!data?.reviews.length && (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>נוסח</th>
                <th>החלטה</th>
                <th>בודק</th>
                <th>אסמכתה</th>
                <th>מועד</th>
              </tr>
            </thead>
            <tbody>
              {data.reviews.map((r) => (
                <tr key={r.id}>
                  <td>
                    {r.documentName} · {r.documentVersion}
                  </td>
                  <td>
                    {r.decision === 'approved' ? 'אושר' : 'נדחה'}
                    <small>{r.reason}</small>
                  </td>
                  <td>{r.actor}</td>
                  <td>{r.reference}</td>
                  <td>{datetime(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
function ReviewFields() {
  return (
    <>
      <Field label="אסמכתה">
        <input name="reference" required maxLength={200} />
      </Field>
      <Field label="הערת בדיקה">
        <textarea name="reason" required minLength={3} maxLength={2000} rows={2} />
      </Field>
    </>
  );
}
