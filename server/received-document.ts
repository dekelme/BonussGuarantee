import type { Database, DatabaseStatement } from './runtime-env';
import { prepareDocumentFile } from './document-files';
import { type ReceivedDocument } from '../shared/received-document';
import { templateKinds, type TemplateKind } from '../shared/document-workflow';
import { today } from '../shared/domain';
import { eventStatement } from './db';
import { deny } from './http';

/** Caller includes these in the same guarded transaction as the request/terms update. */
export async function receivedDocumentStatements(
  db: Database,
  requestId: string,
  actor: string,
  kind: TemplateKind,
  receipt: ReceivedDocument,
) {
  if (receipt.signedOn > today()) deny('תאריך חתימה אינו יכול להיות בעתיד', 422);
  const existingWording =
    kind === 'draft'
      ? await db
          .prepare(
            "SELECT sourceId FROM customer_document_sources WHERE requestId=? AND kind='draft'",
          )
          .bind(requestId)
          .first<{ sourceId: string }>()
      : null;
  const sourceId = existingWording?.sourceId ?? crypto.randomUUID(),
    documentId = crypto.randomUUID(),
    signatureId = crypto.randomUUID();
  const statements: DatabaseStatement[] = [];
  const url = receipt.file ? `/api/documents/${documentId}/file` : receipt.reference;
  const signedKind =
    kind === 'draft'
      ? 'אישור נוסח חתום'
      : kind === 'assignment'
        ? 'המחאת זכות חתומה'
        : `${templateKinds[kind]} חתום`;
  const records = [[documentId, signedKind]];
  if (!existingWording) records.push([sourceId, templateKinds[kind]]);
  for (const [id, docKind] of records) {
    statements.push(
      db
        .prepare(
          `INSERT INTO documents(id,entityType,entityId,name,kind,url,version,actor,notes)
      SELECT ?,'guarantee',?,?,?,?,COALESCE(MAX(version),0)+1,?,'התקבל מהלקוח ונבדק מול פרטי הבקשה'
      FROM documents WHERE entityType='guarantee' AND entityId=? AND kind=?`,
        )
        .bind(
          id,
          requestId,
          id === sourceId
            ? `${templateKinds[kind]} — אסמכתת מקור`
            : (receipt.file?.name ?? docKind),
          docKind,
          url,
          actor,
          requestId,
          docKind,
        ),
    );
  }
  if (receipt.file)
    statements.push((await prepareDocumentFile(db, documentId, receipt.file)).statement);
  statements.push(
    db
      .prepare(
        `INSERT INTO customer_signatures(id,requestId,kind,sourceId,documentId,signerName,signedOn,termsJson,actor,reason)
    SELECT ?,requestId,?,?,?,?,?,termsJson,?,'בדיקת עותק חתום שהתקבל מהלקוח' FROM customer_document_terms WHERE requestId=?`,
      )
      .bind(
        signatureId,
        kind,
        sourceId,
        documentId,
        receipt.signerName,
        receipt.signedOn,
        actor,
        requestId,
      ),
  );
  statements.push(
    eventStatement(db, {
      entityType: 'guarantee',
      entityId: requestId,
      actor,
      action: `קליטת ${signedKind}`,
      after: {
        sourceId,
        documentId,
        signatureId,
        signerName: receipt.signerName,
        signedOn: receipt.signedOn,
      },
      reason: 'קבלת מסמך חתום ואימות התאמה לפרטי הבקשה',
    }),
  );
  return statements;
}
