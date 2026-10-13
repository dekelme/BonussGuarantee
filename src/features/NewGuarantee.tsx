import { useState, type FormEvent } from 'react';
import { CheckCircle2, CircleX, ArrowLeft, ShieldCheck } from 'lucide-react';
import {
  guaranteeTypes,
  requestSchema,
  price,
  today,
  validateFacility,
  can,
  type Bootstrap,
  type RequestInput,
  type GuaranteeType,
  type Guarantee,
} from '../../shared/domain';
import { defaultAlertOn, industrySectors } from '../../shared/development';
import { MoneyInput } from '../components/MoneyInput';
import { api } from '../lib/api';
import { money } from '../lib/format';
import { Modal, Field, ErrorBox } from '../components/ui';
import { releaseEligibleOn } from '../../shared/release';
export function NewGuarantee({
  bootstrap,
  onClose,
  onSaved,
  initial,
}: {
  bootstrap: Bootstrap;
  onClose: () => void;
  onSaved: (id: string) => void;
  initial?: Guarantee;
}) {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState<RequestInput>({
    companyId: '',
    facilityId: '',
    beneficiaryId: '',
    type: 'performance',
    principalMinor: 0,
    startsOn: today(),
    endsOn: '',
    releaseOn: '',
    claimDays: 0,
    contractNumber: '',
    folderUrl: '',
    crmReference: '',
    notes: '',
    fronterId: null,
    ownerId: '',
    outsideCompanyAcknowledged: false,
    industrySector: '',
    industryOther: '',
    creditClass: '',
    ...(initial
      ? {
          ...initial,
          industrySector: initial.industrySector ?? '',
          industryOther: initial.industryOther ?? '',
          creditClass: initial.creditClass ?? '',
          outsideCompanyAcknowledged: !!initial.outsideCompanyAcknowledged,
          facilityId: initial.facilityKind === 'standalone' ? '' : initial.facilityId,
          standaloneTerms: {
            annualRateBps: initial.pricing.annualRateBps,
            minFeeMinor:
              initial.pricing.minFeeMinor ??
              (initial.pricing.minimumApplied ? initial.pricing.feeMinor : 0),
            minDocumentFeeMinor: initial.pricing.minDocumentFeeMinor ?? 0,
            documentFeeMinor: initial.pricing.documentFeeMinor,
            vatBps: initial.pricing.vatBps,
          },
        }
      : {}),
  });
  const [facilityChosen, setFacilityChosen] = useState(!!initial);
  const [alertEdited, setAlertEdited] = useState(!!initial?.alertOn);
  const set = <K extends keyof RequestInput>(k: K, v: RequestInput[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  const eligible = bootstrap.facilities.filter(
    (f) => f.companyId === form.ownerId && f.status === 'active' && f.expiresOn >= today(),
  );
  const selectedFacility = bootstrap.facilities.find((f) => f.id === form.facilityId);
  const terms = form.standaloneTerms ?? {
    annualRateBps: 150,
    minFeeMinor: 50000,
    documentFeeMinor: 15000,
    minDocumentFeeMinor: 0,
    vatBps: 1800,
  };
  const f =
    selectedFacility ??
    (form.facilityId === '' && form.principalMinor > 0
      ? {
          id: '',
          name: 'ללא מסגרת',
          companyId: form.ownerId ?? form.companyId,
          companyName: '',
          currency: 'ILS',
          status: 'active',
          expiresOn: form.endsOn,
          limitMinor: form.principalMinor,
          minMinor: 1,
          maxMinor: form.principalMinor,
          maxDays: 3650,
          allowedTypes: [form.type],
          ...terms,
          pricingBasis: 360 as const,
          activeMinor: 0,
          reservedMinor: 0,
          availableMinor: form.principalMinor,
          exposureMinor: 0,
          companyIds: [form.companyId],
          version: 1,
        }
      : undefined);
  const outside = !!selectedFacility && !selectedFacility.companyIds.includes(form.companyId);
  const company = bootstrap.companies.find((c) => c.id === form.companyId);
  const valid = requestSchema.safeParse(form);
  const checks = f && valid.success ? validateFacility(form, f) : [];
  const pricing =
    f && valid.success
      ? price(form.principalMinor, form.startsOn, form.endsOn, f, form.type)
      : null;
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!facilityChosen) {
      setError('יש לבחור מסגרת או לבחור במפורש ללא מסגרת');
      return;
    }
    if (!valid.success) {
      setError(valid.error.issues.map((i) => i.message).join(' · '));
      return;
    }
    if (step === 0) {
      setStep(1);
      return;
    }
    if (checks.some((c) => !c.pass)) {
      setError('יש לתקן את תנאי המסגרת המסומנים לפני שמירה');
      return;
    }
    setBusy(true);
    try {
      const result = await api<{ id: string }>(
        initial ? `/guarantees/${initial.id}/draft` : '/guarantees',
        {
          ...form,
          standaloneTerms: !form.facilityId ? terms : undefined,
          ...(initial ? { version: initial.version } : {}),
        },
      );
      onSaved(result.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function setEnd(value: string) {
    setForm((f) => ({
      ...f,
      endsOn: value,
      ...(!alertEdited ? { alertOn: defaultAlertOn(value) || null } : {}),
      releaseOn:
        value && Number.isInteger(f.claimDays) && f.claimDays >= 0 && f.claimDays <= 365
          ? releaseEligibleOn({ endsOn: value, claimDays: f.claimDays, releaseOn: value })
          : '',
    }));
  }
  return (
    <Modal
      title={initial ? 'תיקון טיוטה שהוחזרה' : 'בקשה חדשה לערבות'}
      subtitle={
        initial
          ? 'שמור את התיקונים ולאחר מכן העבר שוב לאישור'
          : 'בחר בעל מסגרת, חברה נערבת ומסגרת או עסקה ללא מסגרת'
      }
      onClose={onClose}
      wide
    >
      <form onSubmit={submit}>
        <div className="form-steps">
          <span className={step === 0 ? 'current' : 'complete'}>
            1 <b>פרטי הערבות</b>
          </span>
          <i />
          <span className={step === 1 ? 'current' : ''}>
            2 <b>בדיקה ותמחור</b>
          </span>
        </div>
        <div className="modal-body">
          <ErrorBox message={error} />
          {step === 0 ? (
            <>
              <div className="form-section-title">החברה והמסגרת</div>
              <div className="form-grid">
                <Field label="הלקוח / בעל המסגרת *">
                  <select
                    required
                    disabled={!!initial}
                    value={form.ownerId ?? ''}
                    onChange={(e) => {
                      const ownerId = e.target.value;
                      const available = bootstrap.facilities.filter(
                        (f) =>
                          f.companyId === ownerId &&
                          f.status === 'active' &&
                          f.expiresOn >= today(),
                      );
                      setFacilityChosen(available.length <= 1);
                      setForm((prev) => ({
                        ...prev,
                        ownerId,
                        companyId: ownerId,
                        facilityId: available.length === 1 ? available[0].id : '',
                        outsideCompanyAcknowledged: false,
                      }));
                    }}
                  >
                    <option value="">בחירת לקוח</option>
                    {bootstrap.companies
                      .filter((c) => c.active !== 0)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </Field>
                <Field label="החברה הנערבת *">
                  <select
                    required
                    disabled={!!initial}
                    value={form.companyId}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        companyId: e.target.value,
                        outsideCompanyAcknowledged: false,
                      }))
                    }
                  >
                    <option value="">בחירת חברה</option>
                    {bootstrap.companies
                      .filter((c) => c.active !== 0)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} · {c.registration}
                        </option>
                      ))}
                  </select>
                </Field>
                <Field
                  label="המסגרת שממנה מנוצל הקפסיטי"
                  hint={
                    f ? `יתרה פנויה: ${money(f.availableMinor)}` : 'ערבות מזדמנת ללא מסגרת לקוח'
                  }
                >
                  <select
                    disabled={!!initial}
                    value={facilityChosen ? form.facilityId : '__choose'}
                    required
                    onChange={(e) => {
                      setFacilityChosen(true);
                      setForm((prev) => ({
                        ...prev,
                        facilityId: e.target.value,
                        outsideCompanyAcknowledged: false,
                      }));
                    }}
                  >
                    <option value="__choose" disabled>
                      בחירת מסגרת
                    </option>
                    <option value="">ללא מסגרת</option>
                    {eligible.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </Field>
                {outside && (
                  <div className="form-note full-width" role="alert">
                    החברה הנערבת אינה חלק מהחברות המורשות במסגרת של הלקוח שנבחר. הקפסיטי ינוצל אצל
                    בעל המסגרת.
                    <label className="check-option">
                      <input
                        type="checkbox"
                        required
                        checked={form.outsideCompanyAcknowledged}
                        onChange={(e) => set('outsideCompanyAcknowledged', e.target.checked)}
                      />
                      קראתי ואני מאשר את השיוך החיצוני לעסקה זו
                    </label>
                  </div>
                )}
                <Field label="ענף משק עיקרי *">
                  <select
                    required
                    value={form.industrySector}
                    onChange={(e) => set('industrySector', e.target.value)}
                  >
                    <option value="">בחירת ענף</option>
                    {industrySectors.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </Field>
                {form.industrySector === 'אחר' && (
                  <Field label="פירוט ענף אחר *">
                    <input
                      required
                      value={form.industryOther}
                      onChange={(e) => set('industryOther', e.target.value)}
                    />
                  </Field>
                )}
                {company && (
                  <div className="form-note full-width">
                    קבוצה: {company.groupName} · ח.פ. {company.registration} · מטבע: ש״ח
                  </div>
                )}
                {!initial && can(bootstrap.user.role, 'sensitive') && (
                  <>
                    <Field label="שינוי קבוצה בעסקה בלבד (רשות)">
                      <input
                        value={form.groupOverride ?? ''}
                        onChange={(e) => set('groupOverride', e.target.value || undefined)}
                        placeholder={company?.groupName}
                      />
                      <small>אינו משנה הרשאות שימוש במסגרת.</small>
                    </Field>
                    {form.groupOverride && (
                      <Field label="נימוק לשינוי קבוצה *">
                        <input
                          required
                          minLength={3}
                          value={form.groupOverrideReason ?? ''}
                          onChange={(e) => set('groupOverrideReason', e.target.value || undefined)}
                        />
                      </Field>
                    )}
                  </>
                )}
                <Field label="החברה הערבה">
                  <select
                    disabled={!!initial}
                    value={form.guarantorId ?? ''}
                    onChange={(e) => set('guarantorId', e.target.value || null)}
                  >
                    <option value="">בחירת חברה ערבה</option>
                    {bootstrap.companies
                      .filter((c) => c.active !== 0)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} · {c.registration}
                        </option>
                      ))}
                  </select>
                </Field>
                <Field label="סוג הערבות *">
                  <select
                    value={form.type}
                    onChange={(e) => set('type', e.target.value as GuaranteeType)}
                  >
                    {Object.entries(guaranteeTypes).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="המוטב *">
                  <select
                    required
                    disabled={!!initial}
                    value={form.beneficiaryId}
                    onChange={(e) => set('beneficiaryId', e.target.value)}
                  >
                    <option value="">בחירת מוטב</option>
                    {bootstrap.beneficiaries
                      .filter((b) => b.active !== 0)
                      .map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                  </select>
                </Field>
              </div>
              <div className="form-section-title">סכום ותקופת הערבות</div>
              <div className="form-grid">
                <Field label="סכום הקרן בש״ח *">
                  <MoneyInput
                    required
                    readOnly={initial?.facilityKind === 'standalone'}
                    value={form.principalMinor / 100}
                    onValueChange={(value) => set('principalMinor', Math.round(value * 100))}
                    placeholder="0.00"
                  />
                </Field>
                <Field label="בסיס הצמדה">
                  <input value="ללא הצמדה" readOnly />
                  <small>
                    מנהל עסקי או מנהל מערכת יכול להגדיר רכיבי הצמדה ולבחור מדד בסיס בלשונית הצמדה
                    בכרטיס הבקשה.
                  </small>
                </Field>
                <Field label="תחילת תוקף *">
                  <input
                    required
                    type="date"
                    min={initial ? undefined : today()}
                    value={form.startsOn}
                    onChange={(e) => set('startsOn', e.target.value)}
                  />
                </Field>
                <Field label="סיום תוקף *">
                  <input
                    required
                    type="date"
                    min={form.startsOn > today() ? form.startsOn : today()}
                    value={form.endsOn}
                    onChange={(e) => setEnd(e.target.value)}
                  />
                </Field>
                <Field label="ימי חילוט">
                  <input
                    type="number"
                    min="0"
                    max="365"
                    value={form.claimDays}
                    onChange={(e) => {
                      const days = Number(e.target.value);
                      setForm((f) => ({
                        ...f,
                        claimDays: days,
                        releaseOn:
                          f.endsOn && Number.isInteger(days) && days >= 0 && days <= 365
                            ? releaseEligibleOn({
                                endsOn: f.endsOn,
                                claimDays: days,
                                releaseOn: f.endsOn,
                              })
                            : '',
                      }));
                    }}
                  />
                </Field>
                <Field
                  label="שחרור מסגרת צפוי *"
                  hint="ערבות ללא חילוט פתוח משתחררת אוטומטית אחרי סיום יום התוקף; התאריך הידני רלוונטי לטיפול בחילוט"
                >
                  <input
                    required
                    type="date"
                    min={form.endsOn}
                    value={form.releaseOn}
                    onChange={(e) => set('releaseOn', e.target.value)}
                  />
                </Field>
                <Field label="תאריך התראה ייעודי">
                  <input
                    type="date"
                    value={form.alertOn ?? ''}
                    onChange={(e) => {
                      setAlertEdited(true);
                      set('alertOn', e.target.value || null);
                    }}
                  />
                </Field>
              </div>
              {!form.facilityId && (
                <>
                  <div className="form-section-title">תמחור עסקה ללא מסגרת · בסיס 360 ימים</div>
                  <div className="form-grid">
                    {(
                      [
                        ['annualRateBps', 'עמלה שנתית %', 100],
                        ['minFeeMinor', 'מינימום לערבות ₪', 100],
                        ['minDocumentFeeMinor', 'מינימום לעריכת מסמכים ₪', 100],
                        ['documentFeeMinor', 'עמלת מסמכים ₪', 100],
                        ['vatBps', 'מע״מ %', 100],
                      ] as const
                    ).map(([key, label, scale]) => (
                      <Field key={key} label={label}>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          disabled={!!initial}
                          required
                          value={(terms[key] ?? 0) / scale}
                          onChange={(e) =>
                            set('standaloneTerms', {
                              ...terms,
                              [key]: Math.round(Number(e.target.value) * scale),
                            })
                          }
                        />
                      </Field>
                    ))}
                  </div>
                </>
              )}
              <div className="form-section-title">פרטים משלימים</div>
              <div className="form-grid">
                <Field label="מספר הזמנה / חוזה">
                  <input
                    value={form.contractNumber}
                    onChange={(e) => set('contractNumber', e.target.value)}
                  />
                </Field>
                <Field label="פרונטר">
                  <select
                    disabled={!!initial}
                    value={form.fronterId ?? ''}
                    onChange={(e) => set('fronterId', e.target.value || null)}
                  >
                    <option value="">ללא פרונטר</option>
                    {bootstrap.fronters
                      .filter((f) => f.active !== 0)
                      .map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                  </select>
                </Field>
                <Field label="קישור לתיקיית המסמכים">
                  <input
                    type="url"
                    dir="ltr"
                    placeholder="https://"
                    value={form.folderUrl}
                    onChange={(e) => set('folderUrl', e.target.value)}
                  />
                </Field>
                <Field label="מזהה בקשה ב־Fireberry">
                  <input
                    value={form.crmReference}
                    onChange={(e) => set('crmReference', e.target.value)}
                  />
                </Field>
                <div className="full-width">
                  <Field label="הערות">
                    <textarea
                      rows={2}
                      value={form.notes}
                      onChange={(e) => set('notes', e.target.value)}
                    />
                  </Field>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="review-summary">
                <ShieldCheck size={30} />
                <div>
                  <h3>{company?.name}</h3>
                  <p>
                    {guaranteeTypes[form.type]} ·{' '}
                    {bootstrap.beneficiaries.find((b) => b.id === form.beneficiaryId)?.name}
                  </p>
                </div>
                <strong>{money(form.principalMinor)}</strong>
              </div>
              <div className="form-section-title">בדיקות התאמה למסגרת</div>
              <div className="checks-grid">
                {checks.map((c) => (
                  <div key={c.label} className={c.pass ? 'check-pass' : 'check-fail'}>
                    {c.pass ? <CheckCircle2 size={18} /> : <CircleX size={18} />}
                    <span>{c.label}</span>
                    <b>{c.pass ? 'תקין' : 'לא עומד בתנאי'}</b>
                  </div>
                ))}
              </div>
              {pricing && (
                <>
                  <div className="form-section-title">פירוט תמחור</div>
                  <div className="price-breakdown">
                    <div>
                      <span>שיעור עמלה שנתי</span>
                      <b>{pricing.annualRateBps / 100}%</b>
                    </div>
                    <div>
                      <span>תקופה · בסיס {pricing.basis} ימים</span>
                      <b>{pricing.days} ימים</b>
                    </div>
                    <div>
                      <span>עמלה {pricing.minimumApplied ? '(הוחל מינימום)' : ''}</span>
                      <b>{money(pricing.feeMinor)}</b>
                    </div>
                    <div>
                      <span>עמלת מסמכים</span>
                      <b>{money(pricing.documentFeeMinor)}</b>
                    </div>
                    <div>
                      <span>מע״מ ({pricing.vatBps / 100}%)</span>
                      <b>{money(pricing.vatMinor)}</b>
                    </div>
                    <div className="price-total">
                      <span>סך לתשלום</span>
                      <b>{money(pricing.totalMinor)}</b>
                    </div>
                  </div>
                </>
              )}
              <p className="form-note">
                {initial
                  ? 'התיקונים יישמרו בטיוטה. לאחר השמירה יש להעביר שוב לאישור; סכום הקרן ישוריין בהגשה החוזרת.'
                  : 'הבקשה תישמר בסטטוס באישור וסכום הקרן ישוריין במסגרת שנבחרה. בעסקה ללא מסגרת אין ניצול מסגרת לקוח. התמחור נשמר עם הבקשה.'}
              </p>
            </>
          )}
        </div>
        <footer className="modal-footer">
          <button
            type="button"
            className="button secondary"
            onClick={step === 1 ? () => setStep(0) : onClose}
          >
            {step === 1 ? 'חזרה לפרטים' : 'ביטול'}
          </button>
          <button className="button primary" disabled={busy}>
            {busy ? 'שומר…' : step === 0 ? 'המשך לבדיקה' : initial ? 'שמירת תיקונים' : 'יצירת בקשה'}
            <ArrowLeft size={17} />
          </button>
        </footer>
      </form>
    </Modal>
  );
}
