import { HTTPException } from 'hono/http-exception';
import { isPreviewRole } from '../shared/role-preview';
import type { User } from '../shared/domain';

/** Temporary, admin-only read-only role simulation. Never changes the real account. */
export function applyRolePreview(
  user: User,
  requested: string | undefined,
  method: string,
  path: string,
): User {
  if (requested === undefined) return user;
  if (user.role !== 'admin')
    throw new HTTPException(403, { message: 'תצוגת תפקידים זמינה למנהל מערכת בלבד' });
  if (!isPreviewRole(requested))
    throw new HTTPException(400, { message: 'סוג המשתמש לתצוגה אינו תקין' });
  if (!['GET', 'HEAD'].includes(method) && path !== '/api/auth/logout')
    throw new HTTPException(403, {
      message: 'מצב תצוגה בלבד: יש לחזור למנהל מערכת כדי לשמור שינויים',
    });
  // Authentication always reports the real identity, so returning cannot strand the admin.
  if (path.startsWith('/api/auth/')) return user;
  return { ...user, role: requested, canUnderwrite: 0, canReviewLegal: 0 };
}
