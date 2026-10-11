import { z } from 'zod';

export const templateKinds = {
  request: 'טופס בקשה',
  draft: 'טיוטת ערבות',
  fees: 'נספח עמלות',
  assignment: 'המחאת זכות',
} as const;
export type TemplateKind = keyof typeof templateKinds;
const text = z.string().trim().max(300);
const money = z.number().int().min(0).max(1_000_000_000_000).nullable();
export const documentDataSchema = z.object({
  agreementReference: text.default(''),
  legacyMinimumFeeMinor: money.default(null),
  purpose: z.string().trim().max(3000).default(''),
  contractAmountMinor: money.default(null),
  contractCurrency: z.enum(['ILS', 'USD', 'EUR']).default('ILS'),
  contractEndsOn: z.iso.date().nullable().default(null),
  wordingSource: z.enum(['attached', 'existing']).default('attached'),
  wording: z.string().trim().max(24000).default(''),
  wordingReference: text.default(''),
  assignmentRequired: z.boolean().default(false),
  assignmentReason: z.string().trim().max(2000).default(''),
  debtorName: text.default(''),
  debtorAlias: text.default(''),
  contractAmountWords: text.default(''),
  legacyNumber: text.default(''),
  extensionDeadline: z.iso.date().nullable().default(null),
  underwriterName: text.default(''),
  collateralAddress: text.default(''),
  collateralValueMinor: money.default(null),
  realizationBps: z.number().int().min(0).max(10000).nullable().default(null),
  insuranceFlag: z.union([z.literal(0), z.literal(1), z.null()]).default(null),
  fronterCostBps: z.number().int().min(0).max(10000).nullable().default(null),
});
export type DocumentData = z.infer<typeof documentDataSchema>;
export interface DocumentWorkflow {
  required: boolean;
  data: DocumentData;
  version: number;
  sourceIds: Partial<Record<TemplateKind, string>>;
  signed: {
    kind: TemplateKind;
    sourceId: string;
    documentId: string;
    signedOn: string;
    signerName: string;
    createdAt: string;
  }[];
}
export const emptyDocumentData = () => documentDataSchema.parse({});
export const legalDocumentKeys = [
  'agreementReference',
  'legacyMinimumFeeMinor',
  'purpose',
  'contractAmountMinor',
  'contractCurrency',
  'contractEndsOn',
  'wordingSource',
  'wording',
  'wordingReference',
  'assignmentRequired',
  'debtorName',
  'debtorAlias',
  'contractAmountWords',
] as const;
export function legalDocumentData(data: DocumentData) {
  return Object.fromEntries(legalDocumentKeys.map((key) => [key, data[key]]));
}
export const MAX_DOCUMENT_BYTES = 1024 * 1024;
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
