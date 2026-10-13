import { useState, type FormEvent } from 'react';
import { can, type User } from '../../shared/domain';
import {
  creditClasses,
  type CreditClass,
  type CreditReport,
  type CreditRow,
} from '../../shared/credit-conversion';
import { api, useApi } from '../lib/api';
import { money, date } from '../lib/format';
import { ErrorBox, Loading, Modal, ModalForm, Field } from '../components/ui';
import { MoneyInput } from '../components/MoneyInput';
export function CreditConversionReport({ user, revision }: { user: User; revision: number }) {
  const [local, setLocal] = useState(0),
    [editing, setEditing] = useState<CreditRow>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const report = useApi<CreditReport>('/reports/credit-conversion', revision + local);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing) return;
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await api(`/credit-conversion/${editing.kind}/${editing.id}`, {
        version: editing.version,
        creditClass: form.get('creditClass'),
        insuredMinor: Math.round(
          Number(String(form.get('insured') ?? '0').replaceAll(',', '')) * 100,
        ),
        reason: form.get('reason'),
      });
      setEditing(undefined);
      setLocal((v) => v + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    setBusy(true);
    setError('');
    try {
      const data = await api<CreditReport>('/reports/credit-conversion?export=true');
      const { exportCreditConversion } = await import('../lib/export');
      await exportCreditConversion(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const r = report.data;
  return (
    <section className="panel">
      <div className="page-heading">
        <div>
          <h2>מקדמי המרה לאשראי</h2>
          <p>ליום {r ? date(r.asOf) : '…'} · חשיפה משוערכת ויתרות מסגרות לא מנוצלות.</p>
        </div>
        {can(user.role, 'export') && (
          <button className="button secondary" disabled={busy || !r} onClick={download}>
            ייצוא Excel
          </button>
        )}
      </div>
      <p className="form-note">
        שיעורי ההמרה נבדקו מול עמוד 9 שסופק. זהו חישוב המרה חלקי; חישוב דרישת ההון המלא ממתין לנוסחה
        ולפרמטרים ממחלקת הכספים. סיווגי מכרז ישנים דורשים סיווג מחדש, משום שהעמוד מפריד עסקאות
        עתידיות מערבויות ביצוע. כיסוי ביטוחי מוכר שהוזן במפורש מחושב ב־10%; אין הסקה אוטומטית מביטוח
        המסגרת.
      </p>
      <ErrorBox message={error || report.error} />
      {report.loading ? (
        <Loading />
      ) : (
        r && (
          <>
            <p>
              חשיפה לפני המרה: <b>{money(r.exposureMinor)}</b> · סכום מסווג לאחר המרה:{' '}
              <b>{money(r.convertedMinor)}</b>
            </p>
            {!!r.unclassifiedCount && (
              <p className="form-note" role="alert">
                הדוח חלקי: {r.unclassifiedCount} חשיפות ללא סיווג תקין, בסך{' '}
                {money(r.unclassifiedMinor)}. הן אינן כלולות בסכום לאחר המרה.
              </p>
            )}
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>ערבות / מסגרת</th>
                    <th>חברה</th>
                    <th>סיווג</th>
                    <th>מקדם</th>
                    <th>חשיפה</th>
                    <th>כיסוי ביטוחי מוכר</th>
                    <th>לאחר המרה</th>
                    <th>פעולות</th>
                  </tr>
                </thead>
                <tbody>
                  {r.rows.map((row) => (
                    <tr key={`${row.kind}:${row.id}`}>
                      <td>
                        {row.name}
                        <small>{row.kind === 'facility' ? 'יתרה לא מנוצלת' : 'ערבות'}</small>
                      </td>
                      <td>{row.companyName}</td>
                      <td>{creditClasses[row.creditClass as CreditClass]?.name ?? 'לא סווג'}</td>
                      <td>
                        {creditClasses[row.creditClass as CreditClass] &&
                        row.creditClass !== 'tender'
                          ? `${creditClasses[row.creditClass as CreditClass].bps / 100}%`
                          : '—'}
                      </td>
                      <td>{money(row.exposureMinor)}</td>
                      <td>{money(row.insuredMinor)}</td>
                      <td>{row.convertedMinor === null ? 'לא חושב' : money(row.convertedMinor)}</td>
                      <td>
                        {can(user.role, 'sensitive') && (
                          <button
                            className="button secondary"
                            onClick={() => {
                              setError('');
                              setEditing(row);
                            }}
                          >
                            סיווג
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )
      )}
      {editing && (
        <Modal
          title="סיווג חשיפה להמרה לאשראי"
          subtitle={editing.name}
          onClose={() => setEditing(undefined)}
        >
          <ModalForm
            onSubmit={save}
            onCancel={() => setEditing(undefined)}
            submitLabel="שמירת סיווג"
            busy={busy}
            error={error}
          >
            <Field label="סיווג *">
              <select
                name="creditClass"
                defaultValue={editing.creditClass === 'tender' ? '' : editing.creditClass}
                required
              >
                <option value="">בחירה</option>
                {Object.entries(creditClasses)
                  .filter(([key]) => key !== 'tender')
                  .map(([key, c]) => (
                    <option key={key} value={key}>
                      {c.name} · {c.bps / 100}%
                    </option>
                  ))}
              </select>
            </Field>
            {editing.kind === 'guarantee' && (
              <Field
                label="סכום כיסוי ביטוחי מוכר בש״ח"
                hint="הזן רק את החלק שהכיסוי הביטוחי לגביו מוכר לפי ההוראה, עד סכום החשיפה."
              >
                <MoneyInput name="insured" defaultValue={editing.insuredMinor / 100} required />
              </Field>
            )}
            <Field label="נימוק ואסמכתת סיווג *">
              <textarea name="reason" minLength={3} required />
            </Field>
          </ModalForm>
        </Modal>
      )}
    </section>
  );
}
