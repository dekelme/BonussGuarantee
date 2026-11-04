import { NumberInput } from '../components/NumberInput';
import { ResourceReference } from '../components/ResourceReference';
import { useState, type FormEvent } from 'react';
import type { Agent, CommissionEntry, Referral } from '../../shared/agents';
import { commissionAmount, quarterDueOn } from '../../shared/agents';
import { can, canReviewRecord, today, type User } from '../../shared/domain';
import { api, useApi } from '../lib/api';
import { date, money } from '../lib/format';
import { ErrorBox, Field, Loading, Modal, ModalForm, Empty } from '../components/ui';

export function AgentPicker({ onSelect }: { onSelect: (id: string) => void }) {
  const [search, setSearch] = useState(''),
    [page, setPage] = useState(1);
  const { data, error } = useApi<{ items: Agent[]; total: number }>(
    `/agents?search=${encodeURIComponent(search)}&page=${page}`,
  );
  return (
    <>
      <Field label="חיפוש סוכן לפי שם או מזהה">
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
            onSelect('');
          }}
        />
      </Field>
      <ErrorBox message={error} />
      <Field label="סוכן / מתווך *">
        <select
          required
          defaultValue=""
          onChange={(e) => onSelect(e.target.value)}
          key={`${search}-${page}`}
        >
          <option value="">בחירת סוכן</option>
          {data?.items.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
              {a.active ? '' : ' · לא פעיל להפניות חדשות'}
            </option>
          ))}
        </select>
      </Field>
      {(data?.total ?? 0) > 50 && (
        <div className="pagination">
          <button
            type="button"
            disabled={page === 1}
            onClick={() => {
              setPage(page - 1);
              onSelect('');
            }}
          >
            הקודם
          </button>
          <span>עמוד {page}</span>
          <button
            type="button"
            disabled={page * 50 >= (data?.total ?? 0)}
            onClick={() => {
              setPage(page + 1);
              onSelect('');
            }}
          >
            הבא
          </button>
        </div>
      )}
    </>
  );
}
export function GuaranteeAgent({
  id,
  user,
  onChanged,
}: {
  id: string;
  user: User;
  onChanged: () => void;
}) {
  const [revision, setRevision] = useState(0),
    [adding, setAdding] = useState(false),
    [agentId, setAgentId] = useState(''),
    [kind, setKind] = useState('initial');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [review, setReview] = useState<Referral>(),
    [collect, setCollect] = useState<Referral>(),
    [refund, setRefund] = useState<CommissionEntry>();
  const {
    data,
    error: loadError,
    loading,
  } = useApi<{ referrals: Referral[]; entries: CommissionEntry[] }>(
    `/guarantees/${id}/referrals`,
    revision,
  );
  const current = data?.referrals.find((r) => r.status !== 'rejected');
  function changed() {
    setRevision((r) => r + 1);
    setCollect(undefined);
    setRefund(undefined);
    setReview(undefined);
    onChanged();
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await api(`/guarantees/${id}/referrals`, {
        agentId,
        kind,
        referredOn: f.get('referredOn'),
        originalRequestId: f.get('originalRequestId') ?? '',
        consentReference: f.get('consentReference'),
        recognitionReference: f.get('recognitionReference'),
      });
      setAdding(false);
      changed();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function decide(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!review) return;
    const f = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await api(`/referrals/${review.id}/review`, {
        version: review.version,
        decision: f.get('decision'),
        reason: f.get('reason'),
      });
      changed();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (loading) return <Loading />;
  return (
    <>
      <ErrorBox message={loadError || error} />
      <p className="form-note">
        העמלה מחושבת מגביית עמלת הערבות בלבד, ללא מע״מ לקוח, מסמכים, הארכות ושינויים. התנאים נשמרים
        לכל עסקה ונדרשת בדיקה של משתמש אחר.
      </p>
      {!current && can(user.role, 'write') && (
        <button className="button secondary" onClick={() => setAdding(!adding)}>
          {adding ? 'סגירת טופס' : 'שיוך סוכן לעסקה'}
        </button>
      )}
      {adding && !current && (
        <form className="record-form" onSubmit={submit}>
          <div className="form-grid">
            <AgentPicker onSelect={setAgentId} />
            <Field label="סוג עסקה">
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="initial">ערבות ראשונה</option>
                <option value="renewal">חידוש לאותו לקוח ומוטב</option>
              </select>
            </Field>
            <Field label="תאריך הפניה *">
              <input type="date" name="referredOn" required max={today()} defaultValue={today()} />
            </Field>
            {kind === 'renewal' && (
              <Field label="מזהה הבקשה של הערבות הראשונה *">
                <input name="originalRequestId" required />
                <small>מזהה העסקה מוצג בפרטי הערבות הראשונה.</small>
              </Field>
            )}
            <Field label="אסמכתה להסכמת הלקוח והגילוי על עמלת הסוכן *">
              <input name="consentReference" required minLength={3} />
            </Field>
            <Field label="אסמכתה להכרה בלקוח שהופנה *">
              <input name="recognitionReference" required minLength={3} />
            </Field>
          </div>
          <button className="button primary" disabled={busy || !agentId}>
            שמירת שיוך לאישור
          </button>
        </form>
      )}
      {data?.referrals.map((r) => (
        <section className="record-form" key={r.id}>
          <h3>
            {r.terms.name} · {r.kind === 'initial' ? 'עסקה ראשונה' : 'חידוש'}
          </h3>
          <p>
            {r.rateBps / 100}% מעמלת ערבות שנגבתה ·{' '}
            {r.status === 'pending' ? 'ממתין לאישור' : r.status === 'approved' ? 'מאושר' : 'נדחה'}
          </p>
          {r.renewalUntil && <p>הנפקת חידוש לפני {date(r.renewalUntil)}</p>}
          <ResourceReference reference={r.terms.agreementUrl}>
            הסכם שעליו מבוסס השיוך
          </ResourceReference>
          <p>
            הסכמת לקוח: {r.consentReference} · הכרה בהפניה: {r.recognitionReference}
          </p>
          {r.status === 'pending' &&
            can(user.role, 'approve') &&
            canReviewRecord(user, r.createdBy) && (
              <button
                className="button secondary"
                onClick={() => {
                  setReview(r);
                  setError('');
                }}
              >
                בדיקת שיוך
              </button>
            )}
          {r.status === 'pending' && !canReviewRecord(user, r.createdBy) && (
            <p className="form-note">ממתין לבדיקה של מאשר עסקי אחר.</p>
          )}
          {r.status === 'approved' && can(user.role, 'write') && (
            <button className="button primary" onClick={() => setCollect(r)}>
              קליטת גבייה וחישוב עמלה
            </button>
          )}
        </section>
      ))}
      <CommissionTable
        entries={data?.entries ?? []}
        user={user}
        onChanged={changed}
        onRefund={(entry) => setRefund(entry)}
      />
      {review && (
        <Modal title="בדיקת שיוך סוכן" onClose={() => setReview(undefined)}>
          <ModalForm
            onSubmit={decide}
            onCancel={() => setReview(undefined)}
            busy={busy}
            error={error}
            submitLabel="שמירת החלטה"
          >
            <Field label="החלטה">
              <select name="decision">
                <option value="approved">אישור</option>
                <option value="rejected">דחייה</option>
              </select>
            </Field>
            <Field label="נימוק הבדיקה *">
              <textarea name="reason" required minLength={3} />
            </Field>
          </ModalForm>
        </Modal>
      )}
      {(collect || refund) && (
        <CollectionForm
          referralId={collect?.id ?? refund!.referralId}
          rateBps={collect?.rateBps ?? refund!.rateBps}
          refund={refund}
          onClose={() => {
            setCollect(undefined);
            setRefund(undefined);
          }}
          onSaved={changed}
        />
      )}
    </>
  );
}
function CollectionForm({
  referralId,
  rateBps,
  refund,
  onClose,
  onSaved,
}: {
  referralId: string;
  rateBps: number;
  refund?: CommissionEntry;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [amount, setAmount] = useState(''),
    [vat, setVat] = useState(refund ? String(refund.vatBps / 100) : ''),
    [day, setDay] = useState(today());
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const baseMinor = Math.round(Number(amount) * 100),
    commission = Number.isSafeInteger(baseMinor) ? commissionAmount(baseMinor, rateBps) : 0;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await api(`/referrals/${referralId}/collections`, {
        collectedOn: day,
        reference: f.get('reference'),
        baseMinor,
        vatBps: Math.round(Number(vat) * 100),
        reason: f.get('reason'),
        guaranteeFeeOnly: f.get('feeOnly') === 'on',
        originalEntryId: refund?.id ?? '',
      });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={refund ? 'רישום החזר / התאמה' : 'גבייה בפועל ועמלת סוכן'} onClose={onClose}>
      <ModalForm
        onSubmit={submit}
        onCancel={onClose}
        busy={busy}
        error={error}
        submitLabel="שמירת תנועה"
      >
        <p className="form-note">
          {refund
            ? 'ההחזר יקושר לגבייה המקורית ויקטין את יתרת העמלה, גם אם כבר שולמה.'
            : 'יש להזין גבייה בפועל מעמלת ערבות, לפני מע״מ וללא עמלות אחרות. קליטת אסמכתת תשלום בערבות אינה יוצרת גבייה כאן אוטומטית.'}
        </p>
        <div className="form-grid">
          <Field
            label={refund ? 'סכום שהוחזר ללקוח, לפני מע״מ ₪ *' : 'עמלת ערבות שנגבתה, לפני מע״מ ₪ *'}
          >
            <NumberInput
              min="0.01"
              step="0.01"
              max="10000000000"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          <Field label="תאריך גבייה / החזר *">
            <input
              type="date"
              required
              value={day}
              max={today()}
              onChange={(e) => setDay(e.target.value)}
            />
          </Field>
          <Field label="שיעור מע״מ על עמלת הסוכן % *">
            <NumberInput
              required
              min="0"
              max="100"
              step="0.01"
              value={vat}
              readOnly={!!refund}
              onChange={(e) => setVat(e.target.value)}
            />
          </Field>
          <Field label="אסמכתת גבייה / זיכוי ייחודית *">
            <input name="reference" required minLength={3} />
          </Field>
          <Field label="פירוט / סיבת התאמה *">
            <textarea name="reason" required minLength={3} />
          </Field>
        </div>
        <label className="check-option">
          <input name="feeOnly" type="checkbox" required />
          הסכום מתייחס לעמלת ערבות בלבד, ללא מע״מ לקוח ועמלות נוספות
        </label>
        <p>
          עמלה לפני מע״מ: {money(commission * (refund ? -1 : 1))} · שיעור {rateBps / 100}% · מועד
          צפוי להתחשבנות: {date(quarterDueOn(day || today()))}
        </p>
      </ModalForm>
    </Modal>
  );
}
export function CommissionTable({
  entries,
  user,
  onChanged,
  onRefund,
  onSelect,
}: {
  entries: CommissionEntry[];
  user: User;
  onChanged: () => void;
  onRefund?: (entry: CommissionEntry) => void;
  onSelect?: (id: string) => void;
}) {
  const [payment, setPayment] = useState<CommissionEntry>();
  const showActions = can(user.role, 'approve') || (!!onRefund && can(user.role, 'write'));
  if (!entries.length) return <Empty text="אין עדיין תנועות עמלה" />;
  return (
    <>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {[
                'ערבות / סוכן',
                'תאריך ואסמכתה',
                'בסיס לפני מע״מ',
                'שיעור',
                'עמלה לפני מע״מ',
                'כולל מע״מ',
                'מועד צפוי',
                'תשלום / קיזוז',
                ...(showActions ? ['פעולות'] : []),
              ].map((t) => (
                <th key={t}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id}>
                <td>
                  {onSelect ? (
                    <button className="row-link" onClick={() => onSelect(e.requestId)}>
                      {e.number ?? 'בקשה'}
                    </button>
                  ) : (
                    (e.number ?? 'בקשה')
                  )}
                  <small>{e.agentName}</small>
                </td>
                <td>
                  {date(e.collectedOn)}
                  <small>{e.reference}</small>
                </td>
                <td>{money(e.baseMinor)}</td>
                <td>{e.rateBps / 100}%</td>
                <td>{money(e.commissionMinor)}</td>
                <td>{money(e.totalMinor)}</td>
                <td>{date(e.dueOn)}</td>
                <td>{e.paidAt ? `${date(e.paidAt)} · ${e.paymentReference}` : 'טרם תועד'}</td>
                {showActions && (
                  <td>
                    {!e.paidAt &&
                      can(user.role, 'approve') &&
                      canReviewRecord(user, e.createdBy) && (
                        <button className="button secondary" onClick={() => setPayment(e)}>
                          תיעוד {e.totalMinor < 0 ? 'קיזוז' : 'תשלום'}
                        </button>
                      )}
                    {e.kind === 'collection' && onRefund && can(user.role, 'write') && (
                      <button className="button secondary" onClick={() => onRefund(e)}>
                        החזר / התאמה
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {payment && (
        <PaymentForm
          entry={payment}
          onClose={() => setPayment(undefined)}
          onSaved={() => {
            setPayment(undefined);
            onChanged();
          }}
        />
      )}
    </>
  );
}
function PaymentForm({
  entry,
  onClose,
  onSaved,
}: {
  entry: CommissionEntry;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(
        `/commissions/${entry.id}/payment`,
        Object.fromEntries(new FormData(event.currentTarget)),
      );
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="תיעוד תשלום / קיזוז שבוצע" onClose={onClose}>
      <ModalForm
        onSubmit={submit}
        onCancel={onClose}
        busy={busy}
        error={error}
        submitLabel="תיעוד ביצוע"
      >
        <p>
          {entry.agentName} · {money(entry.totalMinor)} · אסמכתת מקור {entry.reference}
        </p>
        <p className="form-note">
          הרישום מתעד סילוק מלא של תנועה זו. יש לבדוק את החשבונית, אישורי המס והאסמכתה. הפעולה אינה
          מעבירה כסף.
        </p>
        <Field label="תאריך ביצוע *">
          <input
            type="date"
            name="paidOn"
            required
            min={entry.collectedOn}
            max={today()}
            defaultValue={today()}
          />
        </Field>
        <Field label="אסמכתת תשלום / קיזוז *">
          <input name="paymentReference" required minLength={3} />
        </Field>
        <Field label="קישור או נתיב רשת לחשבונית מס / זיכוי *">
          <input name="invoiceUrl" type="text" dir="ltr" required />
        </Field>
        <Field label="קישור או נתיב רשת לאישורי ניהול ספרים וניכוי מס תקפים *">
          <input name="taxCertificateUrl" type="text" dir="ltr" required />
        </Field>
        <Field label="הערת בדיקה *">
          <textarea name="reason" required minLength={3} />
        </Field>
      </ModalForm>
    </Modal>
  );
}
