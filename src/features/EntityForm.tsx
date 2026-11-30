import { NumberInput } from '../components/NumberInput';
import { useState, type FormEvent } from 'react';
import type { Bootstrap, Company } from '../../shared/domain';
import { companySchema, guaranteeTypes, today } from '../../shared/domain';
import { MoneyInput } from '../components/MoneyInput';
import { CompanySelection } from '../components/CompanySelection';
import { api, useApi } from '../lib/api';
import { SearchableSelect } from '../components/SearchableSelect';
import { CompanyRegistrationField } from '../components/CompanyRegistrationField';
import { Modal, Field, ErrorBox } from '../components/ui';
import { initialVatBps, vatStatusText } from '../../shared/vat';
export type EntityKind = 'companies' | 'beneficiaries' | 'facilities';
export function EntityForm({
  kind,
  bootstrap,
  onClose,
  onSaved,
  onDirectoryChanged,
}: {
  kind: EntityKind;
  bootstrap: Bootstrap;
  onClose: () => void;
  onSaved: (id?: string, company?: Company) => void | Promise<void>;
  onDirectoryChanged?: () => void;
}) {
  const [companies, setCompanies] = useState(bootstrap.companies);
  const [addingCompany, setAddingCompany] = useState(false);
  const [primaryId, setPrimaryId] = useState('');
  const [agentId, setAgentId] = useState('');
  const agentOptions = useApi<{ id: string; name: string }[]>(
    kind === 'facilities' ? '/agents/options?active=true' : null,
  );
  const [startsOn, setStartsOn] = useState(today());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const labels = { companies: 'הקמת חברה', beneficiaries: 'הקמת מוטב', facilities: 'הקמת מסגרת' };
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    setBusy(true);
    const f = new FormData(e.currentTarget);
    const val = (k: string) => String(f.get(k) ?? '');
    const num = (k: string) => Number(String(f.get(k) ?? '').replaceAll(',', ''));
    let data: unknown;
    if (kind === 'companies')
      data = {
        name: val('name'),
        registration: val('registration'),
        groupName: val('groupName'),
        parentId: val('parentId') || null,
        industry: val('industry'),
      };
    else if (kind === 'beneficiaries')
      data = {
        name: val('name'),
        kind: val('kind'),
        registration: val('registration'),
        address: val('address'),
      };
    else
      data = {
        name: val('name'),
        companyId: val('companyId'),
        companyIds: f.getAll('companyIds'),
        limitMinor: Math.round(num('limit') * 100),
        expiresOn: val('expiresOn'),
        startsOn,
        startApprovalReason: val('startApprovalReason'),
        minMinor: Math.round(num('min') * 100),
        maxMinor: Math.round(num('max') * 100),
        maxDays: num('maxDays'),
        annualRateBps: Math.round(num('rate') * 100),
        minFeeMinor: Math.round(num('minFee') * 100),
        documentFeeMinor: Math.round(num('docFee') * 100),
        minDocumentFeeMinor: Math.round(num('minDocFee') * 100),
        allowedTypes: f.getAll('types'),
        committeeRequired: f.has('committeeRequired') ? 1 : 0,
        ...(agentId
          ? {
              agentEligibility: {
                agentId,
                startsOn: val('agentStartsOn'),
                endsOn: val('agentEndsOn'),
              },
            }
          : {}),
      };
    try {
      const result = await api<{ id: string }>(`/${kind}`, data);
      await onSaved(
        result.id,
        kind === 'companies'
          ? { id: result.id, ...companySchema.parse(data), active: 1, version: 1 }
          : undefined,
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Modal title={labels[kind]} onClose={onClose} wide={kind === 'facilities'}>
        <form onSubmit={submit}>
          <div className="modal-body">
            <ErrorBox message={error} />
            <div className="form-grid">
              <Field label={kind === 'companies' ? 'שם משפטי *' : 'שם *'}>
                <input name="name" required maxLength={200} />
              </Field>
              {kind === 'companies' && (
                <>
                  <CompanyRegistrationField />
                  <Field label="קבוצה *">
                    <input name="groupName" required />
                  </Field>
                  <Field label="ענף *">
                    <input name="industry" required />
                  </Field>
                  <Field label="חברת אם">
                    <SearchableSelect label="חברת אם" name="parentId">
                      <option value="">ללא</option>
                      {companies.map((c) => (
                        <option key={c.id} value={c.id} data-search={c.registration}>
                          {c.name}
                        </option>
                      ))}
                    </SearchableSelect>
                  </Field>
                </>
              )}
              {kind === 'beneficiaries' && (
                <>
                  <Field label="סוג מוטב">
                    <SearchableSelect label="סוג מוטב" name="kind">
                      <option value="government">ממשלתי</option>
                      <option value="private">פרטי</option>
                      <option value="other">אחר</option>
                    </SearchableSelect>
                  </Field>
                  <Field label="מספר מזהה">
                    <input name="registration" />
                  </Field>
                  <Field label="כתובת">
                    <input name="address" />
                  </Field>
                </>
              )}
              {kind === 'facilities' && (
                <>
                  <div className="full-width">
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => setAddingCompany(true)}
                    >
                      הקמת חברה נוספת
                    </button>
                  </div>
                  <Field label="חברה ראשית *">
                    <SearchableSelect
                      label="חברה ראשית *"
                      name="companyId"
                      value={primaryId}
                      onValueChange={(nextValue) => setPrimaryId(nextValue)}
                      required
                    >
                      <option value="">בחירה</option>
                      {companies.map((c) => (
                        <option key={c.id} value={c.id} data-search={c.registration}>
                          {c.name}
                        </option>
                      ))}
                    </SearchableSelect>
                  </Field>
                  <Field label="סכום מסגרת בש״ח *">
                    <MoneyInput name="limit" required min="1" />
                  </Field>
                  <Field label="תחילת המסגרת *">
                    <input
                      type="date"
                      value={startsOn}
                      onChange={(e) => setStartsOn(e.target.value)}
                      required
                    />
                  </Field>
                  {startsOn < today() && (
                    <Field
                      label="נימוק לתחילת מסגרת בדיעבד *"
                      hint="למפעיל ולמאשר המסגרת תישמר כטיוטה עד אישור מנהל עסקי או מנהל מערכת."
                    >
                      <input name="startApprovalReason" minLength={3} required />
                    </Field>
                  )}
                  <Field label="תוקף המסגרת *">
                    <input name="expiresOn" required type="date" min={today()} />
                  </Field>
                  <Field label="סוכן משויך (רשות)">
                    <SearchableSelect
                      label="סוכן משויך"
                      value={agentId}
                      onValueChange={(nextValue) => setAgentId(nextValue)}
                    >
                      <option value="">ללא סוכן</option>
                      {agentOptions.data?.map((agent) => (
                        <option key={agent.id} value={agent.id}>
                          {agent.name}
                        </option>
                      ))}
                    </SearchableSelect>
                    <ErrorBox message={agentOptions.error} />
                  </Field>
                  {agentId && (
                    <>
                      <Field label="תחילת זכאות לעמלה">
                        <input name="agentStartsOn" type="date" defaultValue={startsOn} required />
                      </Field>
                      <Field label="סיום זכאות לעמלה">
                        <input name="agentEndsOn" type="date" required />
                      </Field>
                    </>
                  )}
                  <label className="check-option">
                    <input name="committeeRequired" type="checkbox" />
                    נדרש אישור ועדה לפני שריון והנפקה
                  </label>
                  <Field label="סכום מינימלי לערבות בש״ח">
                    <MoneyInput name="min" required min="1" defaultValue={10000} />
                  </Field>
                  <Field label="סכום מקסימלי לערבות בש״ח">
                    <MoneyInput name="max" required min="1" />
                  </Field>
                  <Field label="תקופה מקסימלית בימים">
                    <NumberInput
                      name="maxDays"
                      required

                      min="1"
                      max="3650"
                      defaultValue={1095}
                    />
                  </Field>
                  <Field label="שיעור עמלה שנתי (%)">
                    <NumberInput
                      name="rate"
                      required

                      min="0"
                      max="100"
                      step="0.01"
                      defaultValue={1.5}
                    />
                  </Field>
                  <Field label="עמלת מינימום לערבות בש״ח">
                    <MoneyInput name="minFee" required min="0" defaultValue={500} />
                  </Field>
                  <Field label="עמלת מינימום לעריכת מסמכים בש״ח">
                    <MoneyInput name="minDocFee" required min="0" defaultValue={0} />
                  </Field>
                  <Field label="עמלת מסמכים בש״ח">
                    <MoneyInput name="docFee" required min="0" defaultValue={150} />
                  </Field>
                  <Field label="מע״מ (%)" hint={vatStatusText(bootstrap.vatSync)}>
                    <input readOnly value={(bootstrap.vatBps ?? initialVatBps) / 100} />
                  </Field>
                  <div className="full-width">
                    <Field label="חברות מורשות *">
                      <CompanySelection companies={companies} primaryId={primaryId} />
                    </Field>
                  </div>
                  <div className="full-width">
                    <Field label="סוגי ערבויות מותרים *">
                      <div className="checkbox-grid">
                        {Object.entries(guaranteeTypes).map(([k, v]) => (
                          <label key={k}>
                            <input name="types" type="checkbox" value={k} defaultChecked />
                            {v}
                          </label>
                        ))}
                      </div>
                    </Field>
                  </div>
                </>
              )}
            </div>
          </div>
          <footer className="modal-footer">
            <button type="button" className="button secondary" onClick={onClose}>
              ביטול
            </button>
            <button className="button primary" disabled={busy}>
              {busy ? 'שומר…' : 'שמירה'}
            </button>
          </footer>
        </form>
      </Modal>
      {addingCompany && (
        <EntityForm
          kind="companies"
          bootstrap={{ ...bootstrap, companies }}
          onClose={() => setAddingCompany(false)}
          onSaved={(id, company) => {
            if (company) setCompanies((previous) => [...previous, company]);
            if (!primaryId && id) setPrimaryId(id);
            setAddingCompany(false);
            onDirectoryChanged?.();
          }}
        />
      )}
    </>
  );
}
