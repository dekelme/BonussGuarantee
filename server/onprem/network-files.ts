import { lstat, open, realpath } from 'node:fs/promises';
import { win32 as path } from 'node:path';
import { Readable } from 'node:stream';
import { networkFileType } from '../../shared/network-files';

function windowsPath(value: string) {
  if (!/^(\\\\[^\\]+\\[^\\]+|[a-z]:\\)/i.test(value)) return undefined;
  const segments = value
    .replace(/\\$/, '')
    .split('\\')
    .slice(value.startsWith('\\\\') ? 2 : 1);
  if (
    segments.some(
      (part) =>
        !part ||
        /[<>:"/|?*\x00-\x1f]|[. ]$|^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(
          part,
        ),
    )
  )
    return undefined;
  return path.normalize(value);
}

function relativeFile(root: string, file: string) {
  const relative = path.relative(root, file);
  return relative && relative !== '..' && !relative.startsWith('..\\') && !path.isAbsolute(relative)
    ? relative
    : undefined;
}

function validWindowsPath(value: string) {
  const result = windowsPath(value);
  if (!result) throw new Error('Use a full UNC path or local Windows folder for office documents.');
  return result;
}

export function officeNetworkFiles(rootDirectory: string, xDriveRoot?: string) {
  const root = validWindowsPath(rootDirectory);
  const xRoot = xDriveRoot ? validWindowsPath(xDriveRoot) : undefined;
  return async (reference: string, headOnly: boolean) => {
    const file = windowsPath(reference);
    const type = file && networkFileType(file);
    if (!file || !type) return null;
    const candidate = xRoot && /^x:\\/i.test(file) ? path.join(xRoot, file.slice(3)) : file;
    const relative = relativeFile(root, candidate);
    if (!relative) return null;

    let handle;
    try {
      const actualRoot = await realpath(root);
      let current = actualRoot;
      for (const part of relative.split('\\')) {
        current = path.join(current, part);
        if ((await lstat(current)).isSymbolicLink()) return null;
      }
      const actualFile = await realpath(current);
      if (!relativeFile(actualRoot, actualFile)) return null;
      handle = await open(actualFile, 'r');
      const stats = await handle.stat();
      if (!stats.isFile()) return null;

      const filename = encodeURIComponent(path.basename(file)).replace(
        /['()*]/g,
        (character) => '%' + character.charCodeAt(0).toString(16).toUpperCase(),
      );
      const stream = headOnly ? null : handle.createReadStream();
      if (stream) handle = undefined; // Stream closes its own handle on completion or cancellation.
      return new Response(stream && (Readable.toWeb(stream) as ReadableStream<Uint8Array>), {
        headers: {
          'Content-Type': type.contentType,
          'Content-Length': String(stats.size),
          'Content-Disposition': `${type.inline ? 'inline' : 'attachment'}; filename*=UTF-8''${filename}`,
          'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
        },
      });
    } catch (error) {
      if (!(error as NodeJS.ErrnoException).code) throw error;
      return null;
    } finally {
      await handle?.close();
    }
  };
}
