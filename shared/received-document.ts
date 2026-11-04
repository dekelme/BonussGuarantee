import { z } from 'zod';
import { DOCX_MIME, MAX_DOCUMENT_BYTES } from './document-workflow';
import { safeUrl } from './domain';

export const receivedDocumentSchema = z
  .object({
    reference: safeUrl.default(''),
    file: z
      .object({
        name: z.string().min(1).max(200),
        mime: z.enum(['application/pdf', DOCX_MIME]),
        base64: z
          .string()
          .max(Math.ceil(MAX_DOCUMENT_BYTES / 3) * 4)
          .regex(/^[A-Za-z0-9+/]+={0,2}$/),
      })
      .optional(),
    signerName: z.string().trim().min(1).max(200),
    signedOn: z.iso.date(),
    verified: z.literal(true),
  })
  .refine(
    (x) => Boolean(x.file) !== Boolean(x.reference),
    'יש לבחור קובץ או להזין קישור/נתיב אחד למסמך החתום',
  );
export type ReceivedDocument = z.infer<typeof receivedDocumentSchema>;
export type ReceiptDraft = Omit<ReceivedDocument, 'verified'> & { verified: boolean };
export const emptyReceipt = (): ReceiptDraft => ({
  reference: '',
  signerName: '',
  signedOn: '',
  verified: false,
});
