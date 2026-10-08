import { useState, type FormEvent } from 'react';
import { can, type User, type Guarantee } from '../../shared/domain';
import { api, useApi } from '../lib/api';
import { ErrorBox, Loading, Empty } from '../components/ui';
import { money, datetime } from '../lib/format';
interface IndexValue {
  id: string;
  seriesCode: string;
  period: string;
  base: string;
  value: number;
  fetchedAt: string;
  sourceUrl: string;
}
interface IndicesData {
  series: { code: string; name: string }[];
  values: IndexValue[];
  runs: { id: string; seriesCode: string; status: string; error: string; createdAt: string }[];
}
export function Indices({ user }: { user: User }) {
  const [revision, setRevision] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const { data, loading, error: loadError } = useApi<IndicesData>('/indices', revision);
  async function sync() {
    setBusy(true);
    setError('');
    try {
      const r = await api<{ results: { ok: boolean }[]; revaluationFailures: string[] }>(
        '/indices/sync',
        {},
      );
      setRevision((x) => x + 1);
      if (r.results.some((x) => !x.ok) || r.revaluationFailures.length)
        setError('חלק מהעדכונים נכשלו. הנתונים הקודמים נשמרו; יש לבדוק את יומן הסנכרון והערבויות.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>מדדי מחירים</h1>
          <p>ערכים רשמיים מהלמ״ס · כל גרסה נשמרת לשחזור</p>
        </div>
        {(can(user.role, 'admin') || can(user.role, 'sensitive')) && (
          <button className="button primary" onClick={sync} disabled={busy}>
            {busy ? 'מסנכרן…' : 'סנכרון מהלמ״ס'}
          </button>
        )}
      </div>
      <ErrorBox message={error || loadError} />
      {loading ? (
        <Loading />
      ) : (
        <>
          <section className="panel">
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    {['קוד', 'מדד', 'תקופה אחרונה', 'בסיס', 'ערך', 'נבדק לאחרונה'].map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data?.series.map((s) => {
                    const value = data.values.find((v) => v.seriesCode === s.code),
                      run = data.runs.find((r) => r.seriesCode === s.code);
                    return (
                      <tr key={s.code}>
                        <td>{s.code}</td>
                        <td>{s.name}</td>
                        <td>{value?.period ?? 'טרם נקלט'}</td>
                        <td>{value?.base ?? '—'}</td>
                        <td>{value?.value ?? '—'}</td>
                        <td>
                          {run
                            ? `${run.status === 'success' ? 'הצלחה' : 'כשל'} · ${datetime(run.createdAt)}`
                            : 'טרם בוצע סנכרון'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
          <p className="form-note">
            סנכרון יומי ב־17:00 UTC שומר 24 פרסומים אחרונים מכל סדרה. ערכים קודמים אינם נמחקים.
            שינוי בסיס סדרה עוצר את השערוך עד לבירור מקדם הקישור.
          </p>
          <h2 className="form-section-title">יומן סנכרון</h2>
          <table>
            <thead>
              <tr>
                <th>מועד</th>
                <th>סדרה</th>
                <th>תוצאה</th>
                <th>פרטים</th>
              </tr>
            </thead>
            <tbody>
              {data?.runs.map((r) => (
                <tr key={r.id}>
                  <td>{datetime(r.createdAt)}</td>
                  <td>{r.seriesCode}</td>
                  <td>{r.status === 'success' ? 'הצלחה' : 'כשל'}</td>
                  <td>{r.error || 'ערכים אומתו ונשמרו'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}
export function GuaranteeIndexation({
  guarantee: g,
  user,
  onChanged,
}: {
  guarantee: Guarantee;
  user: User;
  onChanged: () => void;
}) {
  const { data: indices } = useApi<IndicesData>('/indices');
  const { data, loading } = useApi<{
    components: { weightBps: number; baseValueId: string | null }[];
    calculations: {
      id: string;
      indexedMinor: number;
      principalMinor: number;
      componentsJson: string;
      createdAt: string;
    }[];
  }>(`/guarantees/${g.id}/indexation`, g.version);
  const [editing, setEditing] = useState(false),
    [components, setComponents] = useState<{ weightBps: number; baseValueId: string | null }[]>([]),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await api(`/guarantees/${g.id}/indexation`, {
        components,
        version: g.version,
        reason: form.get('reason'),
      });
      setEditing(false);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function template() {
    const road = indices?.values.find((v) => v.seriesCode === '240010'),
      housing = indices?.values.find((v) => v.seriesCode === '200010');
    if (!road || !housing) {
      setError('יש לסנכרן תחילה את מדדי הסלילה והבנייה במסך מדדי מחירים.');
      return;
    }
    setComponents([
      { weightBps: 8000, baseValueId: road.id },
      { weightBps: 2000, baseValueId: housing.id },
    ]);
  }
  return (
    <>
      <p className="form-note">
        החשיפה המשוערכת אינה משנה את הקפסיטי. החישוב לפי יחס המדד האחרון לבסיס בכל רכיב, עם רצפה
        בגובה הקרן. יש לבחור ערך בסיס לפי תנאי הערבות; ברירת המחדל בתבנית היא הפרסום האחרון.
      </p>
      <ErrorBox message={error} />
      {can(user.role, 'sensitive') && !editing && (
        <button
          className="button secondary"
          onClick={() => {
            setComponents(
              data?.components.length ? data.components : [{ weightBps: 10000, baseValueId: null }],
            );
            setEditing(true);
          }}
        >
          הגדרת רכיבי הצמדה
        </button>
      )}
      {editing && (
        <form onSubmit={save} className="record-form">
          <button type="button" className="button secondary" onClick={template}>
            תבנית 80% סלילה וגישור + 20% בנייה למגורים
          </button>
          {components.map((c, i) => (
            <div className="index-component" key={i}>
              <label>
                משקל %
                <input
                  type="number"
                  min="0.01"
                  max="100"
                  step=".01"
                  value={c.weightBps / 100}
                  onChange={(e) =>
                    setComponents((a) =>
                      a.map((x, j) =>
                        j === i ? { ...x, weightBps: Math.round(Number(e.target.value) * 100) } : x,
                      ),
                    )
                  }
                />
              </label>
              <label>
                מדד בסיס / חודש
                <select
                  value={c.baseValueId ?? ''}
                  onChange={(e) =>
                    setComponents((a) =>
                      a.map((x, j) =>
                        j === i ? { ...x, baseValueId: e.target.value || null } : x,
                      ),
                    )
                  }
                >
                  <option value="">ללא הצמדה</option>
                  {indices?.values.map((v) => (
                    <option key={v.id} value={v.id}>
                      {indices.series.find((s) => s.code === v.seriesCode)?.name} · {v.period} ·{' '}
                      {v.value} · בסיס {v.base}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="button secondary"
                onClick={() => setComponents((a) => a.filter((_, j) => j !== i))}
              >
                הסרת רכיב
              </button>
            </div>
          ))}
          <button
            type="button"
            className="button secondary"
            onClick={() => setComponents((a) => [...a, { weightBps: 100, baseValueId: null }])}
          >
            הוספת רכיב
          </button>
          <p className="form-note">
            סך המשקל: {components.reduce((s, c) => s + c.weightBps, 0) / 100}%
          </p>
          <label>
            נימוק לשינוי
            <input name="reason" minLength={3} required />
          </label>
          <div className="button-group">
            <button className="button primary" disabled={busy}>
              שמירת רכיבים ושערוך
            </button>
            <button type="button" className="button secondary" onClick={() => setEditing(false)}>
              ביטול
            </button>
          </div>
        </form>
      )}
      {loading ? (
        <Loading />
      ) : data?.calculations.length ? (
        <div className="audit-records">
          {data.calculations.map((x) => (
            <details key={x.id}>
              <summary>
                {datetime(x.createdAt)} · קרן {money(x.principalMinor)} · משוערך{' '}
                {money(x.indexedMinor)}
              </summary>
              <pre dir="ltr">{JSON.stringify(JSON.parse(x.componentsJson), null, 2)}</pre>
            </details>
          ))}
        </div>
      ) : (
        <Empty text="אין חישובי הצמדה שמורים לערבות זו" />
      )}
    </>
  );
}
