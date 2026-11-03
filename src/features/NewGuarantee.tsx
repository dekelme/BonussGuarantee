import { useEffect, useRef, useState, type FormEvent } from 'react';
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
import { api, useApi } from '../lib/api';
import { IndexBasePicker, type IndicesData } from './Indexation';
import { money } from '../lib/format';
import { Modal, Field, ErrorBox, Loading } from '../components/ui';
import { releaseEligibleOn } from '../../shared/release';
import { effectiveFacilityStatus, facilityStatuses } from '../../shared/facility-status';
import { EntityForm, type EntityKind } from './EntityForm';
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
  const [directory, setDirectory] = useState(bootstrap);
  const [addingEntity, setAddingEntity] =
    useState<Extract<EntityKind, 'companies' | 'beneficiaries'>>();
  const { data: indices, error: indicesError } = useApi<IndicesData>('/indices');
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
  const [claimDaysInput, setClaimDaysInput] = useState(initial ? String(initial.claimDays) : '');
  const [alertEdited, setAlertEdited] = useState(!!initial?.alertOn);
  const {
    data: savedDraft,
    loading: draftLoading,
    error: draftLoadError,
  } = useApi<{
    draft: {
      id: string;
      data: {
        form?: Partial<RequestInput>;
        facilityChosen?: boolean;
        claimDaysInput?: string;
        alertEdited?: boolean;
      };
    } | null;
  }>(initial ? null : '/request-form-draft');
  const [draftId, setDraftId] = useState<string>(() => crypto.randomUUID());
  const emptyForm = useRef(form);
  const [draftDirty, setDraftDirty] = useState(false);
  const [draftError, setDraftError] = useState('');
  const [draftRestored, setDraftRestored] = useState(false);
  const draftRevision = useRef(0);
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !savedDraft) return;
    restored.current = true;
    if (!savedDraft.draft) return;
    const { id, data } = savedDraft.draft;
    if (!data || typeof data !== 'object' || !data.form || typeof data.form !== 'object') return;
    setDraftId(id);
    setForm((current) => ({ ...current, ...data.form }));
    setFacilityChosen(data.facilityChosen === true);
    setClaimDaysInput(typeof data.claimDaysInput === 'string' ? data.claimDaysInput : '');
    setAlertEdited(data.alertEdited === true);
    setDraftRestored(true);
  }, [savedDraft]);
  async function persistDraft() {
    if (initial || !draftDirty) return;
    const revision = Math.max(Date.now(), draftRevision.current + 1);
    draftRevision.current = revision;
    await api('/request-form-draft', {
      id: draftId,
      revision,
      data: { form, facilityChosen, claimDaysInput, alertEdited },
    });
  }
  useEffect(() => {
    if (initial || !draftDirty || draftLoading) return;
    const timer = window.setTimeout(() => {
      void persistDraft()
        .then(() => setDraftError(''))
        .catch(() => setDraftError('שמירת הטיוטה האוטומטית נכשלה; יש לבדוק חיבור ולנסות שוב.'));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [
    form,
    facilityChosen,
    claimDaysInput,
    alertEdited,
    draftId,
    draftDirty,
    draftLoading,
    initial,
  ]);
  async function closeForm() {
    try {
      await persistDraft();
      onClose();
    } catch {
      setDraftError('לא ניתן לשמור את הטיוטה. בדקו את החיבור ונסו שוב.');
    }
  }
  async function discardDraft() {
    try {
      await api('/request-form-draft/discard', { id: draftId });
      setForm(emptyForm.current);
      setDraftId(crypto.randomUUID());
      setFacilityChosen(false);
      setClaimDaysInput('');
      setAlertEdited(false);
      setDraftDirty(false);
      setDraftRestored(false);
      setDraftError('');
    } catch {
      setDraftError('לא ניתן למחוק את הטיוטה. בדקו את החיבור ונסו שוב.');
    }
  }
  const set = <K extends keyof RequestInput>(k: K, v: RequestInput[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  const eligible = bootstrap.facilities.filter(
    (f) => f.companyId === form.ownerId && f.status === 'active' && f.expiresOn >= today(),
  );
  const selectedFacility = bootstrap.facilities.find((f) => f.id === form.facilityId);
  const closedFacilities = bootstrap.facilities.filter(
    (facility) =>
      facility.companyId === form.ownerId &&
      ['runoff', 'cancelled', 'expired'].includes(effectiveFacilityStatus(facility)),
  );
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
  const company = directory.companies.find((c) => c.id === form.companyId);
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
          ...(!initial ? { formDraftId: draftId } : {}),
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
        value &&
        claimDaysInput !== '' &&
        Number.isInteger(f.claimDays) &&
        f.claimDays >= 0 &&
        f.claimDays <= 365
          ? releaseEligibleOn({ endsOn: value, claimDays: f.claimDays, releaseOn: value })
          : '',
    }));
  }
  if (!initial && draftLoading)
    return (
      <Modal title="בקשה חדשה לערבות" onClose={onClose} wide>
        <Loading />
      </Modal>
    );
  return (
    <>
      <Modal
        title={initial ? 'תיקון טיוטה שהוחזרה' : 'בקשה חדשה לערבות'}
        subtitle={
          initial
            ? 'שמור את התיקונים ולאחר מכן העבר שוב לאישור'
            : 'בחר בעל מסגרת, חברה נערבת ומסגרת או עסקה ללא מסגרת'
        }
        onClose={() => void closeForm()}
        wide
      >
        <form
          onSubmit={submit}
          onChangeCapture={() => {
            if (!initial) setDraftDirty(true);
          }}
        >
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
            <ErrorBox message={draftError || draftLoadError} />
            {draftRestored && (
              <p className="form-note">
                שוחזרה טיוטת הבקשה האחרונה שלך. השינויים נשמרים אוטומטית עד ליצירת הבקשה.{' '}
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => void discardDraft()}
                >
                  מחיקת הטיוטה והתחלה מחדש
                </button>
              </p>
            )}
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
                      {directory.companies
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
                      {directory.companies
                        .filter((c) => c.active !== 0)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} · {c.registration}
                          </option>
                        ))}
                    </select>
                  </Field>
                  {[0, 1].map((index) => (
                    <Field key={index} label={`מוטב נוסף ${index + 1} (רשות)`}>
                      <select
                        disabled={!!initial || (index === 1 && !form.additionalBeneficiaryIds?.[0])}
                        value={form.additionalBeneficiaryIds?.[index] ?? ''}
                        onChange={(e) => {
                          const ids = [...(form.additionalBeneficiaryIds ?? [])];
                          ids[index] = e.target.value;
                          set(
                            'additionalBeneficiaryIds',
                            index === 0 && !ids[0] ? [] : ids.filter(Boolean),
                          );
                        }}
                      >
                        <option value="">ללא מוטב נוסף</option>
                        {directory.beneficiaries
                          .filter((b) => b.active !== 0)
                          .map((b) => (
                            <option
                              key={b.id}
                              value={b.id}
                              disabled={
                                b.id === form.beneficiaryId ||
                                form.additionalBeneficiaryIds?.some(
                                  (id, i) => i !== index && id === b.id,
                                )
                              }
                            >
                              {b.name}
                            </option>
                          ))}
                      </select>
                    </Field>
                  ))}
                  {!initial && (
                    <div className="full-width">
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => setAddingEntity('companies')}
                      >
                        הקמת חברה חדשה
                      </button>
                    </div>
                  )}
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
                  {form.ownerId && closedFacilities.length > 0 && !form.facilityId && (
                    <div className="form-note full-width" role="alert">
                      ללקוח קיימות מסגרות שאינן פתוחות להנפקות חדשות:{' '}
                      {closedFacilities
                        .map(
                          (facility) =>
                            `${facility.name} (${facilityStatuses[effectiveFacilityStatus(facility)]})`,
                        )
                        .join(', ')}
                      . לא ניתן להנפיק במסגרת סגורה; ערבות ללא מסגרת היא עסקה נפרדת.
                    </div>
                  )}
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
                      {Array.from(
                        new Set([
                          ...(directory.industrySectors ?? industrySectors),
                          ...(initial?.industrySector ? [initial.industrySector] : []),
                        ]),
                      ).map((s) => (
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
                            onChange={(e) =>
                              set('groupOverrideReason', e.target.value || undefined)
                            }
                          />
                        </Field>
                      )}
                    </>
                  )}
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
                      {directory.beneficiaries
                        .filter((b) => b.active !== 0)
                        .map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                    </select>
                  </Field>
                  {!initial && (
                    <div className="full-width">
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => setAddingEntity('beneficiaries')}
                      >
                        הקמת מוטב חדש
                      </button>
                    </div>
                  )}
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
                    {initial ? (
                      <small>רכיבי ההצמדה הקיימים נשמרים; שינוי מתבצע בכרטיס הבקשה.</small>
                    ) : (
                      <IndexBasePicker
                        value={form.initialIndexBaseId ?? null}
                        indices={indices}
                        onChange={(id) => set('initialIndexBaseId', id)}
                      />
                    )}
                    {indicesError && <small>לא ניתן לטעון מדדים: {indicesError}</small>}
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
                  <Field label="ימי חילוט *">
                    <input
                      required
                      type="number"
                      min="0"
                      max="365"
                      value={claimDaysInput}
                      onChange={(e) => {
                        const inputValue = e.target.value;
                        setClaimDaysInput(inputValue);
                        const days = Number(inputValue);
                        setForm((f) => ({
                          ...f,
                          claimDays: days,
                          releaseOn:
                            inputValue !== '' &&
                            f.endsOn &&
                            Number.isInteger(days) &&
                            days >= 0 &&
                            days <= 365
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
                      type="text"
                      dir="ltr"
                      placeholder="https:// או נתיב רשת מלא"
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
                      {directory.beneficiaries.find((b) => b.id === form.beneficiaryId)?.name}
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
              onClick={step === 1 ? () => setStep(0) : () => void closeForm()}
            >
              {step === 1 ? 'חזרה לפרטים' : 'ביטול'}
            </button>
            <button className="button primary" disabled={busy}>
              {busy
                ? 'שומר…'
                : step === 0
                  ? 'המשך לבדיקה'
                  : initial
                    ? 'שמירת תיקונים'
                    : 'יצירת בקשה'}
              <ArrowLeft size={17} />
            </button>
          </footer>
        </form>
      </Modal>
      {addingEntity && (
        <EntityForm
          kind={addingEntity}
          bootstrap={directory}
          onClose={() => setAddingEntity(undefined)}
          onSaved={async (id) => {
            const updated = await api<Bootstrap>('/bootstrap');
            setDirectory(updated);
            if (id)
              setForm((current) =>
                addingEntity === 'companies'
                  ? { ...current, companyId: id, outsideCompanyAcknowledged: false }
                  : { ...current, beneficiaryId: id },
              );
            setAddingEntity(undefined);
          }}
        />
      )}
    </>
  );
}
