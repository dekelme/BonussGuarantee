export interface WorkflowCheck {
  id: string;
  label: string;
  done: boolean;
  optional?: boolean;
  owner: string;
  detail: string;
  target: 'documents' | 'reviews' | 'issuance' | 'facility' | 'action' | 'details';
}
export interface WorkflowChecklist {
  items: WorkflowCheck[];
  readyForNumber: boolean;
  readyToIssue: boolean;
}
