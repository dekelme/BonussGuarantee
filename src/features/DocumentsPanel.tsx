import { readDocumentFile } from '../lib/document-upload';
import { NumberInput } from '../components/NumberInput';
import { useState, type FormEvent } from 'react';
import { ExternalLink, FileText, Plus } from 'lucide-react';
import type { DocumentLink } from '../../shared/domain';
import { api } from '../lib/api';
import { datetime } from '../lib/format';
import { Empty, ErrorBox, Field } from '../components/ui';
import { amendmentDocumentKinds } from '../../shared/amendments';
import { ResourceReference } from '../components/ResourceReference';
import { ReceivedDocumentInput } from '../components/ReceivedDocumentInput';
import { emptyReceipt } from '../../shared/received-document';
import { SearchableSelect } from '../components/SearchableSelect';

const kinds = [
  'טופס בקשה',
  'אישור ועדה',
  'בטוחה',
  'טיוטת ערבות',
  'נוסח ערבות',
  'אישור נוסח',
  'נוסח לקוח',
  'טופס בקשה חתום',
  'אישור נוסח חתום',
  'נספח עמלות חתום',
  'המחאת זכות',
  'המחאת זכות חתומה',
  'נספח עמלות',
  'אסמכתת תשלום',
  'ערבות סופית',
  'הארכה',
  'שינוי',
  'החזרה',
  'אחר',
];
const guaranteeDocumentLabels: Record<string, string> = {
  'טיוטת ערבות': 'טיוטת ערבות חדשה לבדיקה',
  'נוסח ערבות': 'נוסח ערבות חדש לבדיקה',
  'אישור נוסח': 'עותק של נוסח שכבר אושר',
  'אישור נוסח חתום': 'נוסח מאושר וחתום מהלקוח',
};

export function DocumentsPanel({
  entityId,
  entityType,
  documents,
  editable,
  onSaved,
  requestVersion,
}: {
  entityId: string;
  entityType: 'facility' | 'guarantee' | 'amendment';
  documents: DocumentLink[];
  editable: boolean;
  onSaved: () => void;
  requestVersion?: number;
}) {
  const [open, setOpen] = useState(false),
    [mode, setMode] = useState<'link' | 'file'>('link'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [selection, setSelection] = useState('');
  const [receipt, setReceipt] = useState(emptyReceipt);
  const signedFlow: Record<string, string> = {
    'טופס בקשה חתום': 'received-application',
    'אישור נוסח חתום': 'received-wording',
    'נספח עמלות חתום': 'received-signed-document',
    'המחאת זכות חתומה': 'received-signed-document',
  };
  const signedEndpoint = requestVersion ? signedFlow[selection] : undefined;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      if (signedEndpoint) {
        await api(`/guarantees/${encodeURIComponent(entityId)}/${signedEndpoint}`, {
          version: requestVersion,
          receipt,
          kind: selection === 'נספח עמלות חתום' ? 'fees' : 'assignment',
        });
        setReceipt(emptyReceipt());
      } else {
        const file = form.get('file');
        let upload: { base64: string; mime: string } | undefined;
        if (mode === 'file') {
          if (!(file instanceof File) || !file.size) throw new Error('יש לבחור קובץ');
          const { base64, mime } = await readDocumentFile(file);
          upload = { base64, mime };
        }
        await api(mode === 'file' ? '/documents/upload' : '/documents', {
          entityId,
          entityType,
          name: form.get('name'),
          kind: form.get('kind'),
          url: form.get('url'),
          version: Number(form.get('version')),
          notes: form.get('notes'),
          ...upload,
        });
      }
      setOpen(false);
      onSaved();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {editable && (
        <button
          className="button secondary"
          onClick={() => {
            setOpen(!open);
            setError('');
          }}
        >
          <Plus size={16} />
          {open ? 'סגירת הטופס' : 'הוספת מסמך / עותק חתום'}
        </button>
      )}
      <ErrorBox message={error} />
      {open && (
        <form onSubmit={save} className="record-form">
          <div className="form-grid">
            <Field label="סוג מסמך">
              <SearchableSelect
                label="סוג מסמך"
                name="kind"
                value={selection}
                required
                onValueChange={(nextValue) => {
                  if (nextValue === selection) return;
                  setSelection(nextValue);
                  setReceipt(emptyReceipt());
                }}
              >
                <option value="">בחירת סוג מסמך</option>
                {(entityType === 'amendment' ? amendmentDocumentKinds : kinds).map((kind) => (
                  <option value={kind} key={kind}>
                    {entityType === 'guarantee' ? (guaranteeDocumentLabels[kind] ?? kind) : kind}
                  </option>
                ))}
              </SearchableSelect>
            </Field>
            {signedEndpoint ? (
              <div className="full-width">
                <ReceivedDocumentInput title={selection} value={receipt} onChange={setReceipt} />
              </div>
            ) : (
              <>
                <Field label="שמירת המסמך">
                  <SearchableSelect
                    label="שמירת המסמך"
                    value={mode}
                    onValueChange={(selection) => setMode(selection as typeof mode)}
                  >
                    <option value="link">קישור או נתיב רשת</option>
                    <option value="file">העלאת קובץ PDF או Word עד 1MB</option>
                  </SearchableSelect>
                </Field>
                <Field label="שם המסמך">
                  <input name="name" required maxLength={200} />
                </Field>
                {mode === 'link' ? (
                  <Field label="קישור או נתיב רשת למסמך">
                    <input
                      name="url"
                      type="text"
                      dir="ltr"
                      placeholder="https:// או נתיב רשת מלא"
                      required
                      maxLength={2000}
                    />
                  </Field>
                ) : (
                  <Field label="קובץ מסמך">
                    <input name="file" type="file" accept=".pdf,.docx" required />
                  </Field>
                )}
                <Field label="גרסה">
                  <NumberInput name="version" min={1} step={1} defaultValue={1} required />
                </Field>
                <Field label="הערה">
                  <textarea name="notes" maxLength={2000} rows={2} />
                </Field>
              </>
            )}
          </div>
          <button className="button primary" disabled={busy}>
            {busy ? 'שומר…' : 'שמירת מסמך'}
          </button>
        </form>
      )}
      <div className="document-list">
        {documents.map((document) => (
          <ResourceReference
            key={document.id}
            reference={document.url}
            record={{ kind: 'document', id: document.id }}
            className="document-entry"
          >
            <FileText size={24} />
            <span>
              <strong>{document.name}</strong>
              <small>
                {document.kind} · גרסה {document.version} · {document.actor} ·{' '}
                {datetime(document.createdAt)}
              </small>
              {document.notes && <small>{document.notes}</small>}
            </span>
            <ExternalLink size={16} />
          </ResourceReference>
        ))}
      </div>
      {!documents.length && !open && <Empty text="עדיין אין מסמכים מקושרים" />}
    </>
  );
}
