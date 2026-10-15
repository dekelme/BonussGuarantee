# Temporary manager and administrator role preview

Settings contains a green role selector visible to authenticated managers and administrators.
Managers can preview viewer/operator/approver roles; system administrator is never an offered
or accepted preview role. The normal option and return banner restore the real account's role.
Selection changes the UI role and API permissions, never the stored account or user records.
The same account ID is retained: this previews a role, not another employee's personal tasks.
The generic approver preset has no dedicated underwriting/legal scopes.

Preview requests are read-only: the server rejects mutations (including password changes),
except logout. A full-width green bar at the top of every page returns to the named account.
Switching roles remounts the app to discard forms and cached responses. Session storage preserves
the selected role across refreshes in the same tab, scoped to the real account's ID.
Return, logout, session expiry or signing in as a different account clears the selection.
Nothing is persisted to the database or URL.
Native document links still use the real account's session; this tool is for UI testing,
not a separate identity or security sandbox. Existing permissions remain the source of truth.

## Removal

1. In `Authentication.tsx`, return `children` directly instead of `RolePreviewWorkspace`, and remove
   the preview imports and `clearPreviewSelection` calls.
2. Remove `RolePreviewSettings` and its import from `Administration.tsx`.
3. Remove the preview imports, header spread and `clearPreviewSelection` call from `src/lib/api.ts`.
4. In `server/index.ts`, restore `c.set('user', publicUser(account))` and remove the two preview imports.
5. Delete `src/features/role-preview/`, `server/role-preview.ts`, `shared/role-preview.ts`,
   `tests/role-preview.test.ts`, the API preview test block, and this document.

No migrations or data cleanup are necessary.
