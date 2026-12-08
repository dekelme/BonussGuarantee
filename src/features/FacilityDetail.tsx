import { SearchableSelect } from '../components/SearchableSelect';
import { NumberInput } from '../components/NumberInput';
import { ResourceReference } from '../components/ResourceReference';
import { facilityStatuses, effectiveFacilityStatus } from '../../shared/facility-status';
import { vatStatusText } from '../../shared/vat';
import { useQueryState } from '../lib/query-state';
import { DocumentsPanel } from './DocumentsPanel';
import { HistoryPanel } from './HistoryPanel';
import { useState, type FormEvent } from 'react';
import {
  can,
  guaranteeTypes,
  type Bootstrap,
  type Facility,
  type AuditEvent,
  type Guarantee,
  type DocumentLink,
  type Portfolio,
} from '../../shared/domain';
import { api, useApi } from '../lib/api';
import { money, date } from '../lib/format';
import { Modal, Loading, ErrorBox, Empty, Field } from '../components/ui';
import { GuaranteeTable } from '../components/GuaranteeTable';
import { MoneyInput } from '../components/MoneyInput';
import { CompanySelection } from '../components/CompanySelection';
import { PricingRules } from './PricingRules';
import { PortfolioAnalytics } from '../components/PortfolioAnalytics';
interface Collateral {
  id: string;
  kind: string;
  description: string;
  amountMinor: number;
  percentageBps: number;
  expiresOn: string;
  url: string;
  notes: string;
}
interface Approval {
  id: string;
  approver: string;
  approvedOn: string;
  limitMinor: number;
  expiresOn: string;
  restrictions: string;
  url: string;
}
interface Detail {
  analytics: Portfolio;
  facility: Facility;
  agentEligibility?: { name: string; startsOn: string; endsOn: string } | null;
  collateral: Collateral[];
  approvals: Approval[];
  documents: DocumentLink[];
  events: AuditEvent[];
  guarantees: Guarantee[];
}
const tabs = {
  overview: 'סקירה',
  companies: 'חברות מורשות',
  conditions: 'תנאים',
  pricing: 'תמחור',
  guarantees: 'ערבויות',
  collateral: 'בטוחות',
  approvals: 'אישורי ועדה',
  documents: 'מסמכים',
  history: 'היסטוריה',
};
export function FacilityDetail({
  id,
  bootstrap,
  onClose,
  onChanged,
  onGuarantees,
  onSelect,
}: {
  id: string;
  bootstrap: Bootstrap;
  onClose: () => void;
  onChanged: () => void;
  onGuarantees: (id: string, status?: 'claimed') => void;
  onSelect: (id: string) => void;
}) {
  const [tab, setTab] = useQueryState<keyof typeof tabs>(
      'facility.tab',
      'overview',
      Object.keys(tabs),
    ),
    [revision, setRevision] = useState(0),
    [edit, setEdit] = useState(false);
  const { data, error, loading } = useApi<Detail>(
    `/facilities/${encodeURIComponent(id)}`,
    revision,
  );
  function changed() {
    setEdit(false);
    setRevision((x) => x + 1);
    onChanged();
  }
  const f = data?.facility,
    editable = can(bootstrap.user.role, 'sensitive');
  return (
    <Modal title={f?.name ?? 'כרטיס מסגרת'} subtitle={f?.companyName} onClose={onClose} wide>
      <div className="tabs">
        {Object.entries(tabs).map(([key, label]) => (
          <button
            key={key}
            className={tab === key ? 'active' : ''}
            onClick={() => {
              setTab(key as keyof typeof tabs);
              setEdit(false);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="modal-body">
        {!editable &&
          ['companies', 'conditions', 'pricing', 'collateral', 'approvals'].includes(tab) && (
            <p className="form-note">
              עריכת תנאים, תמחור ואישורי מסגרת דורשת תפקיד מנהל עסקי. החשבון הנוכחי מאפשר כאן צפייה
              בלבד.
            </p>
          )}
        <ErrorBox message={error} />
        {loading ? (
          <Loading />
        ) : (
          f &&
          data && (
            <>
              {!!f.claimHold && (
                <div className="info-box">
                  <p>
                    המסגרת מוקפאת עקב חילוט פתוח. מכרטיס הערבות אפשר לתעד גבייה מהנערב ולגשת לאישור
                    שחרור המסגרת.
                  </p>
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => onGuarantees(id, 'claimed')}
                  >
                    פתיחת ערבויות בחילוט
                  </button>
                </div>
              )}
              {['overview', 'companies', 'conditions', 'pricing'].includes(tab) &&
                (edit ? (
                  <FacilityEditor
                    facility={f}
                    bootstrap={bootstrap}
                    onSaved={changed}
                    onCancel={() => setEdit(false)}
                  />
                ) : (
                  <>
                    {editable && (
                      <button className="button secondary" onClick={() => setEdit(true)}>
                        עריכת פרטי המסגרת
                      </button>
                    )}
                    {tab === 'overview' && (
                      <dl className="details-grid">
                        {[
                          ['מסגרת מאושרת', money(f.limitMinor)],
                          ['קרן בניצול', money(f.activeMinor)],
                          ['בתהליך', money(f.reservedMinor)],
                          ['קפסיטי פנוי', money(f.availableMinor)],
                          ['חשיפה משוערכת', money(f.exposureMinor)],
                          [
                            'מח״מ המסגרת',
                            `${data.analytics.durationYears.toFixed(2)} שנים · ${date(data.analytics.asOf)}`,
                          ],
                          ['סכום מבוטח', money(f.insuredMinor ?? 0)],
                          ['תחילת המסגרת', date(f.startsOn ?? '')],
                          ['תוקף', date(f.expiresOn)],
                          ['סטטוס', facilityStatuses[effectiveFacilityStatus(f)]],
                          ...(data?.agentEligibility
                            ? [
                                ['סוכן משויך', data.agentEligibility.name],
                                [
                                  'זכאות לעמלות',
                                  `${date(data.agentEligibility.startsOn)} – ${date(data.agentEligibility.endsOn)}`,
                                ],
                              ]
                            : []),
                        ].map(([k, v]) => (
                          <div key={k}>
                            <dt>{k}</dt>
                            <dd>{v}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                    {tab === 'companies' && (
                      <div
                        className="table-scroll"
                        role="region"
                        aria-label="חברות מורשות במסגרת"
                        tabIndex={0}
                      >
                        <table>
                          <thead>
                            <tr>
                              <th>חברה מורשית</th>
                              <th>ח.פ.</th>
                              <th>קבוצה</th>
                            </tr>
                          </thead>
                          <tbody>
                            {bootstrap.companies
                              .filter((c) => f.companyIds.includes(c.id))
                              .map((c) => (
                                <tr key={c.id}>
                                  <td>
                                    {c.name}
                                    {c.id === f.companyId ? ' · לווה ראשי' : ''}
                                  </td>
                                  <td>{c.registration}</td>
                                  <td>{c.groupName}</td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {tab === 'conditions' && (
                      <>
                        <dl className="details-grid">
                          <div>
                            <dt>סכום מינימום</dt>
                            <dd>{money(f.minMinor)}</dd>
                          </div>
                          <div>
                            <dt>סכום מקסימום</dt>
                            <dd>{money(f.maxMinor)}</dd>
                          </div>
                          <div>
                            <dt>תקופה מקסימלית</dt>
                            <dd>{f.maxDays} ימים</dd>
                          </div>
                          <div>
                            <dt>סוגים מותרים</dt>
                            <dd>{f.allowedTypes.map((t) => guaranteeTypes[t]).join(' · ')}</dd>
                          </div>
                        </dl>
                        <p>{f.underwritingNotes || 'לא הוזנו תנאים נוספים'}</p>
                      </>
                    )}
                    {tab === 'pricing' && (
                      <>
                        <dl className="details-grid">
                          {[
                            ['שיעור שנתי', `${f.annualRateBps / 100}%`],
                            ['עמלת מינימום לערבות', money(f.minFeeMinor)],
                            ['מינימום לעריכת מסמכים', money(f.minDocumentFeeMinor ?? 0)],
                            ['עמלת מסמכים', money(f.documentFeeMinor)],
                            ['מע״מ', `${(bootstrap.vatBps ?? f.vatBps) / 100}%`],
                          ].map(([k, v]) => (
                            <div key={k}>
                              <dt>{k}</dt>
                              <dd>{v}</dd>
                            </div>
                          ))}
                        </dl>
                        <p className="form-note">
                          תמחור נשמר בבקשה בזמן הקמתה. שינוי מחיר המסגרת אינו משנה עסקאות שכבר
                          נוצרו.
                        </p>
                      </>
                    )}
                  </>
                ))}
              {tab === 'pricing' && !edit && (
                <PricingRules
                  key={f.version}
                  facility={f}
                  editable={editable}
                  admin={bootstrap.user.role === 'admin'}
                  onSaved={changed}
                />
              )}
              {tab === 'overview' && !edit && <PortfolioAnalytics data={data.analytics} />}
              {tab === 'guarantees' && (
                <>
                  <p className="form-note">עד 50 רשומות אחרונות. לרשימה מלאה עם חיפוש וסינון:</p>
                  <button className="button secondary" onClick={() => onGuarantees(id)}>
                    פתיחת ערבויות המסגרת
                  </button>
                  <GuaranteeTable items={data.guarantees} onSelect={onSelect} />
                </>
              )}
              {tab === 'collateral' && (
                <>
                  {editable && <RecordForm kind="collateral" id={id} onSaved={changed} />}
                  <div
                    className="table-scroll"
                    role="region"
                    aria-label="בטוחות המסגרת"
                    tabIndex={0}
                  >
                    <table>
                      <thead>
                        <tr>
                          <th>בטוחה</th>
                          <th>סכום / שיעור</th>
                          <th>תוקף</th>
                          <th>מסמך</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.collateral.map((x) => (
                          <tr key={x.id}>
                            <td>
                              {x.kind}
                              <small>{x.description}</small>
                            </td>
                            <td>
                              {money(x.amountMinor)} / {x.percentageBps / 100}%
                            </td>
                            <td>{date(x.expiresOn)}</td>
                            <td>
                              {x.url && (
                                <ResourceReference
                                  reference={x.url}
                                  record={{ kind: 'collateral', id: x.id }}
                                >
                                  מסמך בטוחה ↗
                                </ResourceReference>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {!data.collateral.length && <Empty text="טרם הוזנו בטוחות" />}
                </>
              )}
              {tab === 'approvals' && (
                <>
                  <p className="form-note">
                    {f.committeeRequired
                      ? 'נדרש אישור ועדה בתוקף. נבדק האישור האחרון שהגיע מועדו, לרבות תקרת הניצול המחויב; מגבלות מילוליות מחייבות אישור מנהל עסקי בערבות.'
                      : 'אישור ועדה אינו מוגדר כחובה במסגרת זו. ניתן לשנות זאת בלשונית התנאים.'}
                  </p>
                  {editable && <RecordForm kind="approvals" id={id} onSaved={changed} />}
                  <div
                    className="table-scroll"
                    role="region"
                    aria-label="אישורי הוועדה"
                    tabIndex={0}
                  >
                    <table>
                      <thead>
                        <tr>
                          <th>גורם מאשר</th>
                          <th>מועד אישור</th>
                          <th>סכום מאושר</th>
                          <th>תוקף</th>
                          <th>מגבלות</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.approvals.map((x) => (
                          <tr key={x.id}>
                            <td>
                              {x.approver}
                              {x.url && (
                                <small>
                                  <ResourceReference
                                    reference={x.url}
                                    record={{ kind: 'approval', id: x.id }}
                                  >
                                    מסמך אישור ↗
                                  </ResourceReference>
                                </small>
                              )}
                            </td>
                            <td>{date(x.approvedOn)}</td>
                            <td>{money(x.limitMinor)}</td>
                            <td>{date(x.expiresOn)}</td>
                            <td>{x.restrictions}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {!data.approvals.length && <Empty text="טרם נקלטו אישורי ועדה" />}
                </>
              )}
              {tab === 'documents' && (
                <DocumentsPanel
                  entityId={id}
                  entityType="facility"
                  documents={data.documents}
                  editable={can(bootstrap.user.role, 'write')}
                  onSaved={changed}
                />
              )}
              {tab === 'history' && (
                <HistoryPanel entityType="facility" entityId={id} revision={revision} />
              )}
            </>
          )
        )}
      </div>
    </Modal>
  );
}
function FacilityEditor({
  facility: f,
  bootstrap,
  onSaved,
  onCancel,
}: {
  facility: Facility;
  bootstrap: Bootstrap;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [primaryId, setPrimaryId] = useState(f.companyId);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget),
      s = (key: string) => String(form.get(key) ?? ''),
      n = (key: string) => Number(String(form.get(key) ?? '').replaceAll(',', ''));
    setBusy(true);
    try {
      await api(`/facilities/${f.id}`, {
        ...f,
        name: s('name'),
        companyId: s('companyId'),
        companyIds: form.getAll('companyIds'),
        limitMinor: Math.round(n('limitMinor') * 100),
        insuredMinor: Math.round(n('insuredMinor') * 100),
        expiresOn: s('expiresOn'),
        startsOn: s('startsOn') || null,
        startApprovalReason: s('startApprovalReason'),
        status: s('status'),
        minMinor: Math.round(n('minMinor') * 100),
        maxMinor: Math.round(n('maxMinor') * 100),
        maxDays: n('maxDays'),
        annualRateBps: Math.round(n('annualRateBps') * 100),
        minFeeMinor: Math.round(n('minFeeMinor') * 100),
        documentFeeMinor: Math.round(n('documentFeeMinor') * 100),
        minDocumentFeeMinor: Math.round(n('minDocumentFeeMinor') * 100),
        allowedTypes: form.getAll('allowedTypes'),
        underwritingNotes: s('underwritingNotes'),
        committeeRequired: form.has('committeeRequired') ? 1 : 0,
        reason: s('reason'),
      });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save}>
      <ErrorBox message={error} />
      <div className="form-grid">
        <Field label="שם מסגרת">
          <input name="name" defaultValue={f.name} required />
        </Field>
        <Field label="לווה ראשי">
          <SearchableSelect
            label="חברה ראשית"
            name="companyId"
            value={primaryId}
            onValueChange={(nextValue) => setPrimaryId(nextValue)}
          >
            {bootstrap.companies.map((c) => (
              <option key={c.id} value={c.id} data-search={c.registration}>
                {c.name}
              </option>
            ))}
          </SearchableSelect>
        </Field>
        <Field label="סטטוס">
          <SearchableSelect label="סטטוס" name="status" defaultValue={f.status}>
            {Object.entries(facilityStatuses).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </SearchableSelect>
        </Field>
        <Field label="תחילת המסגרת">
          <input type="date" name="startsOn" defaultValue={f.startsOn ?? ''} />
        </Field>
        <Field label="נימוק / אישור תחילה בדיעבד">
          <input name="startApprovalReason" defaultValue={f.startApprovalReason ?? ''} />
        </Field>
        <Field label="תוקף">
          <input type="date" name="expiresOn" defaultValue={f.expiresOn} required />
        </Field>
        {(
          [
            ['limitMinor', 'סכום מסגרת ₪', f.limitMinor / 100],
            ['insuredMinor', 'סכום מבוטח ₪', (f.insuredMinor ?? 0) / 100],
            ['minMinor', 'מינימום לערבות ₪', f.minMinor / 100],
            ['maxMinor', 'מקסימום לערבות ₪', f.maxMinor / 100],
            ['maxDays', 'תקופה מקסימלית בימים', f.maxDays],
            ['annualRateBps', 'עמלה שנתית %', f.annualRateBps / 100],
            ['minFeeMinor', 'עמלת מינימום לערבות ₪', f.minFeeMinor / 100],
            ['minDocumentFeeMinor', 'מינימום לעריכת מסמכים ₪', (f.minDocumentFeeMinor ?? 0) / 100],
            ['documentFeeMinor', 'עמלת מסמכים ₪', f.documentFeeMinor / 100],
          ] as const
        ).map(([name, label, value]) => (
          <Field key={name} label={label}>
            {name.endsWith('Minor') ? (
              <MoneyInput name={name} defaultValue={value} required />
            ) : (
              <NumberInput
                name={name}

                min="0"
                step={name === 'maxDays' ? '1' : '.01'}
                defaultValue={value}
                required
              />
            )}
          </Field>
        ))}
        <Field label="מע״מ (%)" hint={vatStatusText(bootstrap.vatSync)}>
          <input readOnly value={(bootstrap.vatBps ?? f.vatBps) / 100} />
        </Field>
        <fieldset className="span-2">
          <legend>חברות מורשות</legend>
          <CompanySelection
            companies={bootstrap.companies}
            primaryId={primaryId}
            selected={f.companyIds}
          />
        </fieldset>
        <fieldset className="span-2">
          <legend>סוגי ערבויות מותרים</legend>
          {Object.entries(guaranteeTypes).map(([v, l]) => (
            <label className="check-option" key={v}>
              <input
                name="allowedTypes"
                value={v}
                type="checkbox"
                defaultChecked={f.allowedTypes.includes(v as keyof typeof guaranteeTypes)}
              />
              {l}
            </label>
          ))}
        </fieldset>
        <Field label="תנאים חיתומיים נוספים">
          <textarea name="underwritingNotes" defaultValue={f.underwritingNotes} />
        </Field>
        <label className="check-option">
          <input name="committeeRequired" type="checkbox" defaultChecked={!!f.committeeRequired} />
          נדרש אישור ועדה לפני שריון והנפקה
        </label>
        <Field label="נימוק לשינוי *">
          <textarea name="reason" minLength={3} required />
        </Field>
      </div>
      <div className="modal-footer">
        <button type="button" className="button secondary" onClick={onCancel}>
          ביטול
        </button>
        <button className="button primary" disabled={busy}>
          שמירת שינוי
        </button>
      </div>
    </form>
  );
}
function RecordForm({
  kind,
  id,
  onSaved,
}: {
  kind: 'collateral' | 'approvals';
  id: string;
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const fields =
    kind === 'collateral'
      ? [
          ['kind', 'סוג בטוחה', 'text'],
          ['description', 'תיאור', 'text'],
          ['amount', 'סכום ₪', 'number'],
          ['percentage', 'שיעור %', 'number'],
          ['expiresOn', 'תוקף', 'date'],
          ['notes', 'הערות', 'text'],
        ]
      : [
          ['approver', 'גורם מאשר', 'text'],
          ['approvedOn', 'תאריך אישור', 'date'],
          ['amount', 'סכום מאושר ₪', 'number'],
          ['expiresOn', 'תוקף', 'date'],
          ['restrictions', 'מגבלות מיוחדות', 'text'],
        ];
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      v = (k: string) => String(f.get(k) ?? '');
    const base = Object.fromEntries(f.entries());
    setBusy(true);
    setError('');
    try {
      await api(`/facilities/${id}/${kind}`, {
        ...base,
        ...(kind === 'collateral'
          ? {
              amountMinor: Math.round(Number(v('amount')) * 100),
              percentageBps: Math.round(Number(v('percentage')) * 100),
            }
          : { limitMinor: Math.round(Number(v('amount')) * 100) }),
      });
      setOpen(false);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button className="button secondary" onClick={() => setOpen(!open)}>
        {open ? 'סגירת הטופס' : kind === 'collateral' ? 'הוספת בטוחה' : 'קליטת אישור ועדה'}
      </button>
      {open && (
        <form onSubmit={submit} className="record-form">
          <div className="form-grid">
            {fields.map(([name, label, type]) => (
              <Field key={name} label={label}>
                {type === 'number' ? (
                  <NumberInput name={name} required min="0" step=".01" />
                ) : (
                  <input
                    name={name}
                    type={type}
                    list={
                      kind === 'collateral' && name === 'kind'
                        ? 'collateral-kind-options'
                        : undefined
                    }
                    required={!['notes', 'restrictions'].includes(name)}
                    min="0"
                    step={type === 'number' ? '.01' : undefined}
                  />
                )}
                {kind === 'collateral' && name === 'kind' && (
                  <datalist id="collateral-kind-options">
                    <option value="המחאת זכות" />
                  </datalist>
                )}
              </Field>
            ))}
            <Field label="קישור או נתיב רשת למסמך">
              <input name="url" type="text" dir="ltr" />
            </Field>
            <Field label="נימוק / אסמכתה">
              <input name="reason" minLength={3} required />
            </Field>
          </div>
          <ErrorBox message={error} />
          <button className="button primary" disabled={busy}>
            שמירה
          </button>
        </form>
      )}
    </>
  );
}
