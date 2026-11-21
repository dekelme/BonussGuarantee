import { useState, type FormEvent } from 'react';
import { can, type Guarantee, type Role } from '../../shared/domain';
import { minorFromInput } from '../../shared/money';
import { ErrorBox, Field } from '../components/ui';
import { MoneyInput } from '../components/MoneyInput';
import { api, useApi } from '../lib/api';
import { money } from '../lib/format';

export function CustomerCredit({
  guarantee: g,
  role,
  revision,
  onChanged,
}: {
  guarantee: Guarantee;
  role: Role;
  revision: number;
  onChanged: () => void;
}) {
  const path = `/guarantees/${encodeURIComponent(g.id)}/customer-credit`;
  const { data, error } = useApi<{ balanceMinor: number; appliedMinor: number }>(path, revision);
  const [open, setOpen] = useState(false);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const remaining = g.pricing.totalMinor - (data?.appliedMinor ?? 0);
  async function applyCredit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setFailure('');
    setBusy(true);
    try {
      await api(path, {
        version: g.version,
        amountMinor: minorFromInput(String(form.get('amount'))),
        reference: form.get('reference'),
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
    <section className="record-form">
      <h3>יתרת זכות ללקוח</h3>
      <ErrorBox message={error || failure} />
      {data && (
        <dl className="portfolio-ledger">
          <div>
            <dt>יתרת זכות זמינה</dt>
            <dd>{money(data.balanceMinor)}</dd>
          </div>
          <div>
            <dt>קוזז בערבות זו</dt>
            <dd>{money(data.appliedMinor)}</dd>
          </div>
          <div>
            <dt>סך לתשלום לאחר קיזוז</dt>
            <dd>{money(remaining)}</dd>
          </div>
        </dl>
      )}
      {data &&
        g.status === 'payment' &&
        data.balanceMinor > 0 &&
        remaining > 0 &&
        can(role, 'sensitive') &&
        (open ? (
          <form className="form-grid" onSubmit={applyCredit}>
            <Field label="סכום לקיזוז בש״ח">
              <MoneyInput
                name="amount"
                required
                defaultValue={Math.min(data.balanceMinor, remaining) / 100}
              />
            </Field>
            <Field label="אסמכתת קיזוז">
              <input name="reference" required minLength={3} maxLength={300} />
            </Field>
            <button type="submit" className="button primary" disabled={busy}>
              רישום קיזוז
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              ביטול
            </button>
          </form>
        ) : (
          <button type="button" className="button secondary" onClick={() => setOpen(true)}>
            קיזוז יתרת זכות
          </button>
        ))}
    </section>
  );
}
