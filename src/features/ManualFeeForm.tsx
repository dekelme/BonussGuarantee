import { useState, type FormEvent } from 'react';
import type { Guarantee } from '../../shared/domain';
import { minorFromInput } from '../../shared/money';
import { api } from '../lib/api';
import { ErrorBox, Field } from '../components/ui';
import { MoneyInput } from '../components/MoneyInput';

export function ManualFeeForm({
  guarantee,
  onChanged,
}: {
  guarantee: Guarantee;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [useFacilityFee, setUseFacilityFee] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await api(`/guarantees/${encodeURIComponent(guarantee.id)}/manual-fee`, {
        version: guarantee.version,
        amountMinor: useFacilityFee ? null : minorFromInput(String(values.get('fee'))),
        reason: values.get('reason'),
      });
      setOpen(false);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return open ? (
    <form className="record-form" onSubmit={save}>
      {guarantee.pricing.manualFee && (
        <label className="check-option">
          <input
            type="checkbox"
            checked={useFacilityFee}
            onChange={(e) => setUseFacilityFee(e.target.checked)}
          />
          חזרה לתעריף המסגרת
        </label>
      )}
      {!useFacilityFee && (
        <Field label="עמלה לערבות לפני מע״מ, בש״ח">
          <MoneyInput name="fee" required defaultValue={guarantee.pricing.feeMinor / 100} />
        </Field>
      )}
      <Field label="נימוק לעדכון">
        <input name="reason" minLength={3} maxLength={1000} required />
      </Field>
      <p className="form-note">לאחר שינוי עמלה יש להפיק מחדש את נספח העמלות ולקבל חתימת לקוח.</p>
      <ErrorBox message={error} />
      <button type="submit" className="button primary" disabled={busy}>
        שמירת עמלה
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
    <button
      type="button"
      className="button secondary"
      onClick={() => {
        setUseFacilityFee(false);
        setError('');
        setOpen(true);
      }}
    >
      {guarantee.pricing.manualFee ? 'עריכת עמלה ידנית' : 'קביעת עמלה ידנית'}
    </button>
  );
}
