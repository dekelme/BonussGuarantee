export function canRecordIssuanceEvidence(status: string) {
  return status === 'payment' || status === 'ready';
}

export interface IssuanceReadiness {
  requestId: string;
  draftId: string | null;
  reviewId: string | null;
  decision: 'approved' | 'rejected' | null;
  wordingApproved: number;
  evidenceId: string | null;
  signedDocumentId: string | null;
}
export interface WordingReview {
  id: string;
  documentId: string;
  decision: 'approved' | 'rejected';
  actor: string;
  reference: string;
  reason: string;
  createdAt: string;
  documentName: string;
  documentVersion: number;
}
