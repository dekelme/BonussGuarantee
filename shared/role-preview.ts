// Temporary role preview: keep the protocol in one place for easy removal.
export const ROLE_PREVIEW_HEADER = 'X-Bonuss-Preview-Role';
export const previewRoles = ['viewer', 'operator', 'approver', 'manager'] as const;
export type PreviewRole = (typeof previewRoles)[number];
export function isPreviewRole(value: string): value is PreviewRole {
  return previewRoles.includes(value as PreviewRole);
}
