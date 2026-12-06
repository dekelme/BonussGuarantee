import { SearchableSelect } from '../components/SearchableSelect';
import { ReceivedDocumentInput } from '../components/ReceivedDocumentInput';
import {
  emptyReceipt,
  receivedDocumentSchema,
  type ReceiptDraft,
} from '../../shared/received-document';
import { NumberInput } from '../components/NumberInput';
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
import { IndexBasePicker, roadAndHousingComponents, type IndicesData } from './Indexation';
import { money } from '../lib/format';
import { Modal, Field, ErrorBox, Loading } from '../components/ui';
import { releaseEligibleOn } from '../../shared/release';
import { effectiveFacilityStatus, facilityStatuses } from '../../shared/facility-status';
import { EntityForm, type EntityKind } from './EntityForm';
import { initialVatBps } from '../../shared/vat';

const usableFacilities = (bootstrap: Bootstrap, ownerId: string, startsOn: string) =>
  bootstrap.facilities.filter(
    (f) =>
      f.companyId === ownerId &&
      effectiveFacilityStatus(f) === 'active' &&
      (!f.startsOn || f.startsOn <= startsOn),
  );

function reusableParties(source: Guarantee, bootstrap: Bootstrap): Partial<RequestInput> {
  const companyIsActive = (id: string) =>
    bootstrap.companies.some((company) => company.id === id && company.active !== 0);
  const ownerId = source.ownerId || source.companyId;
  const available = usableFacilities(bootstrap, ownerId, today());
  const facility = available.find(
    (item) =>
      item.id === source.facilityId &&
      item.companyIds.includes(source.companyId) &&
      item.allowedTypes.includes(source.type),
  );
  const sector = source.industrySector ?? '';
  return {
    ownerId: companyIsActive(ownerId) ? ownerId : '',
    companyId: companyIsActive(source.companyId) ? source.companyId : '',
    facilityId: facility?.id ?? '',
    beneficiaryId: bootstrap.beneficiaries.some(
      (item) => item.id === source.beneficiaryId && item.active !== 0,
    )
      ? source.beneficiaryId
      : '',
    industrySector: (bootstrap.industrySectors ?? industrySectors).some((item) => item === sector)
      ? sector
      : '',
    industryOther: sector === 'אחר' ? (source.industryOther ?? '') : '',
    type: source.type,
  };
}

