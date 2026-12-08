export const networkFileTypes = {
  pdf: { contentType: 'application/pdf', inline: true },
  png: { contentType: 'image/png', inline: true },
  jpg: { contentType: 'image/jpeg', inline: true },
  jpeg: { contentType: 'image/jpeg', inline: true },
  docx: {
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    inline: false,
  },
  xlsx: {
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    inline: false,
  },
} as const;

export function networkFileType(path: string) {
  const extension = path.split('.').at(-1)?.toLowerCase();
  return extension && Object.hasOwn(networkFileTypes, extension)
    ? networkFileTypes[extension as keyof typeof networkFileTypes]
    : undefined;
}

export const networkFileKinds = [
  'document',
  'collateral',
  'approval',
  'agent',
  'referral',
] as const;
export type NetworkFileKind = (typeof networkFileKinds)[number];
