import { useState } from 'react';
import type { ReceiptDraft } from '../../shared/received-document';
import { today } from '../../shared/domain';
import { readDocumentFile } from '../lib/document-upload';
import { Field, ErrorBox } from './ui';
export function ReceivedDocumentInput({
  value,
  onChange,
  title,
}: {
  value: ReceiptDraft;
  onChange: (value: ReceiptDraft) => void;
  title: string;
}) {
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  return (
    <fieldset disabled={loading} className="received-document">
      <legend>{title}</legend>
      <div className="form-grid">
        <Field
          label="קישור או נתיב למסמך החתום"
          hint="אפשר להזין תיקיית רשת או להעלות קובץ PDF / Word עד 1MB."
        >
          <input
            dir="ltr"
            value={value.reference}
            required={!value.file}
            disabled={!!value.file}
            onChange={(e) => onChange({ ...value, reference: e.target.value })}
          />
        </Field>
        <Field label="או העלאת המסמך החתום">
          <input
            type="file"
            accept=".pdf,.docx"
            disabled={!!value.reference}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setError('');
              setLoading(true);
              try {
                onChange({ ...value, file: await readDocumentFile(file), reference: '' });
              } catch (err) {
                setError((err as Error).message);
              } finally {
                setLoading(false);
              }
            }}
          />
          {value.file && (
            <>
              <small>נבחר: {value.file.name}</small>
              <button
                type="button"
                className="text-button"
                onClick={() => onChange({ ...value, file: undefined })}
              >
                הסרת הקובץ
              </button>
            </>
          )}
        </Field>
        <Field label="שם החותם מטעם הלקוח *">
          <input
            required
            maxLength={200}
            value={value.signerName}
            onChange={(e) => onChange({ ...value, signerName: e.target.value })}
          />
        </Field>
        <Field label="תאריך חתימת הלקוח *">
          <input
            required
            type="date"
            max={today()}
            value={value.signedOn}
            onChange={(e) => onChange({ ...value, signedOn: e.target.value })}
          />
        </Field>
      </div>
      <label className="check-option">
        <input
          type="checkbox"
          required
          checked={value.verified}
          onChange={(e) => onChange({ ...value, verified: e.target.checked })}
        />
        בדקתי שהעותק נחתם בידי הלקוח ושהוא תואם לפרטי הבקשה
      </label>
      <ErrorBox message={error} />
      {loading && <p role="status">קורא את הקובץ…</p>}
    </fieldset>
  );
}
