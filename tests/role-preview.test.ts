import { afterEach, describe, expect, it } from 'vitest';
import { applyRolePreview } from '../server/role-preview';
import { ROLE_PREVIEW_HEADER, previewRoles } from '../shared/role-preview';
import {
  rolePreviewHeaders,
  setPreviewRole,
  savePreviewSelection,
  restorePreviewSelection,
  clearPreviewSelection,
} from '../src/features/role-preview/state';
import type { User } from '../shared/domain';

const admin: User = {
  id: 'real-admin',
  name: 'Admin',
  email: 'admin@example.test',
  role: 'admin',
  canUnderwrite: 1,
  canReviewLegal: 1,
};
afterEach(() => setPreviewRole(undefined));
describe('temporary role preview', () => {
  it.each(previewRoles)(
    'reduces admin to %s while retaining identity and leaving the account intact',
    (role) => {
      expect(applyRolePreview(admin, role, 'GET', '/api/bootstrap')).toEqual({
        ...admin,
        role,
        canUnderwrite: 0,
        canReviewLegal: 0,
      });
      expect(admin.role).toBe('admin');
      expect(applyRolePreview(admin, undefined, 'GET', '/api/bootstrap')).toBe(admin);
    },
  );
  it.each(['viewer', 'operator', 'approver'] as const)(
    'rejects preview requests from real %s users',
    (role) => {
      expect(() =>
        applyRolePreview({ ...admin, role }, 'manager', 'GET', '/api/bootstrap'),
      ).toThrow('למנהל ולמנהל מערכת בלבד');
    },
  );
  it.each(previewRoles)(
    'allows managers to preview %s without granting system administration',
    (role) => {
      const manager = { ...admin, role: 'manager' as const };
      expect(applyRolePreview(manager, role, 'GET', '/api/bootstrap').role).toBe(role);
      expect(() => applyRolePreview(manager, 'admin', 'GET', '/api/bootstrap')).toThrow(
        'אינו תקין',
      );
      expect(() => applyRolePreview(manager, role, 'POST', '/api/companies')).toThrow(
        'מצב תצוגה בלבד',
      );
      expect(applyRolePreview(manager, role, 'GET', '/api/auth/session').role).toBe('manager');
    },
  );
  it('rejects unknown roles and every business mutation while preserving logout and real session identity', () => {
    expect(() => applyRolePreview(admin, 'admin', 'GET', '/api/bootstrap')).toThrow('אינו תקין');
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'])
      expect(() => applyRolePreview(admin, 'manager', method, '/api/users')).toThrow(
        'מצב תצוגה בלבד',
      );
    expect(() => applyRolePreview(admin, 'manager', 'POST', '/api/auth/password')).toThrow(
      'מצב תצוגה בלבד',
    );
    expect(applyRolePreview(admin, 'viewer', 'POST', '/api/auth/logout')).toBe(admin);
    expect(applyRolePreview(admin, 'viewer', 'GET', '/api/auth/session')).toBe(admin);
  });
  it('scopes headers to the active workspace, excluding login/session and clearing on exit', () => {
    expect(rolePreviewHeaders('/bootstrap')).toEqual({});
    setPreviewRole('operator');
    expect(rolePreviewHeaders('/bootstrap')).toEqual({ [ROLE_PREVIEW_HEADER]: 'operator' });
    expect(rolePreviewHeaders('/auth/session')).toEqual({});
    expect(rolePreviewHeaders('/auth/login')).toEqual({});
    expect(rolePreviewHeaders('/auth/password')).toEqual({ [ROLE_PREVIEW_HEADER]: 'operator' });
    setPreviewRole(undefined);
    expect(rolePreviewHeaders('/bootstrap')).toEqual({});
  });
  it('persists across refresh only for the same administrator and clears on return or logout', () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    };
    savePreviewSelection('viewer', admin.id, storage);
    setPreviewRole(undefined); // A refreshed page starts without in-memory state.
    expect(restorePreviewSelection(admin, storage)).toBe('viewer');
    expect(rolePreviewHeaders('/bootstrap')).toEqual({ [ROLE_PREVIEW_HEADER]: 'viewer' });
    expect(restorePreviewSelection({ ...admin, id: 'another-admin' }, storage)).toBeUndefined();
    expect(values.size).toBe(0);
    const manager = { ...admin, role: 'manager' as const };
    savePreviewSelection('viewer', manager.id, storage);
    expect(restorePreviewSelection(manager, storage)).toBe('viewer');
    clearPreviewSelection(storage);
    savePreviewSelection('manager', admin.id, storage);
    expect(restorePreviewSelection({ ...admin, role: 'operator' }, storage)).toBeUndefined();
    savePreviewSelection('operator', admin.id, storage);
    savePreviewSelection(undefined, admin.id, storage);
    expect(restorePreviewSelection(admin, storage)).toBeUndefined();
    savePreviewSelection('approver', admin.id, storage);
    clearPreviewSelection(storage);
    expect(values.size).toBe(0);
    expect(rolePreviewHeaders('/bootstrap')).toEqual({});
  });
});
