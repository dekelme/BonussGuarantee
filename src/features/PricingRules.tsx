import { SearchableSelect } from '../components/SearchableSelect';
import { NumberInput } from '../components/NumberInput';
import { useState, type FormEvent } from 'react';
import { guaranteeTypes, type Facility } from '../../shared/domain';
import type { PricingRule } from '../../shared/pricing';
import { api } from '../lib/api';
import { ErrorBox } from '../components/ui';
import { MoneyInput } from '../components/MoneyInput';
import type { DocumentFeeTier } from '../../shared/development';
export function PricingRules({
  facility: f,
  editable,
  admin,
  onSaved,
}: {
  facility: Facility;
  editable: boolean;
  admin: boolean;
  onSaved: () => void;
}) {
  const [rules, setRules] = useState<PricingRule[]>(f.pricingRules ?? []),
    [basis, setBasis] = useState(f.pricingBasis ?? 360),
    [tiers, setTiers] = useState<DocumentFeeTier[]>(f.documentFeeTiers ?? []),
    [maxDocumentFee, setMaxDocumentFee] = useState<string>(
      f.maxDocumentFeeMinor == null ? '' : String(f.maxDocumentFeeMinor / 100),
    ),
    [timing, setTiming] = useState(f.utilizationTiming ?? 'after'),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  function change(i: number, key: keyof PricingRule, value: string | number | null) {
    setRules((a) => a.map((r, j) => (j === i ? { ...r, [key]: value } : r)));
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    try {
      await api(`/facilities/${f.id}/pricing`, {
        version: f.version,
        rules,
        basis,
        utilizationTiming: timing,
        documentFeeTiers: tiers,
        maxDocumentFeeMinor:
          maxDocumentFee.trim() === '' ? null : Math.round(Number(maxDocumentFee) * 100),
        extensionGuaranteeDiscountBps: Math.round(
          Number(form.get('extensionGuaranteeDiscount')) * 100,
        ),
        extensionDocumentDiscountBps: Math.round(
          Number(form.get('extensionDocumentDiscount')) * 100,
        ),
        reason: form.get('reason'),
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
        <section className="pricing-rule">
          <h4>הנחות להארכת ערבות</h4>
          <p className="form-note">ההנחות חלות על החיוב של הארכת תוקף בלבד, כשהסכום נשאר זהה.</p>
          <div className="form-grid">
            <label>
              הנחה בעמלת ערבות (%)
              <NumberInput
                name="extensionGuaranteeDiscount"
                min={0}
                max={100}
                step={0.01}
                defaultValue={(f.extensionGuaranteeDiscountBps ?? 0) / 100}
              />
            </label>
            <label>
              הנחה בעמלת עריכת מסמכים (%)
              <NumberInput
                name="extensionDocumentDiscount"
                min={0}
                max={100}
                step={0.01}
                defaultValue={(f.extensionDocumentDiscountBps ?? 0) / 100}
              />
            </label>
          </div>
        </section>
        <div className="form-grid">
          <label>
            בסיס ימים
            <SearchableSelect
              label="בסיס ימים"
              disabled={!admin}
              value={basis}
              onValueChange={(selection) => setBasis(Number(selection) as 360 | 365 | 366)}
            >
              <option value="360">360</option>
              <option value="365">365</option>
              {basis === 366 && <option value="366">366 · תנאי קודם</option>}
            </SearchableSelect>
            <small>שינוי בסיס הימים למנהל מערכת בלבד. עסקאות קיימות שומרות על התמחור שלהן.</small>
          </label>
          <label>
            מדרגת ניצול לפי
            <SearchableSelect
              label="מדרגת ניצול לפי"
              value={timing}
              onValueChange={(selection) => setTiming(selection as 'before' | 'after')}
            >
              <option value="before">לפני הבקשה</option>
              <option value="after">אחרי הבקשה</option>
            </SearchableSelect>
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
                <SearchableSelect
                  label="אופן החלה"
                  value={r.mode}
                  onValueChange={(selection) => change(i, 'mode', selection)}
                >
                  <option value="replace">חלופי</option>
                  <option value="add">מצטבר</option>
                </SearchableSelect>
              </label>
              <label>
                סוג ערבות
                <SearchableSelect
                  label="סוג ערבות"
                  value={r.type}
                  onValueChange={(selection) => change(i, 'type', selection)}
                >
                  <option value="">כל הסוגים</option>
                  {Object.entries(guaranteeTypes).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </SearchableSelect>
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
                  <NumberInput
                    value={r[key] / scale}
                    min={0}
                    step={scale === 100 ? '.01' : '1'}
                    onChange={(e) => change(i, key, Math.round(Number(e.target.value) * scale))}
                  />
                </label>
              ))}
              <label>
                מניצול בש״ח
                <MoneyInput
                  value={(r.minUtilizationMinor ?? 0) / 100}
                  onValueChange={(v) => change(i, 'minUtilizationMinor', Math.round(v * 100))}
                />
              </label>
              <label>
                עד ניצול בש״ח (ריק = ללא תקרה)
                <MoneyInput
                  value={r.maxUtilizationMinor == null ? undefined : r.maxUtilizationMinor / 100}
                  onValueChange={(v) =>
                    change(i, 'maxUtilizationMinor', v ? Math.round(v * 100) : null)
                  }
                />
              </label>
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
                  ...[150, 130].map((rate, i) => ({
                    id: crypto.randomUUID(),
                    name: i ? 'ניצול מעל 10 מיליון ₪' : 'ניצול עד 10 מיליון ₪',
                    priority: 0,
                    mode: 'replace' as const,
                    type: '',
                    minDays: 1,
                    maxDays: 3650,
                    minUtilizationBps: 0,
                    maxUtilizationBps: 10000,
                    minUtilizationMinor: i ? 1000000001 : 0,
                    maxUtilizationMinor: i ? null : 1000000000,
                    annualRateBps: rate,
                  })),
                ])
              }
            >
              הוספת דוגמת מדרגות 10 מיליון ₪
            </button>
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
            <h3>מדרגות עמלת מסמכים</h3>
            <label>
              עמלת מסמכים מרבית בש״ח (רשות)
              <MoneyInput
                value={maxDocumentFee === '' ? undefined : Number(maxDocumentFee)}
                onRawChange={setMaxDocumentFee}
                showZero
                placeholder="ללא תקרה"
              />
              <small>השאירו ריק אם לא הוסכמה תקרה. המינימום אינו יכול לעלות על התקרה.</small>
            </label>
            <p className="form-note">
              השיעור של המדרגה חל על מלוא סכום הערבות. ללא מדרגות חלה עמלת המסמכים הקבועה.
            </p>
            {tiers.map((t, i) => (
              <div className="form-grid" key={i}>
                <label>
                  עד סכום בש״ח
                  {t.upToMinor === null ? (
                    <input value="ללא תקרה" readOnly />
                  ) : (
                    <MoneyInput
                      value={t.upToMinor / 100}
                      onValueChange={(v) =>
                        setTiers((a) =>
                          a.map((x, j) => (j === i ? { ...x, upToMinor: Math.round(v * 100) } : x)),
                        )
                      }
                      required
                    />
                  )}
                </label>
                <label>
                  שיעור עמלת מסמכים %
                  <NumberInput
                    step="0.01"
                    min="0"
                    max="100"
                    value={t.rateBps / 100}
                    onChange={(e) =>
                      setTiers((a) =>
                        a.map((x, j) =>
                          j === i ? { ...x, rateBps: Math.round(Number(e.target.value) * 100) } : x,
                        ),
                      )
                    }
                    required
                  />
                </label>
                {t.upToMinor !== null && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setTiers((a) => a.filter((_, j) => j !== i))}
                  >
                    הסרת מדרגה
                  </button>
                )}
              </div>
            ))}
            <div className="button-group">
              <button
                type="button"
                className="button secondary"
                disabled={tiers.length >= 20}
                onClick={() =>
                  setTiers((a) =>
                    a.length
                      ? [
                          ...a.slice(0, -1),
                          {
                            upToMinor: (a.at(-2)?.upToMinor ?? 0) + 30000000,
                            rateBps: a.at(-1)!.rateBps,
                          },
                          a.at(-1)!,
                        ]
                      : [
                          { upToMinor: 30000000, rateBps: 22 },
                          { upToMinor: null, rateBps: 22 },
                        ],
                  )
                }
              >
                הוספת מדרגה
              </button>
              <button
                type="button"
                className="button secondary"
                onClick={() => {
                  setTiers([
                    { upToMinor: 30000000, rateBps: 22 },
                    { upToMinor: 100000000, rateBps: 20 },
                    { upToMinor: null, rateBps: 15 },
                  ]);
                  setMaxDocumentFee('4500');
                }}
              >
                טעינת דוגמה 0.22% / 0.20% / 0.15%, תקרה 4,500 ₪
              </button>
              <button type="button" className="text-button" onClick={() => setTiers([])}>
                שימוש בעמלת מסמכים קבועה
              </button>
            </div>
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
