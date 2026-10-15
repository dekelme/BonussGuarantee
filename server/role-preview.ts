import { HTTPException } from 'hono/http-exception';
import { canPreviewRoles, isPreviewRole } from '../shared/role-preview';
import type { User } from '../shared/domain';

/** Temporary, manager/admin read-only role simulation. Never changes the real account. */
export function applyRolePreview(
  user: User,
  requested: string | undefined,
  method: string,
  path: string,
): User {
  if (requested === undefined) return user;
  if (!canPreviewRoles(user.role))
    throw new HTTPException(403, { message: 'תצוגת תפקידים זמינה למנהל ולמנהל מערכת בלבד' });
  if (!isPreviewRole(requested))
    throw new HTTPException(400, { message: 'סוג המשתמש לתצוגה אינו תקין' });
  if (!['GET', 'HEAD'].includes(method) && path !== '/api/auth/logout')
    throw new HTTPException(403, {
      message: 'מצב תצוגה בלבד: יש לחזור לחשבון שלך כדי לשמור שינויים',
    });
  // Authentication always reports the real identity, preserving return to the original role.
  if (path.startsWith('/api/auth/')) return user;
  return { ...user, role: requested, canUnderwrite: 0, canReviewLegal: 0 };
}
