import type { Database } from './runtime-env';
import { Buffer } from 'node:buffer';
import { MAX_DOCUMENT_BYTES } from '../shared/document-workflow';
import { validateDocument } from './document-templates';
import { deny } from './http';

/** Validates bytes once and returns a statement for the caller's transaction. */
export async function prepareDocumentFile(
  db: Database,
  documentId: string,
  file: { base64: string; mime: string },
) {
  let bytes: Buffer;
  try {
    bytes = await validateDocument(file.base64, file.mime);
  } catch {
    deny('קובץ לא תקין; ניתן להעלות PDF או DOCX ללא מאקרו', 422);
  }
  if (!bytes.length || bytes.length > MAX_DOCUMENT_BYTES)
    deny('גודל קובץ מרבי הוא 1MB; לקובץ גדול יותר ניתן להזין קישור או נתיב רשת', 422);
  const sha256 = Buffer.from(
    await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes)),
  ).toString('hex');
  return {
    size: bytes.length,
    sha256,
    statement: db
      .prepare(
        'INSERT INTO document_files(documentId,contentBase64,mime,size,sha256) VALUES(?,?,?,?,?)',
      )
      .bind(documentId, bytes.toString('base64'), file.mime, bytes.length, sha256),
  };
}
