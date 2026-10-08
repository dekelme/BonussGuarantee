import { useState, type FormEvent } from 'react';
import { guaranteeTypes, type Facility } from '../../shared/domain';
import type { PricingRule } from '../../shared/pricing';
import { api } from '../lib/api';
import { ErrorBox } from '../components/ui';
export function PricingRules({
  facility: f,
  editable,
  onSaved,
}: {
  facility: Facility;
  editable: boolean;
  onSaved: () => void;
}) {
  const [rules, setRules] = useState<PricingRule[]>(f.pricingRules ?? []),
    [basis, setBasis] = useState(f.pricingBasis ?? 365),
    [timing, setTiming] = useState(f.utilizationTiming ?? 'after'),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  function change(i: number, key: keyof PricingRule, value: string | number) {
    setRules((a) => a.map((r, j) => (j === i ? { ...r, [key]: value } : r)));
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const reason = new FormData(e.currentTarget).get('reason');
    setBusy(true);
    try {
      await api(`/facilities/${f.id}/pricing`, {
        version: f.version,
        rules,
        basis,
        utilizationTiming: timing,
        reason,
      });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save} className="pricing-rules">
      <h3>כללי תמחור</h3>
      <p className="form-note">
        כלל חלופי מחליף את שיעור הבסיס; מבין כללים חלופיים תואמים נבחרת העדיפות הנמוכה ביותר. כללים
        מצטברים תואמים מתווספים לשיעור שנבחר. הסכומים והכללים ששימשו נשמרים בבקשה.
      </p>
      <fieldset disabled={!editable}>
        <div className="form-grid">
          <label>
            בסיס ימים
            <select value={basis} onChange={(e) => setBasis(Number(e.target.value) as 365 | 366)}>
              <option value="365">365</option>
              <option value="366">366</option>
            </select>
          </label>
          <label>
            מדרגת ניצול לפי
            <select
              value={timing}
              onChange={(e) => setTiming(e.target.value as 'before' | 'after')}
            >
              <option value="before">לפני הבקשה</option>
              <option value="after">אחרי הבקשה</option>
            </select>
          </label>
        </div>
        {rules.map((r, i) => (
          <div className="pricing-rule" key={r.id}>
            <div className="form-grid">
              <label>
                שם כלל
                <input
                  value={r.name}
                  onChange={(e) => change(i, 'name', e.target.value)}
                  required
                />
              </label>
              <label>
                אופן החלה
                <select value={r.mode} onChange={(e) => change(i, 'mode', e.target.value)}>
                  <option value="replace">חלופי</option>
                  <option value="add">מצטבר</option>
                </select>
              </label>
              <label>
                סוג ערבות
                <select value={r.type} onChange={(e) => change(i, 'type', e.target.value)}>
                  <option value="">כל הסוגים</option>
                  {Object.entries(guaranteeTypes).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              {(
                [
                  ['priority', 'עדיפות', 1],
                  ['annualRateBps', 'עמלה שנתית %', 100],
                  ['minDays', 'מיום', 1],
                  ['maxDays', 'עד יום', 1],
                  ['minUtilizationBps', 'מניצול %', 100],
                  ['maxUtilizationBps', 'עד ניצול %', 100],
                ] as const
              ).map(([key, label, scale]) => (
                <label key={key}>
                  {label}
                  <input
                    type="number"
                    value={r[key] / scale}
                    min={0}
                    step={scale === 100 ? '.01' : '1'}
                    onChange={(e) => change(i, key, Math.round(Number(e.target.value) * scale))}
                  />
                </label>
              ))}
            </div>
            <button
              type="button"
              className="text-button"
              onClick={() => setRules((a) => a.filter((_, j) => j !== i))}
            >
              הסרת כלל מהתמחור העתידי
            </button>
          </div>
        ))}
        {editable && (
          <>
            <button
              type="button"
              className="button secondary"
              onClick={() =>
                setRules((a) => [
                  ...a,
                  {
                    id: crypto.randomUUID(),
                    name: '',
                    priority: 10,
                    mode: 'replace',
                    type: '',
                    minDays: 1,
                    maxDays: 3650,
                    minUtilizationBps: 0,
                    maxUtilizationBps: 10000,
                    annualRateBps: 150,
                  },
                ])
              }
            >
              הוספת כלל
            </button>
            <label>
              נימוק לשינוי
              <input name="reason" minLength={3} required />
            </label>
            <ErrorBox message={error} />
            <button className="button primary" disabled={busy}>
              שמירת כללי תמחור
            </button>
          </>
        )}
      </fieldset>
    </form>
  );
}