export function NewGuarantee({
  bootstrap,
  onClose,
  onSaved,
  initial,
  template,
}: {
  bootstrap: Bootstrap;
  onClose: () => void;
  onSaved: (id: string) => void;
  initial?: Guarantee;
  template?: Guarantee;
}) {
  const [application, setApplication] = useState<ReceiptDraft>(emptyReceipt);
  const [indexSelection, setIndexSelection] = useState({ series: '', year: '' });
  const [step, setStep] = useState(0);
  const [confirmCapacity, setConfirmCapacity] = useState(false);
  const [confirmedCapacity, setConfirmedCapacity] = useState('');
  const stepBody = useRef<HTMLDivElement>(null);
  useEffect(() => {
    stepBody.current?.scrollTo({ top: 0 });
  }, [step]);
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
          manualFee: initial.pricing.manualFee ?? null,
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
      revision: number;
      data: {
        form?: Partial<RequestInput>;
        application?: ReceiptDraft;
        indexSelection?: { series: string; year: string };
        facilityChosen?: boolean;
        claimDaysInput?: string;
        alertEdited?: boolean;
        step?: number;
      };
    } | null;
  }>(initial ? null : '/request-form-draft');
  const [draftId, setDraftId] = useState<string>(() => crypto.randomUUID());
  const emptyForm = useRef(form);
  const [draftDirty, setDraftDirty] = useState(false);
  const [draftError, setDraftError] = useState('');
  const [draftRestored, setDraftRestored] = useState(false);
  const [templateLoaded, setTemplateLoaded] = useState(false);
  const draftRevision = useRef(0);
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !savedDraft) return;
    restored.current = true;
    if (!savedDraft.draft) {
      if (template) {
        const fields = reusableParties(template, bootstrap);
        setForm((current) => ({ ...current, ...fields }));
        setFacilityChosen(!!fields.facilityId);
        setTemplateLoaded(true);
      }
      return;
    }
    const { id, data, revision } = savedDraft.draft;
    draftRevision.current = revision;
    if (data.application) setApplication(data.application);
    if (data.indexSelection) setIndexSelection(data.indexSelection);
    if (!data || typeof data !== 'object' || !data.form || typeof data.form !== 'object') return;
    setDraftId(id);
    setForm((current) => ({ ...current, ...data.form }));
    setFacilityChosen(data.facilityChosen === true);
    setClaimDaysInput(typeof data.claimDaysInput === 'string' ? data.claimDaysInput : '');
    setAlertEdited(data.alertEdited === true);
    if (
      data.step === 1 &&
      data.facilityChosen === true &&
      requestSchema.safeParse({ ...emptyForm.current, ...data.form }).success
    )
      setStep(1);
    setDraftRestored(true);
  }, [savedDraft]);
  const snapshot = JSON.stringify({
    form,
    facilityChosen,
    claimDaysInput,
    alertEdited,
    application,
    indexSelection,
    step,
  });
  const latest = useRef({ snapshot, draftId, dirty: false });
  latest.current = { snapshot, draftId, dirty: draftDirty };
  const acknowledged = useRef('');
  const inFlight = useRef<Promise<void> | null>(null);
  const [draftSaving, setDraftSaving] = useState(false);
  async function persistDraft(): Promise<void> {
    if (initial || !latest.current.dirty) return;
    if (inFlight.current) {
      await inFlight.current;
      return persistDraft();
    }
    const current = latest.current;
    if (acknowledged.current === current.snapshot) return;
    const expectedRevision = draftRevision.current;
    const revision = Math.max(Date.now(), expectedRevision + 1);
    setDraftSaving(true);
    const pending = api('/request-form-draft', {
      id: current.draftId,
      revision,
      expectedRevision,
      data: JSON.parse(current.snapshot),
    }).then(() => {
      draftRevision.current = revision;
      acknowledged.current = current.snapshot;
      setDraftError('');
    });
    inFlight.current = pending;
    try {
      await pending;
    } finally {
      inFlight.current = null;
      setDraftSaving(false);
    }
    if (latest.current.draftId === current.draftId) await persistDraft();
  }
  useEffect(() => {
    if (initial || !draftDirty || draftLoading) return;
    const timer = window.setTimeout(() => {
      void persistDraft().catch((e: Error) => setDraftError(e.message));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [snapshot, draftId, draftDirty, draftLoading, initial]);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (initial || !latest.current.dirty || acknowledged.current === latest.current.snapshot)
        return;
      void persistDraft().catch(() => undefined);
      // Large uploaded files exceed the browser's keepalive quota: prevent silent loss.
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [initial]);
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
      await persistDraft();
      await api('/request-form-draft/discard', { id: draftId });
      setApplication(emptyReceipt());
      setIndexSelection({ series: '', year: '' });
      draftRevision.current = 0;
      acknowledged.current = '';
      setForm(emptyForm.current);
      setDraftId(crypto.randomUUID());
      setFacilityChosen(false);
      setClaimDaysInput('');
      setAlertEdited(false);
      setDraftDirty(false);
      setDraftRestored(false);
      setDraftError('');
      setStep(0);
      const fields = template ? reusableParties(template, directory) : null;
      if (fields) {
        setForm({ ...emptyForm.current, ...fields });
        setFacilityChosen(!!fields.facilityId);
      }
      setTemplateLoaded(!!fields);
    } catch {
      setDraftError('לא ניתן למחוק את הטיוטה. בדקו את החיבור ונסו שוב.');
    }
  }
  const set = <K extends keyof RequestInput>(k: K, v: RequestInput[K]) => {
    if (!initial) setDraftDirty(true);
    setForm((f) => ({ ...f, [k]: v }));
  };
  const eligible = usableFacilities(bootstrap, form.ownerId ?? '', form.startsOn);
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
    vatBps: bootstrap.vatBps ?? initialVatBps,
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
          vatBps: initial?.pricing.vatBps ?? bootstrap.vatBps ?? initialVatBps,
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
  const weightedIndices = form.initialIndexComponents;
  const roadAndHousing = roadAndHousingComponents(indices);
  const maySetFee = can(bootstrap.user.role, 'sensitive');
  const valid = requestSchema.safeParse(form);
  const checks =
    f && facilityChosen
      ? validateFacility(form, f).filter((check) => {
          if (check.id === 'company') return Boolean(form.companyId);
          if (['amount', 'capacity', 'committeeLimit'].includes(check.id))
            return form.principalMinor > 0;
          if (check.id === 'duration') return Boolean(form.startsOn && form.endsOn);
          if (check.id === 'expiry') return Boolean(form.endsOn);
          return true;
        })
      : [];
  const failures = checks.filter((check) => !check.pass);
  const capacityKey = `${form.facilityId}:${form.principalMinor}:${f?.availableMinor}`;
  const capacityOnly = !!form.facilityId && failures.length === 1 && failures[0].id === 'capacity';
  const capacityAccepted = capacityOnly && confirmedCapacity === capacityKey;
  const failureMessage = (check: (typeof checks)[number]) => {
    switch (check.id) {
      case 'company':
        return 'יש לבחור חברה מורשית או לאשר שיוך חיצוני.';
      case 'facility':
        return 'יש לבחור מסגרת פעילה שמתאימה לתאריך תחילת הערבות.';
      case 'type':
        return 'סוג הערבות שנבחר אינו מותר במסגרת.';
      case 'amount':
        return f
          ? `סכום הערבות חייב להיות בין ${money(f.minMinor)} ל־${money(f.maxMinor)}.`
          : check.label;
      case 'duration':
        return f ? `תקופת הערבות מוגבלת ל־${f.maxDays} ימים במסגרת זו.` : check.label;
      case 'capacity':
        return f ? `הסכום חורג מהיתרה הפנויה, ${money(f.availableMinor)}.` : check.label;
      case 'expiry':
        return 'תאריך הסיום חייב להיות היום או מאוחר יותר.';
      case 'committee':
        return 'נדרש אישור ועדה בתוקף למסגרת.';
      case 'committeeLimit':
        return 'העסקה חורגת ממגבלת הניצול שאישרה הוועדה.';
      default:
        return check.label;
    }
  };
  const pricing =
    f && valid.success
      ? price(
          form.principalMinor,
          form.startsOn,
          form.endsOn,
          {
            ...f,
            vatBps: initial?.pricing.vatBps ?? bootstrap.vatBps ?? initialVatBps,
          },
          form.type,
          form.manualFee,
        )
      : null;
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!facilityChosen) {
      setError('יש לבחור מסגרת או לבחור במפורש ללא מסגרת');
      stepBody.current?.querySelector<HTMLInputElement>('#guarantee-facility')?.focus();
      return;
    }
    if (!valid.success) {
      setError(valid.error.issues.map((i) => i.message).join(' · '));
      return;
    }
    if (weightedIndices?.some((part) => !part.baseValueId)) {
      setError('יש לבחור סדרה וחודש בסיס לכל רכיב הצמדה');
      return;
    }
    if (capacityOnly && !capacityAccepted) {
      setConfirmCapacity(true);
      return;
    }
    if (failures.length && !capacityAccepted) {
      setError(failures.map(failureMessage).join(' '));
      setStep(0);
      stepBody.current?.scrollTo({ top: 0 });
      return;
    }
    if (!initial && step > 0 && !receivedDocumentSchema.safeParse(application).success) {
      setError('יש לצרף בקשה חתומה שהתקבלה מהלקוח, להזין פרטי חתימה ולאמת אותה');
      stepBody.current?.querySelector('.received-document')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (step === 0) {
      setStep(1);
      return;
    }
    setBusy(true);
    try {
      await persistDraft();
      const result = await api<{ id: string }>(
        initial ? `/guarantees/${initial.id}/draft` : '/guarantees',
        {
          ...form,
          ...(!initial ? { formDraftId: draftId, application } : {}),
          standaloneTerms: !form.facilityId ? terms : undefined,
          capacityExceptionAcknowledged: capacityAccepted,
          ...(initial ? { version: initial.version } : {}),
        },
      );
      latest.current.dirty = false;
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
          className="modal-form request-wizard"
          onSubmit={submit}
          onInvalidCapture={(e) => {
            const target = e.target as HTMLElement;
            const section = target.closest('details');
            if (section) section.open = true;
          }}
          onChangeCapture={() => {
            if (!initial) setDraftDirty(true);
            if (error) setError('');
          }}
        >
          <div className="form-steps">
            <span
              className={step === 0 ? 'current' : 'complete'}
              aria-current={step === 0 ? 'step' : undefined}
            >
              1 <b>פרטי הערבות</b>
            </span>
            <i />
            <span
              className={step === 1 ? 'current' : ''}
              aria-current={step === 1 ? 'step' : undefined}
            >
              2 <b>{initial ? 'בדיקה ושמירה' : 'בדיקה והגשה'}</b>
            </span>
          </div>
          <div className="modal-body" ref={stepBody}>
            <ErrorBox message={draftError || draftLoadError} />
            {templateLoaded && step === 0 && (
              <p className="info-box">
                פרטי הבסיס מולאו מתוך {template?.number ?? 'הערבות שנבחרה'}. הזינו סכום, תוקף ומסמך
                חתום לבקשה החדשה.
              </p>
            )}
            {draftRestored && (
              <p className="form-note">
                שוחזרה טיוטת הבקשה האחרונה שלך. השינויים נשמרים אוטומטית עד ליצירת הבקשה.{' '}
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => void discardDraft()}
                >
                  {template ? 'מחיקת הטיוטה וטעינת פרטי הערבות' : 'מחיקת הטיוטה והתחלה מחדש'}
                </button>
              </p>
            )}
            {!initial && draftDirty && (
              <p role="status">
                {draftSaving
                  ? 'שומר טיוטה…'
                  : draftError
                    ? 'הטיוטה טרם נשמרה'
                    : 'טיוטה נשמרת אוטומטית'}
              </p>
            )}
            {step === 0 ? (
              <>
                <div className="form-section-title">החברה והמסגרת</div>
                <div className="form-grid">
                  <Field label="הלקוח / בעל המסגרת *">
                    <SearchableSelect
                      label="הלקוח / בעל המסגרת *"
                      required
                      disabled={!!initial}
                      value={form.ownerId ?? ''}
                      onValueChange={(nextValue) => {
                        const ownerId = nextValue;
                        const available = usableFacilities(bootstrap, ownerId, form.startsOn);
                        setFacilityChosen(available.length === 1);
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
                          <option key={c.id} value={c.id} data-search={c.registration}>
                            {c.name}
                          </option>
                        ))}
                    </SearchableSelect>
                  </Field>
                  <Field label="החברה הנערבת *">
                    <SearchableSelect
                      label="החברה הנערבת *"
                      required
                      disabled={!!initial}
                      value={form.companyId}
                      onValueChange={(nextValue) =>
                        setForm((f) => ({
                          ...f,
                          companyId: nextValue,
                          outsideCompanyAcknowledged: false,
                        }))
                      }
                    >
                      <option value="">בחירת חברה</option>
                      {directory.companies
                        .filter((c) => c.active !== 0)
                        .map((c) => (
                          <option key={c.id} value={c.id} data-search={c.registration}>
                            {c.name} · {c.registration}
                          </option>
                        ))}
                    </SearchableSelect>
                  </Field>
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
                    <SearchableSelect
                      id="guarantee-facility"
                      label="המסגרת שממנה מנוצל הקפסיטי"
                      disabled={!!initial}
                      value={facilityChosen ? form.facilityId || '__standalone' : '__choose'}
                      required
                      onValueChange={(nextValue) => {
                        const facilityId = nextValue === '__standalone' ? '' : nextValue;
                        setFacilityChosen(true);
                        setForm((prev) => ({
                          ...prev,
                          facilityId,
                          ...(facilityId ? {} : { manualFee: null }),
                          outsideCompanyAcknowledged: false,
                        }));
                      }}
                    >
                      <option value="__choose" disabled>
                        בחירת מסגרת
                      </option>
                      <option value="__standalone">ללא מסגרת</option>
                      {eligible.map((f) => (
                        <option key={f.id} value={f.id} data-search={f.companyName}>
                          {f.name}
                        </option>
                      ))}
                    </SearchableSelect>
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
                    <SearchableSelect
                      label="ענף משק עיקרי *"
                      required
                      value={form.industrySector}
                      onValueChange={(nextValue) => set('industrySector', nextValue)}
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
                    </SearchableSelect>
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
                    <details
                      className="full-width request-options"
                      open={form.groupOverride ? true : undefined}
                    >
                      <summary>שיוך לקבוצה אחרת</summary>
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
                    </details>
                  )}
                  <Field label="סוג הערבות *">
                    <SearchableSelect
                      label="סוג הערבות *"
                      value={form.type}
                      onValueChange={(selection) => set('type', selection as GuaranteeType)}
                    >
                      {Object.entries(guaranteeTypes).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </SearchableSelect>
                  </Field>
                  <Field label="המוטב *">
                    <SearchableSelect
                      label="המוטב *"
                      required
                      disabled={!!initial}
                      value={form.beneficiaryId}
                      onValueChange={(nextValue) => set('beneficiaryId', nextValue)}
                    >
                      <option value="">בחירת מוטב</option>
                      {directory.beneficiaries
                        .filter((b) => b.active !== 0)
                        .map((b) => (
                          <option key={b.id} value={b.id} data-search={b.registration}>
                            {b.name}
                          </option>
                        ))}
                    </SearchableSelect>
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
                  {(!initial || !!form.additionalBeneficiaryIds?.length) && (
                    <details
                      className="full-width request-options"
                      open={form.additionalBeneficiaryIds?.length ? true : undefined}
                    >
                      <summary>
                        מוטבים נוספים
                        {form.additionalBeneficiaryIds?.length
                          ? ` (${form.additionalBeneficiaryIds.length})`
                          : ''}
                      </summary>
                      <div className="form-grid">
                        {[0, 1].map((index) => (
                          <Field key={index} label={`מוטב נוסף ${index + 1} (רשות)`}>
                            <SearchableSelect
                              label={`מוטב נוסף ${index + 1} (רשות)`}
                              disabled={
                                !!initial || (index === 1 && !form.additionalBeneficiaryIds?.[0])
                              }
                              value={form.additionalBeneficiaryIds?.[index] ?? ''}
                              onValueChange={(nextValue) => {
                                const ids = [...(form.additionalBeneficiaryIds ?? [])];
                                ids[index] = nextValue;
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
                                    data-search={b.registration}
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
                            </SearchableSelect>
                          </Field>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
                <div className="form-section-title">סכום ותקופת הערבות</div>
                <div className="form-grid">
                  <Field
                    label="סכום הקרן בש״ח *"
                    hint={
                      f && form.facilityId
                        ? `יתרה פנויה במסגרת: ${money(f.availableMinor)}`
                        : undefined
                    }
                  >
                    <MoneyInput
                      required
                      readOnly={initial?.facilityKind === 'standalone'}
                      value={form.principalMinor / 100}
                      onValueChange={(value) => set('principalMinor', Math.round(value * 100))}
                      placeholder="0.00"
                    />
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
                    <NumberInput
                      required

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
                  <details
                    className="request-options full-width"
                    open={
                      form.initialIndexBaseId ||
                      weightedIndices?.length ||
                      indexSelection.series ||
                      form.manualFee
                        ? true
                        : undefined
                    }
                  >
                    <summary>הצמדה ותמחור חריג{form.manualFee ? ' · עמלה ידנית' : ''}</summary>
                    <div className="field">
                      <span>בסיס הצמדה</span>
                      {initial ? (
                        <small>רכיבי ההצמדה הקיימים נשמרים; שינוי מתבצע בכרטיס הבקשה.</small>
                      ) : (
                        <>
                          {roadAndHousing && (
                            <button
                              type="button"
                              className="button secondary"
                              onClick={() => set('initialIndexComponents', roadAndHousing)}
                            >
                              80% סלילה וגישור · 20% בנייה למגורים
                            </button>
                          )}
                          {weightedIndices ? (
                            <>
                              {weightedIndices.map((part, i) => (
                                <fieldset key={i}>
                                  <legend>רכיב {i + 1}</legend>
                                  <IndexBasePicker
                                    value={part.baseValueId}
                                    allowUnlinked={false}
                                    indices={indices}
                                    onChange={(baseValueId) =>
                                      set(
                                        'initialIndexComponents',
                                        weightedIndices.map((p, j) =>
                                          i === j ? { ...p, baseValueId } : p,
                                        ),
                                      )
                                    }
                                  />
                                  <Field label="משקל הרכיב באחוזים">
                                    <NumberInput
                                      min={0.01}
                                      max={100}
                                      step={0.01}
                                      required
                                      value={part.weightBps / 100}
                                      onChange={(e) =>
                                        set(
                                          'initialIndexComponents',
                                          weightedIndices.map((p, j) =>
                                            i === j
                                              ? {
                                                  ...p,
                                                  weightBps: Math.round(
                                                    Number(e.target.value) * 100,
                                                  ),
                                                }
                                              : p,
                                          ),
                                        )
                                      }
                                    />
                                  </Field>
                                </fieldset>
                              ))}
                              <small>
                                סך המשקל{' '}
                                {weightedIndices.reduce((sum, part) => sum + part.weightBps, 0) /
                                  100}
                                % מתוך 100%
                              </small>
                              {weightedIndices.length < (indices?.series.length ?? 0) && (
                                <button
                                  type="button"
                                  className="button secondary"
                                  onClick={() =>
                                    set('initialIndexComponents', [
                                      ...weightedIndices,
                                      { baseValueId: null, weightBps: 0 },
                                    ])
                                  }
                                >
                                  הוספת מדד
                                </button>
                              )}
                              {weightedIndices.length > 2 && (
                                <button
                                  type="button"
                                  className="button secondary"
                                  onClick={() =>
                                    set('initialIndexComponents', weightedIndices.slice(0, -1))
                                  }
                                >
                                  הסרת המדד האחרון
                                </button>
                              )}
                              <button
                                type="button"
                                className="button secondary"
                                onClick={() => {
                                  set(
                                    'initialIndexBaseId',
                                    weightedIndices[0]?.baseValueId ?? null,
                                  );
                                  set('initialIndexComponents', undefined);
                                }}
                              >
                                חזרה למדד אחד
                              </button>
                            </>
                          ) : (
                            <>
                              <IndexBasePicker
                                selection={indexSelection}
                                onSelectionChange={(value) => {
                                  setDraftDirty(true);
                                  setIndexSelection(value);
                                }}
                                value={form.initialIndexBaseId ?? null}
                                indices={indices}
                                onChange={(id) => set('initialIndexBaseId', id)}
                              />
                              {(indices?.series.length ?? 0) > 1 && (
                                <button
                                  type="button"
                                  className="button secondary"
                                  onClick={() =>
                                    set('initialIndexComponents', [
                                      {
                                        baseValueId: form.initialIndexBaseId ?? null,
                                        weightBps: 5000,
                                      },
                                      { baseValueId: null, weightBps: 5000 },
                                    ])
                                  }
                                >
                                  שילוב מדדים
                                </button>
                              )}
                            </>
                          )}
                        </>
                      )}
                      {indicesError && <small>לא ניתן לטעון מדדים: {indicesError}</small>}
                    </div>
                    {!!form.facilityId && maySetFee && (
                      <div className="field">
                        <label className="check-option">
                          <input
                            type="checkbox"
                            checked={!!form.manualFee}
                            onChange={(e) =>
                              set(
                                'manualFee',
                                e.target.checked ? { amountMinor: 0, reason: '' } : null,
                              )
                            }
                          />
                          עמלה ידנית לערבות זו
                        </label>
                        {form.manualFee && (
                          <>
                            <Field label="סכום העמלה לפני מע״מ, בש״ח">
                              <MoneyInput
                                required
                                showZero
                                value={form.manualFee.amountMinor / 100}
                                onValueChange={(value) =>
                                  set('manualFee', {
                                    ...form.manualFee!,
                                    amountMinor: Math.round(value * 100),
                                  })
                                }
                              />
                            </Field>
                            <Field label="נימוק לתמחור החריג">
                              <input
                                required
                                minLength={3}
                                maxLength={1000}
                                value={form.manualFee.reason}
                                onChange={(e) =>
                                  set('manualFee', { ...form.manualFee!, reason: e.target.value })
                                }
                              />
                            </Field>
                          </>
                        )}
                      </div>
                    )}
                  </details>
                  <details
                    className="request-options full-width"
                    open={alertEdited ? true : undefined}
                  >
                    <summary>
                      מועדי התראה ושחרור
                      {form.releaseOn
                        ? ` · שחרור צפוי ${form.releaseOn.split('-').reverse().join('.')}`
                        : ''}
                    </summary>
                    <div className="form-grid">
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
                  </details>
                </div>
                {facilityChosen && !form.facilityId && (
                  <>
                    <div className="form-section-title">תמחור עסקה ללא מסגרת · בסיס 360 ימים</div>
                    <div className="form-grid">
                      {(
                        [
                          ['annualRateBps', 'עמלה שנתית %', 100],
                          ['minFeeMinor', 'מינימום לערבות ₪', 100],
                          ['minDocumentFeeMinor', 'מינימום לעריכת מסמכים ₪', 100],
                          ['documentFeeMinor', 'עמלת מסמכים ₪', 100],
                        ] as const
                      ).map(([key, label, scale]) => (
                        <Field key={key} label={label}>
                          <NumberInput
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
                      <Field label="מע״מ (%)">
                        <input
                          readOnly
                          value={
                            (initial?.pricing.vatBps ?? bootstrap.vatBps ?? initialVatBps) / 100
                          }
                        />
                      </Field>
                    </div>
                  </>
                )}
                <details
                  className="request-options"
                  open={
                    form.contractNumber ||
                    form.fronterId ||
                    form.folderUrl ||
                    form.crmReference ||
                    form.notes
                      ? true
                      : undefined
                  }
                >
                  <summary>פרטים משלימים</summary>
                  <div className="form-grid">
                    <Field
                      label="מספר הזמנה / חוזה"
                      hint="רשות: מספר ההסכם או ההזמנה של העסקה, לצורך זיהוי ומילוי המסמכים."
                    >
                      <input
                        value={form.contractNumber}
                        onChange={(e) => set('contractNumber', e.target.value)}
                      />
                    </Field>
                    <Field label="פרונטר">
                      <SearchableSelect
                        label="פרונטר"
                        disabled={!!initial}
                        value={form.fronterId ?? ''}
                        onValueChange={(id) => set('fronterId', id || null)}
                      >
                        <option value="">ללא פרונטר</option>
                        {bootstrap.fronters
                          .filter((f) => f.active !== 0)
                          .map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name}
                            </option>
                          ))}
                      </SearchableSelect>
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
                </details>
                {checks.length > 0 && (
                  <div
                    className={
                      failures.length ? 'request-check-status has-errors' : 'request-check-status'
                    }
                    aria-live="polite"
                  >
                    {failures.length ? (
                      <>
                        <strong>יש לעדכן את הפרטים לפני ההגשה</strong>
                        <ul>
                          {failures.map((check) => (
                            <li key={check.id}>{failureMessage(check)}</li>
                          ))}
                        </ul>
                      </>
                    ) : (
                      <span>
                        {pricing
                          ? `בדיקות המסגרת תקינות · סך משוער לתשלום ${money(pricing.totalMinor)}`
                          : 'בדיקות המסגרת מתעדכנות לפי הפרטים שמולאו.'}
                      </span>
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                {capacityAccepted && (
                  <p className="info-box">
                    הבקשה תמתין לאישור מנהל לחריגה מהקפסיטי, ללא שריון עד לאישור.
                  </p>
                )}
                <div className="review-summary">
                  <ShieldCheck size={20} />
                  <div>
                    <h3>{company?.name}</h3>
                    <p>
                      {guaranteeTypes[form.type]} ·{' '}
                      {directory.beneficiaries.find((b) => b.id === form.beneficiaryId)?.name}
                    </p>
                  </div>
                  <strong>{money(form.principalMinor)}</strong>
                </div>
                <details className="request-options">
                  <summary>בדיקות התאמה למסגרת ({checks.length})</summary>
                  <div className="checks-grid">
                    {checks.map((c) => (
                      <div key={c.label} className={c.pass ? 'check-pass' : 'check-fail'}>
                        {c.pass ? <CheckCircle2 size={14} /> : <CircleX size={14} />}
                        <span>{c.label}</span>
                        <b>{c.pass ? 'תקין' : 'לא עומד בתנאי'}</b>
                      </div>
                    ))}
                  </div>
                </details>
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
                        <span>
                          {pricing.manualFee
                            ? 'עמלה ידנית'
                            : pricing.minimumApplied
                              ? 'עמלה (הוחל מינימום)'
                              : 'עמלה'}
                        </span>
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
                {!initial && (
                  <ReceivedDocumentInput
                    title="טופס הבקשה החתום שהתקבל מהלקוח"
                    value={application}
                    onChange={(value) => {
                      setDraftDirty(true);
                      setApplication(value);
                    }}
                  />
                )}
                <p className="form-note">
                  {initial
                    ? 'התיקונים יישמרו בטיוטה. לאחר השמירה יש להעביר שוב לאישור; סכום הקרן ישוריין בהגשה החוזרת.'
                    : capacityAccepted
                      ? 'פרטי הבקשה והתמחור יישמרו עם תיעוד החריגה.'
                      : 'הבקשה תישמר בסטטוס באישור וסכום הקרן ישוריין במסגרת שנבחרה. בעסקה ללא מסגרת אין ניצול מסגרת לקוח. התמחור נשמר עם הבקשה.'}
                </p>
              </>
            )}
          </div>
          <footer className="modal-footer">
            <ErrorBox message={error} />
            <button
              type="button"
              className="button secondary"
              onClick={
                step > 0
                  ? () => {
                      setError('');
                      setStep(step - 1);
                    }
                  : () => void closeForm()
              }
            >
              {step > 0 ? 'חזרה לפרטים' : initial ? 'ביטול' : 'סגירה ושמירת טיוטה'}
            </button>
            {step > 0 && !initial && (
              <button type="button" className="button secondary" onClick={() => void closeForm()}>
                סגירה ושמירת טיוטה
              </button>
            )}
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
      {confirmCapacity && (
        <Modal title="הבקשה חורגת מהקפסיטי הפנוי" onClose={() => setConfirmCapacity(false)}>
          <div className="modal-body">
            <p>
              סכום הבקשה הוא {money(form.principalMinor)} והיתרה הפנויה היא{' '}
              {money(f?.availableMinor ?? 0)}. החריגה היא{' '}
              {money(form.principalMinor - (f?.availableMinor ?? 0))}.
            </p>
            <p>אפשר להמשיך ולהגיש את הבקשה לאישור חריגה. היא תשריין קפסיטי רק לאחר אישור מנהל.</p>
          </div>
          <footer className="modal-footer">
            <button
              type="button"
              className="button secondary"
              onClick={() => setConfirmCapacity(false)}
            >
              חזרה לבקשה
            </button>
            <button
              type="button"
              className="button primary"
              onClick={() => {
                setConfirmedCapacity(capacityKey);
                setConfirmCapacity(false);
                setStep(1);
              }}
            >
              המשך עם בקשת חריגה
            </button>
          </footer>
        </Modal>
      )}
      {addingEntity && (
        <EntityForm
          kind={addingEntity}
          bootstrap={directory}
          onClose={() => setAddingEntity(undefined)}
          onSaved={async (id) => {
            const updated = await api<Bootstrap>('/bootstrap');
            setDirectory(updated);
            setDraftDirty(true);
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
