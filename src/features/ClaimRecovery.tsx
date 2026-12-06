import { SearchableSelect } from '../components/SearchableSelect';
import { useState, type FormEvent } from 'react';
import type { Guarantee } from '../../shared/domain';
import { today } from '../../shared/domain';
import { api, useApi } from '../lib/api';
import { date, money } from '../lib/format';
import { minorFromInput } from '../../shared/money';
import { ErrorBox, Field } from '../components/ui';
import { MoneyInput } from '../components/MoneyInput';

export function ClaimRecovery({
  g,
  revision,
  editable,
  onChanged,
}: {
  g: Guarantee;
  revision: number;
  editable: boolean;
  onChanged: () => void;
}) {
  const path = `/guarantees/${encodeURIComponent(g.id)}/claim-recovery`;
  const { data, error } = useApi<{
    recovery: {
      outcome: string;
      amountMinor: number | null;
      recordedOn: string;
      reference: string;
    } | null;
  }>(path, revision);
  const [outcome, setOutcome] = useState('received');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    setBusy(true);
    setFailure('');
    try {
      await api(path, {
        version: g.version,
        outcome,
        amountMinor: outcome === 'received' ? minorFromInput(String(f.get('amount'))) : null,
        recordedOn: f.get('recordedOn'),
        reference: f.get('reference'),
      });
      setOpen(false);
      onChanged();
    } catch (e) {
      setFailure((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="info-box">
      <strong>תיעוד דמי החילוט מהנערב</strong>
      {data?.recovery && (
        <p>
          {data.recovery.outcome === 'received'
            ? `התקבלו ${money(data.recovery.amountMinor ?? 0)}`
            : 'לא התקבלו דמי החילוט'}
          {' · '}
          {date(data.recovery.recordedOn)}
          {' · '}
          {data.recovery.reference}
        </p>
      )}
      {data && !data.recovery && <p>טרם תועדה תוצאת הגבייה מהנערב.</p>}
      <ErrorBox message={error || failure} />
      {editable && !open && (
        <button type="button" className="button secondary" onClick={() => setOpen(true)}>
          תיעוד גביית דמי חילוט
        </button>
      )}
      {editable && open && (
        <form className="record-form" onSubmit={save}>
          <div className="form-grid">
            <Field label="תוצאת הגבייה">
              <SearchableSelect
                label="תוצאת הגבייה"
                value={outcome}
                onValueChange={(selection) => setOutcome(selection)}
              >
                <option value="received">דמי החילוט התקבלו</option>
                <option value="unpaid">לא התקבלו עד מועד התשלום</option>
              </SearchableSelect>
            </Field>
            {outcome === 'received' && (
              <Field label="סכום שהתקבל">
                <MoneyInput name="amount" required min="0.01" />
              </Field>
            )}
            <Field label="מועד התיעוד">
              <input type="date" name="recordedOn" max={today()} defaultValue={today()} required />
            </Field>
            <Field label="אסמכתה או הערה">
              <input name="reference" minLength={3} maxLength={300} required />
            </Field>
          </div>
          <button className="button primary" disabled={busy}>
            שמירת התיעוד
          </button>
        </form>
      )}
    </section>
  );
}
