import { NumberInput } from '../components/NumberInput';
import { useQueryState } from '../lib/query-state';
import { useState, type FormEvent } from 'react';
import { can, guaranteeTypes, type Bootstrap, type Fronter } from '../../shared/domain';
import { api, useApi } from '../lib/api';
import { ErrorBox, Loading, Modal, ModalForm, Field } from '../components/ui';
import { MoneyInput } from '../components/MoneyInput';
import { datetime, money } from '../lib/format';
export function Fronters({
  bootstrap,
  onChanged,
}: {
  bootstrap: Bootstrap;
  onChanged: () => void;
}) {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Fronter>();
  async function saveFronter(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing) return;
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await api(`/fronters/${encodeURIComponent(editing.id)}`, {
        ...fronterValues(form),
        active: form.has('active'),
        reason: form.get('reason'),
        version: editing.version,
      });
      setEditing(undefined);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    try {
      await api('/fronters', fronterValues(new FormData(form)));
      form.reset();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <h2>פרונטרים / גורמים מנפיקים</h2>
      <div className="table-scroll" role="region" aria-label="טבלת פרונטרים" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th>שם</th>
              <th>מסגרת קיימת</th>
              <th>עמלה שנתית</th>
              <th>עריכת מסמכים</th>
              <th>מצב</th>
              <th>פעולות</th>
            </tr>
          </thead>
          <tbody>
            {bootstrap.fronters.map((f) => (
              <tr key={f.id}>
                <td>{f.name}</td>
                <td>{money(f.limitMinor ?? 0)}</td>
                <td>{(f.annualRateBps ?? 0) / 100}%</td>
                <td>{money(f.documentFeeMinor ?? 0)}</td>
                <td>{f.active === 0 ? 'לא פעיל' : 'פעיל'}</td>
                <td>
                  {can(bootstrap.user.role, 'sensitive') && (
                    <button
                      className="button secondary"
                      onClick={() => {
                        setError('');
                        setEditing(f);
                      }}
                    >
                      עריכה
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {can(bootstrap.user.role, 'sensitive') && (
        <form className="form-grid" onSubmit={submit}>
          <label>
            שם פרונטר חדש
            <input name="name" required minLength={2} />
          </label>
          <FronterFields />
          <ErrorBox message={error} />
          <button className="button primary" disabled={busy}>
            הוספת פרונטר
          </button>
        </form>
      )}
      {editing && (
        <Modal title="עריכת פרונטר" onClose={() => setEditing(undefined)}>
          <ModalForm
            onCancel={() => setEditing(undefined)}
            submitLabel="שמירת פרונטר"
            onSubmit={saveFronter}
            busy={busy}
            error={error}
          >
            <Field label="שם">
              <input name="name" defaultValue={editing.name} minLength={2} required />
            </Field>
            <FronterFields value={editing} />
            <label className="check-option">
              <input type="checkbox" name="active" defaultChecked={editing.active !== 0} />
              פעיל לבקשות חדשות
            </label>
            <Field label="נימוק לשינוי">
              <input name="reason" minLength={3} required />
            </Field>
          </ModalForm>
        </Modal>
      )}
    </section>
  );
}
export function Numbering() {
  const [revision, setRevision] = useState(0),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const { data, loading } = useApi<{
    prefixes: Record<string, string>;
    digits: number;
    version: number;
  }>('/settings/numbering', revision);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await api('/settings/numbering', {
        prefixes: Object.fromEntries(
          Object.keys(guaranteeTypes).map((t) => [t, String(form.get(t))]),
        ),
        digits: Number(form.get('digits')),
        version: data!.version,
        reason: form.get('reason'),
      });
      setRevision((r) => r + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <h2>מספור ערבויות</h2>
      <p className="form-note">
        ההגדרות יחולו על הנפקות חדשות בלבד. הרצף הפנימי משותף ואינו מתאפס; מספרים קיימים נשמרים
        ואינם ממוחזרים.
      </p>
      {loading ? (
        <Loading />
      ) : (
        <form onSubmit={submit} className="record-form" key={revision}>
          <div className="form-grid">
            {Object.entries(guaranteeTypes).map(([type, label]) => (
              <label key={type}>
                קידומת — {label}
                <input
                  name={type}
                  required
                  defaultValue={data?.prefixes[type] ?? 'BG'}
                  maxLength={12}
                />
              </label>
            ))}
            <label>
              מספר ספרות לפחות
              <NumberInput name="digits" min={3} max={12} defaultValue={data?.digits} required />
            </label>
            <label>
              נימוק לשינוי
              <input name="reason" minLength={3} required />
            </label>
          </div>
          <ErrorBox message={error} />
          <button className="button primary" disabled={busy}>
            שמירת כללי מספור
          </button>
        </form>
      )}
    </section>
  );
}
export function SecurityLog() {
  const [page, setPage] = useQueryState('security.page', 1),
    [failed, setFailed] = useQueryState('security.failed', false);
  const { data, error, loading } = useApi<{
    total: number;
    items: {
      id: string;
      name: string;
      method: string;
      path: string;
      status: number;
      sourceIp: string;
      createdAt: string;
    }[];
  }>(`/security-log?page=${page}&failed=${failed}`);
  return (
    <section className="panel">
      <div className="section-head">
        <h2>בקרת גישה</h2>
        <label className="check-option">
          <input
            type="checkbox"
            checked={failed}
            onChange={(e) => {
              setFailed(e.target.checked);
              setPage(1);
            }}
          />
          ניסיונות שנדחו בלבד
        </label>
      </div>
      <ErrorBox message={error} />
      {loading ? (
        <Loading />
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {['מועד', 'משתמש', 'פעולה', 'רכיב', 'תוצאה', 'כתובת מקור'].map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data?.items.map((x) => (
                <tr key={x.id}>
                  <td>{datetime(x.createdAt)}</td>
                  <td>{x.name}</td>
                  <td>{x.method}</td>
                  <td dir="ltr">{x.path}</td>
                  <td>
                    {x.status < 400 ? 'אושרה' : 'נדחתה'} · {x.status}
                  </td>
                  <td dir="ltr">{x.sourceIp}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="pagination">
        <span>
          {data?.total ?? 0} רשומות · עמוד {page}
        </span>
        <button
          className="button secondary"
          disabled={page === 1}
          onClick={() => setPage((p) => p - 1)}
        >
          הקודם
        </button>
        <button
          className="button secondary"
          disabled={page * 50 >= (data?.total ?? 0)}
          onClick={() => setPage((p) => p + 1)}
        >
          הבא
        </button>
      </div>
    </section>
  );
}

function fronterValues(form: FormData) {
  const n = (k: string) => Math.round(Number(String(form.get(k) ?? 0).replaceAll(',', '')) * 100);
  return {
    name: form.get('name'),
    limitMinor: n('limit'),
    annualRateBps: n('rate'),
    documentFeeMinor: n('docFee'),
  };
}
function FronterFields({ value }: { value?: Fronter }) {
  return (
    <>
      <Field label="מסגרת קיימת בש״ח">
        <MoneyInput name="limit" defaultValue={(value?.limitMinor ?? 0) / 100} required />
      </Field>
      <Field label="עמלה שנתית %">
        <NumberInput
          name="rate"
          min="0"
          max="100"
          step="0.01"
          defaultValue={(value?.annualRateBps ?? 0) / 100}
          required
        />
      </Field>
      <Field label="עמלת עריכת מסמכים בש״ח">
        <MoneyInput name="docFee" defaultValue={(value?.documentFeeMinor ?? 0) / 100} required />
      </Field>
    </>
  );
}
