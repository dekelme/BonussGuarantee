import { DOCX_MIME, MAX_DOCUMENT_BYTES } from '../../shared/document-workflow';
export async function readDocumentFile(file: File) {
  if (!file.size || file.size > MAX_DOCUMENT_BYTES)
    throw new Error('קובץ עד 1MB; לקובץ גדול יותר ניתן להזין קישור או נתיב רשת');
  const mime = file.name.toLowerCase().endsWith('.docx')
    ? DOCX_MIME
    : file.name.toLowerCase().endsWith('.pdf')
      ? ('application/pdf' as const)
      : null;
  if (!mime) throw new Error('ניתן להעלות PDF או DOCX בלבד');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let raw = '';
  for (let offset = 0; offset < bytes.length; offset += 8192)
    raw += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return { name: file.name, base64: btoa(raw), mime } as const;
}
