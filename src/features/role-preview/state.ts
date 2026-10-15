import {
  ROLE_PREVIEW_HEADER,
  canPreviewRoles,
  isPreviewRole,
  type PreviewRole,
} from '../../../shared/role-preview';
import type { User } from '../../../shared/domain';

const STORAGE_KEY = 'bonuss.temporary-role-preview';
type PreviewStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
function browserStorage(): PreviewStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.sessionStorage;
  } catch {
    return undefined;
  }
}
// Session storage preserves refreshes in this tab, scoped to the real account.
let currentRole: PreviewRole | undefined;
export function setPreviewRole(role: PreviewRole | undefined) {
  currentRole = role;
}
export function clearPreviewSelection(storage = browserStorage()) {
  setPreviewRole(undefined);
  try {
    storage?.removeItem(STORAGE_KEY);
  } catch {
    /* Storage may be disabled. */
  }
}
export function savePreviewSelection(
  role: PreviewRole | undefined,
  userId: string,
  storage = browserStorage(),
) {
  setPreviewRole(role);
  try {
    if (role) storage?.setItem(STORAGE_KEY, JSON.stringify({ userId, role }));
    else storage?.removeItem(STORAGE_KEY);
  } catch {
    /* In-memory switching still works when storage is disabled. */
  }
}
export function restorePreviewSelection(
  user: User,
  storage = browserStorage(),
): PreviewRole | undefined {
  try {
    const saved = JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null');
    if (
      canPreviewRoles(user.role) &&
      saved?.userId === user.id &&
      typeof saved.role === 'string' &&
      isPreviewRole(saved.role)
    ) {
      setPreviewRole(saved.role);
      return saved.role;
    }
  } catch {
    /* Invalid or unavailable storage must not affect sign-in. */
  }
  clearPreviewSelection(storage);
  return undefined;
}
export function rolePreviewHeaders(path: string): Record<string, string> {
  return currentRole && !['/auth/login', '/auth/session'].includes(path)
    ? { [ROLE_PREVIEW_HEADER]: currentRole }
    : {};
}
