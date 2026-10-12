import { useState, type FormEvent } from 'react';
import { ExternalLink, FileText, Plus } from 'lucide-react';
import type { DocumentLink } from '../../shared/domain';
import { api } from '../lib/api';
import { datetime } from '../lib/format';
import { Empty, ErrorBox, Field } from '../components/ui';
import { DOCX_MIME, MAX_DOCUMENT_BYTES } from '../../shared/document-workflow';
import { amendmentDocumentKinds } from '../../shared/amendments';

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

export function DocumentsPanel({
  entityId,
  entityType,
  documents,
  editable,
  onSaved,
}: {
  entityId: string;
  entityType: 'facility' | 'guarantee' | 'amendment';
  documents: DocumentLink[];
  editable: boolean;
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false),
    [mode, setMode] = useState<'link' | 'file'>('link'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const file = form.get('file');
      let upload: { base64: string; mime: string } | undefined;
      if (mode === 'file') {
        if (!(file instanceof File) || !file.size) throw new Error('יש לבחור קובץ');
        if (file.size > MAX_DOCUMENT_BYTES)
          throw new Error('קובץ עד 1MB; לקובץ גדול יותר יש להשתמש בקישור HTTPS');
        const mime = file.name.toLowerCase().endsWith('.docx')
          ? DOCX_MIME
          : file.name.toLowerCase().endsWith('.pdf')
            ? 'application/pdf'
            : '';
        if (!mime) throw new Error('ניתן להעלות PDF או DOCX בלבד');
        const bytes = new Uint8Array(await file.arrayBuffer());
        let raw = '';
        for (let offset = 0; offset < bytes.length; offset += 8192)
          raw += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
        upload = { base64: btoa(raw), mime };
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
            <Field label="שמירת המסמך">
              <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
                <option value="link">קישור HTTPS</option>
                <option value="file">העלאת קובץ PDF או Word עד 1MB</option>
              </select>
            </Field>
            <Field label="שם המסמך">
              <input name="name" required maxLength={200} />
            </Field>
            <Field label="סוג מסמך">
              <select name="kind">
                {(entityType === 'amendment' ? amendmentDocumentKinds : kinds).map((kind) => (
                  <option key={kind}>{kind}</option>
                ))}
              </select>
            </Field>
            {mode === 'link' ? (
              <Field label="קישור HTTPS למסמך">
                <input
                  name="url"
                  type="url"
                  dir="ltr"
                  placeholder="https://"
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
              <input name="version" type="number" min={1} step={1} defaultValue={1} required />
            </Field>
            <Field label="הערה">
              <textarea name="notes" maxLength={2000} rows={2} />
            </Field>
          </div>
          <button className="button primary" disabled={busy}>
            {busy ? 'שומר…' : 'שמירת מסמך'}
          </button>
        </form>
      )}
      <div className="document-list">
        {documents.map((document) => (
          <a key={document.id} href={document.url} target="_blank" rel="noopener noreferrer">
            <FileText size={24} />
            <div>
              <strong>{document.name}</strong>
              <small>
                {document.kind} · גרסה {document.version} · {document.actor} ·{' '}
                {datetime(document.createdAt)}
              </small>
              {document.notes && <p>{document.notes}</p>}
            </div>
            <ExternalLink size={16} />
          </a>
        ))}
      </div>
      {!documents.length && !open && <Empty text="עדיין אין מסמכים מקושרים" />}
    </>
  );
}
