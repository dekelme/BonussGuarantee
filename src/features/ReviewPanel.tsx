import { SearchableSelect } from '../components/SearchableSelect';
import { useEffect, useState, type FormEvent } from 'react';
import {
  can,
  canReviewRecord,
  guaranteeTypes,
  type Guarantee,
  type Facility,
  type User,
} from '../../shared/domain';
import {
  canReviewScope,
  canDecideReview,
  reviewScopes,
  type ReviewScope,
  type ReviewState,
  type ReviewTask,
} from '../../shared/reviews';
import { api, useApi } from '../lib/api';
import { date, money } from '../lib/format';
import { ErrorBox, Field, Loading } from '../components/ui';

export function ReviewTaskRows({ tasks }: { tasks: ReviewTask[] }) {
  return (
    <div className="table-scroll">
      <table className="data-table">
        <thead>
          <tr>
            <th>שלב</th>
            <th>אחראי</th>
            <th>מצב</th>
            <th>החלטה בידי</th>
            <th>מועד</th>
            <th>הערות</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((t) => (
            <tr key={t.id}>
              <td>{reviewScopes[t.scope]}</td>
              <td>{t.assigneeName}</td>
              <td>
                {t.current === 0
                  ? 'נדרשת בדיקה מחדש'
                  : t.decision === 'approved'
                    ? 'אושר'
                    : t.decision === 'returned'
                      ? 'הוחזר להבהרות'
                      : 'ממתין לבדיקה'}
              </td>
              <td>{t.actorName ?? '—'}</td>
              <td>{t.decidedAt ? new Date(t.decidedAt).toLocaleString('he-IL') : '—'}</td>
              <td>{t.reason ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function ReviewPanel({
  guarantee: g,
  user,
  state,
  onChanged,
  onDocuments,
  facility,
  onFacility,
  workflowTarget,
}: {
  guarantee: Guarantee;
  user: User;
  state: ReviewState;
  onChanged: () => void;
  onDocuments: () => void;
  facility?: Facility;
  onFacility: () => void;
  workflowTarget?: { id: string };
}) {
  const reviewers = useApi<User[]>('/reviewers');
  const [selected, setSelected] = useState<Partial<Record<ReviewScope, string>>>(() =>
    Object.fromEntries(
      state.tasks
        .filter((t) => t.current === 0 || t.decision === 'returned')
        .map((t) => [t.scope, t.assigneeId]),
    ),
  );
  const [reason, setReason] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [decisionTask, setDecisionTask] = useState<ReviewTask>();
  const [decision, setDecision] = useState<'approved' | 'returned'>('approved');
  const [comment, setComment] = useState('');
  const prePayment = ['draft', 'approval'].includes(g.status);
  const afterApproval = ['payment', 'ready'].includes(g.status);
  const retainedScopes = new Set(
    state.tasks.filter((t) => t.current && t.decision === 'approved').map((t) => t.scope),
  );
  const selectedTasks = Object.entries(selected)
    .filter(([scope, id]) => id && !retainedScopes.has(scope as ReviewScope))
    .map(([scope, assigneeId]) => ({ scope, assigneeId }));
  useEffect(() => {
    if (workflowTarget?.id !== 'reviews' || !(prePayment || afterApproval) || state.returned)
      return;
    const task = state.tasks.find(
      (t) => t.current && !t.decision && canDecideReview(user, t, g.createdBy),
    );
    if (task) setDecisionTask(task);
  }, [workflowTarget, prePayment, afterApproval, state, user, g.createdBy]);
  const reopening = afterApproval && ['manager', 'admin'].includes(user.role);
  const mayConfigure =
    (prePayment || reopening) &&
    can(user.role, 'write') &&
    (user.id === g.createdBy || ['manager', 'admin'].includes(user.role));
  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/guarantees/${g.id}/reviews`, {
        version: g.version,
        reason,
        tasks: selectedTasks,
      });
      setReason('');
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function decide(e: FormEvent) {
    e.preventDefault();
    if (!decisionTask) return;
    setBusy(true);
    setError('');
    try {
      await api(`/guarantees/${g.id}/reviews/${decisionTask.id}`, { decision, reason: comment });
      setDecisionTask(undefined);
      setComment('');
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <h3>בדיקות חיתומיות ומשפטיות</h3>
      {facility ? (
        <section className="record-form">
          <h4>תנאי המסגרת לבדיקת החתם</h4>
          <dl className="details-grid">
            <div>
              <dt>מסגרת</dt>
              <dd>{facility.name}</dd>
            </div>
            <div>
              <dt>יתרה פנויה כעת</dt>
              <dd>{money(facility.availableMinor)}</dd>
            </div>
            <div>
              <dt>גבולות לסכום ערבות</dt>
              <dd>
                {money(facility.minMinor)} – {money(facility.maxMinor)}
              </dd>
            </div>
            <div>
              <dt>משך מרבי</dt>
              <dd>{facility.maxDays} ימים</dd>
            </div>
            <div>
              <dt>סוגי ערבויות מותרים</dt>
              <dd>{facility.allowedTypes.map((type) => guaranteeTypes[type]).join(', ')}</dd>
            </div>
            <div>
              <dt>אישור מסגרת</dt>
              <dd>
                {facility.committee
                  ? `בתוקף עד ${date(facility.committee.expiresOn)}`
                  : 'לא הוגדר אישור ועדה'}
              </dd>
            </div>
          </dl>
          <p className="form-note">
            היתרה היא היתרה הנוכחית וכוללת שריון קיים; פרטי המסגרת המלאים כוללים את האישור והמסמכים.
          </p>
          <button type="button" className="button secondary" onClick={onFacility}>
            פתיחת תנאי המסגרת ואישור הוועדה
          </button>
        </section>
      ) : (
        <p className="form-note">
          {g.facilityKind === 'standalone'
            ? 'ערבות זו אינה משויכת למסגרת לקוח.'
            : 'פרטי המסגרת אינם זמינים בתצוגה זו.'}
        </p>
      )}
      <p className="form-note">
        התפעול בוחר את הבדיקות הנדרשות ואת האחראים. הבדיקות מתקיימות במקביל; כל הבדיקות שנבחרו
        נדרשות לפני אישור לתשלום. אישור זה אינו מחליף את אישור הלקוח ואת המסמך החתום מהפרונטר.
      </p>
      <ErrorBox message={error || reviewers.error} />
      {state.roundId ? (
        <>
          <p className="info-box">
            {state.returned
              ? 'הבקשה הוחזרה לתפעול. יש לתקן ולהגיש סבב בדיקה חדש.'
              : !state.current
                ? 'יש לשלוח מחדש את הבדיקה שסומנה. האישורים שבתוקף נשמרים.'
                : state.ready
                  ? 'כל הבדיקות הנדרשות אושרו. ניתן להמשיך לאישור העסקי ולתשלום.'
                  : 'הבקשה ממתינה להשלמת הבדיקות הנדרשות.'}
          </p>
          <ReviewTaskRows tasks={state.tasks} />
          <p className="form-note">
            <strong>הנחיות התפעול: </strong>
            {state.tasks[0]?.instructions}
          </p>
          <div className="inline-actions">
            {(prePayment || afterApproval) &&
              !state.returned &&
              state.tasks
                .filter((t) => t.current && !t.decision && canDecideReview(user, t, g.createdBy))
                .map((t) => (
                  <button
                    key={t.id}
                    className="button secondary"
                    onClick={() => {
                      setDecisionTask(t);
                      setDecision('approved');
                      setComment('');
                    }}
                  >
                    {reviewScopes[t.scope]} — מתן החלטה
                  </button>
                ))}
            <button className="button secondary" onClick={onDocuments}>
              לנוסח ולמסמכים
            </button>
          </div>
        </>
      ) : (
        <p className="info-box">לא הוגדרו בדיקות נוספות לבקשה זו. מסלול האישור העסקי הקיים נשמר.</p>
      )}
      {decisionTask && (
        <form
          className="entity-form"
          onSubmit={decide}
          data-workflow-target="reviews"
          tabIndex={-1}
        >
          <h4>{reviewScopes[decisionTask.scope]}</h4>
          <Field label="החלטה">
            <SearchableSelect
              label="החלטה"
              value={decision}
              onValueChange={(selection) => setDecision(selection as typeof decision)}
            >
              <option value="approved">אישור</option>
              <option value="returned">החזרה לתפעול להבהרות</option>
            </SearchableSelect>
          </Field>
          <Field
            label={
              decision === 'returned'
                ? 'ההבהרות / הנוסח המתוקן הדרושים *'
                : 'נימוק ואסמכתה לבדיקה *'
            }
          >
            <textarea
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              required
              minLength={3}
              maxLength={2000}
            />
          </Field>
          <div className="inline-actions">
            <button className="button primary" disabled={busy}>
              שמירת החלטה
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => setDecisionTask(undefined)}
            >
              ביטול
            </button>
          </div>
        </form>
      )}
      {mayConfigure && retainedScopes.size < Object.keys(reviewScopes).length && (
        <form className="entity-form" onSubmit={send}>
          <h4>{state.roundId ? 'שליחה לסבב בדיקה חדש' : 'הגדרת בדיקות ושליחה'}</h4>
          {reopening && (
            <p className="info-box">
              אפשר לשלוח את הבדיקה הנדרשת ולהמשיך מאותו שלב לאחר אישורה. התשלום שתועד נשמר.
            </p>
          )}
          <div className="form-grid">
            {Object.entries(reviewScopes)
              .filter(([scope]) => !retainedScopes.has(scope as ReviewScope))
              .map(([scope, label]) => (
                <Field key={scope} label={label}>
                  <SearchableSelect
                    label={label}
                    value={selected[scope as ReviewScope] ?? ''}
                    onValueChange={(nextValue) => setSelected({ ...selected, [scope]: nextValue })}
                  >
                    <option value="">ללא שליחה</option>
                    {reviewers.data
                      ?.filter(
                        (u) =>
                          canReviewScope(u, scope as ReviewScope) &&
                          canReviewRecord(u, g.createdBy),
                      )
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                  </SearchableSelect>
                </Field>
              ))}
          </div>
          <Field label="הנחיות לבדיקה *">
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              minLength={3}
              maxLength={2000}
            />
          </Field>
          <button className="button primary" disabled={busy || !selectedTasks.length}>
            שליחה לבדיקות
          </button>
          {reviewers.loading && <Loading />}
        </form>
      )}
      {!!state.history.length && (
        <details>
          <summary>סבבי בדיקה קודמים</summary>
          <ReviewTaskRows tasks={state.history} />
        </details>
      )}
      {state.tasks.length > 0 && <small>הסבב נפתח ב־{date(state.tasks[0].createdAt)}</small>}
    </>
  );
}
