import { useState, type FormEvent } from 'react';
import { api, useApi } from '../lib/api';
import { ErrorBox, Loading } from '../components/ui';

type Sector = { name: string; active: number; version: number };
export function IndustrySectors({ onChanged }: { onChanged: () => void }) {
  const [revision, setRevision] = useState(0),
    [name, setName] = useState(''),
    [reason, setReason] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const { data, loading, error: loadError } = useApi<Sector[]>('/industry-sectors', revision);
  async function change(sector: string, active: boolean, version: number | null) {
    if (reason.trim().length < 3) {
      setError('יש להזין נימוק של לפחות 3 תווים');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api('/industry-sectors', { name: sector, active, version, reason });
      setName('');
      setReason('');
      setRevision((value) => value + 1);
      onChanged();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function add(event: FormEvent) {
    event.preventDefault();
    void change(name, true, null);
  }
  return (
    <section className="panel">
      <h2>אפשרויות ענף משק עיקרי</h2>
      <p className="form-note">
        ניתן להוסיף ענף או להשביתו לבקשות חדשות. ערכים שכבר נשמרו יישארו בעסקאות הקיימות.
      </p>
      <ErrorBox message={error || loadError} />
      <form onSubmit={add} className="form-grid">
        <label>
          שם ענף חדש{' '}
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} required />
        </label>
        <label>
          נימוק לעדכון{' '}
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            minLength={3}
            maxLength={2000}
            required
          />
        </label>
        <button className="button primary" disabled={busy}>
          הוספת ענף
        </button>
      </form>
      {loading ? (
        <Loading />
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>ענף</th>
                <th>מצב</th>
                <th>פעולה</th>
              </tr>
            </thead>
            <tbody>
              {data?.map((sector) => (
                <tr key={sector.name}>
                  <td>{sector.name}</td>
                  <td>{sector.active ? 'פעיל' : 'מושבת'}</td>
                  <td>
                    <button
                      type="button"
                      className="button secondary"
                      disabled={busy}
                      onClick={() => void change(sector.name, !sector.active, sector.version)}
                    >
                      {sector.active ? 'השבתה' : 'הפעלה'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
