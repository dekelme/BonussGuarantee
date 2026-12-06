import { canReviewRecord, type User } from './domain';

export const reviewScopes = { underwriting: 'אישור חיתומי', legal: 'אישור משפטי' } as const;
export type ReviewScope = keyof typeof reviewScopes;
export function canReviewScope(user: User, scope: ReviewScope) {
  return (
    ['admin', 'manager'].includes(user.role) ||
    (user.role === 'approver' && !!(scope === 'legal' ? user.canReviewLegal : user.canUnderwrite))
  );
}
export function canDecideReview(
  user: User,
  task: Pick<ReviewTask, 'scope' | 'assigneeId'>,
  authorId: string | undefined,
) {
  return (
    canReviewScope(user, task.scope) &&
    canReviewRecord(user, authorId) &&
    (task.assigneeId === user.id || ['manager', 'admin'].includes(user.role))
  );
}
export interface ReviewTask {
  id: string;
  roundId: string;
  requestId: string;
  scope: ReviewScope;
  assigneeId: string;
  assigneeName: string;
  decision: 'approved' | 'returned' | null;
  actorName: string | null;
  reason: string | null;
  decidedAt: string | null;
  createdAt: string;
  instructions: string;
  current?: number;
}
export interface ReviewState {
  ready: number;
  roundId: string | null;
  current: number;
  returned: number;
  tasks: ReviewTask[];
  history: ReviewTask[];
}
