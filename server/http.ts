import { HTTPException } from 'hono/http-exception';
import { can, type User } from '../shared/domain';
import type { Account } from './auth';
import type { RuntimeEnv } from './runtime-env';

export type AppContext = {
  Bindings: RuntimeEnv;
  Variables: { user: User; account: Account; accessEmail: string | undefined };
};

export function deny(message: string, status: 400 | 403 | 404 | 409 | 422 = 400): never {
  throw new HTTPException(status, { message });
}

export function requirePermission(user: User, permission: string) {
  if (!can(user.role, permission)) deny('אין הרשאה לביצוע הפעולה', 403);
}

export function pageNumber(value: string | undefined) {
  const page = Number(value);
  return Number.isFinite(page) ? Math.max(1, Math.min(100000, Math.floor(page))) : 1;
}
