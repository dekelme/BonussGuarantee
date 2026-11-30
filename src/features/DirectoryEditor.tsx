import { SearchableSelect } from '../components/SearchableSelect';
import { CompanyRegistrationField } from '../components/CompanyRegistrationField';
import { useState, type FormEvent } from 'react';
import type { Bootstrap, Company, Beneficiary } from '../../shared/domain';
import { api } from '../lib/api';
import { Modal, ErrorBox, Field } from '../components/ui';
export function DirectoryEditor({
  record,
  bootstrap,
  onClose,
  onSaved,
}: {
  record: Company | Beneficiary;
  bootstrap: Bootstrap;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    company = 'groupName' in record;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      v = (key: string) => String(f.get(key) ?? '');
    setBusy(true);
    try {
      await api(`/${company ? 'companies' : 'beneficiaries'}/${record.id}`, {
        name: v('name'),
        registration: v('registration'),
        active: f.has('active'),
        version: record.version ?? 1,
        reason: v('reason'),
        ...(company
          ? { parentId: v('parentId') || null, groupName: v('groupName'), industry: v('industry') }
          : { kind: v('kind'), address: v('address') }),
      });
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={company ? 'עריכת חברה' : 'עריכת מוטב'} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="modal-body">
          <ErrorBox message={error} />
          <div className="form-grid">
            <Field label="שם">
              <input name="name" defaultValue={record.name} required />
            </Field>
            {company ? (
              <CompanyRegistrationField initial={record.registration} />
            ) : (
              <Field label="מזהה">
                <input name="registration" defaultValue={record.registration} />
              </Field>
            )}
            {company ? (
              <>
                <Field label="קבוצה">
                  <input name="groupName" defaultValue={record.groupName} required />
                </Field>
                <Field label="ענף">
                  <input name="industry" defaultValue={record.industry} required />
                </Field>
                <Field label="חברת אם">
                  <SearchableSelect
                    label="חברת אם"
                    name="parentId"
                    defaultValue={record.parentId ?? ''}
                  >
                    <option value="">ללא</option>
                    {bootstrap.companies
                      .filter((c) => c.id !== record.id)
                      .map((c) => (
                        <option key={c.id} value={c.id} data-search={c.registration}>
                          {c.name}
                        </option>
                      ))}
                  </SearchableSelect>
                </Field>
              </>
            ) : (
              <>
                <Field label="סוג מוטב">
                  <SearchableSelect label="סוג מוטב" name="kind" defaultValue={record.kind}>
                    <option value="private">פרטי</option>
                    <option value="government">ממשלתי</option>
                    <option value="other">אחר</option>
                  </SearchableSelect>
                </Field>
                <Field label="כתובת">
                  <input name="address" defaultValue={record.address} />
                </Field>
              </>
            )}
            <label className="check-option">
              <input type="checkbox" name="active" defaultChecked={record.active !== 0} />
              רשומה פעילה
            </label>
            <Field label="נימוק לשינוי">
              <textarea name="reason" minLength={3} required />
            </Field>
          </div>
        </div>
        <div className="modal-footer">
          <button type="button" className="button secondary" onClick={onClose}>
            ביטול
          </button>
          <button className="button primary" disabled={busy}>
            שמירת השינוי
          </button>
        </div>
      </form>
    </Modal>
  );
}
