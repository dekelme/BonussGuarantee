import { useState, type FormEvent } from 'react';
import { Field, ErrorBox, Loading } from '../components/ui';
import { api, useApi } from '../lib/api';

const labels = {
  holder: 'שם בעל החשבון',
  bank: 'בנק',
  branch: 'סניף',
  account: 'מספר חשבון',
  iban: 'מספר זה״ב (IBAN)',
};
type Transfer = Record<keyof typeof labels, string> & { version: number };
export function PaymentTransferSettings() {
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const { data, loading, error } = useApi<Transfer>('/payment-transfer', revision);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data) return;
    setBusy(true);
    setFailure('');
    try {
      await api('/payment-transfer', {
        ...Object.fromEntries(new FormData(event.currentTarget)),
        version: data.version,
      });
      setRevision((x) => x + 1);
    } catch (e) {
      setFailure((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <h2>פרטי העברה לתדפיס העמלות</h2>
      <ErrorBox message={failure || error} />
      {loading ? (
        <Loading />
      ) : (
        data && (
          <form key={data.version} className="record-form" onSubmit={save}>
            <div className="form-grid">
              {Object.entries(labels).map(([key, label]) => (
                <Field key={key} label={label}>
                  <input
                    required
                    name={key}
                    defaultValue={data[key as keyof typeof labels]}
                    dir={['branch', 'account', 'iban'].includes(key) ? 'ltr' : undefined}
                  />
                </Field>
              ))}
              <Field label="נימוק לעדכון">
                <input required name="reason" minLength={3} maxLength={300} />
              </Field>
            </div>
            <button className="button primary" disabled={busy}>
              שמירת פרטי העברה
            </button>
          </form>
        )
      )}
    </section>
  );
}
