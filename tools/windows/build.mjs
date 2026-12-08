import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';

const output = resolve(process.argv[2] || 'tmp/BonussGuarantee-Windows');
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const app = join(output, 'App');
await mkdir(join(app, 'demo'), { recursive: true });
const serverBuild = await build({
  entryPoints: ['server/onprem/main.ts'],
  outfile: join(app, 'server.cjs'),
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  bundle: true,
  metafile: true,
  // The shared Hono app and all document and report libraries run from the same bundle.
  logLevel: 'warning',
});
await cp('dist', join(app, 'dist'), { recursive: true });
await cp('db/migrations', join(app, 'migrations'), { recursive: true });
for (const file of ['seed.sql', 'agent-demo.sql'])
  await cp(join('db', file), join(app, 'demo', file));
for (const file of [
  'Install-Bonuss.ps1',
  'Export-OfficeUsers.ps1',
  'Show-OfficeTransferKey.ps1',
  'Start-Bonuss.ps1',
  'Update-Bonuss.ps1',
])
  await cp(join('tools/windows', file), join(output, file));
await cp('docs/WINDOWS_OFFICE.md', join(output, 'README-he.md'));
if (process.argv[3]) {
  const runtime = join(output, 'Runtime');
  await mkdir(runtime, { recursive: true });
  for (const file of ['node.exe', 'LICENSE'])
    await cp(join(resolve(process.argv[3]), file), join(runtime, file));
}
const packageRoots = new Set([
  ...Object.keys(serverBuild.metafile.inputs).flatMap((input) => {
    const parts = input.split('node_modules/');
    if (parts.length < 2) return [];
    const dependency = parts.at(-1).match(/^(@[^/]+\/[^/]+|[^/]+)/)?.[0];
    return dependency
      ? [parts.slice(0, -1).join('node_modules/') + 'node_modules/' + dependency]
      : [];
  }),
  'node_modules/@fontsource/heebo',
  'node_modules/react',
  'node_modules/react-dom',
  'node_modules/scheduler',
  'node_modules/lucide-react',
]);
const notices = [];
for (const root of [...packageRoots].sort()) {
  const files = await readdir(root, { withFileTypes: true });
  for (const { name } of files.filter(
    (entry) => entry.isFile() && /^(licen[sc]e|copying|ofl|notice)(\.[^.]+)?$/i.test(entry.name),
  )) {
    notices.push(
      `=== ${root.split('node_modules/').at(-1)} / ${name} ===\n${await readFile(join(root, name), 'utf8')}`,
    );
  }
}
await writeFile(join(output, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n'));
const releaseManifest = 'release-files.json';
const applicationFiles = (await readdir(app, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile() && entry.name !== releaseManifest)
  .map((entry) => join(entry.parentPath, entry.name))
  .sort();
const fileEntries = await Promise.all(
  applicationFiles.map(async (file) => ({
    path: relative(app, file).split(sep).join('/'),
    sha256: createHash('sha256')
      .update(await readFile(file))
      .digest('hex'),
  })),
);
await writeFile(join(app, releaseManifest), JSON.stringify(fileEntries));
await writeFile(
  join(output, 'BUILD.txt'),
  `BonussGuarantee ${version}. Targets Windows x64 and Node.js 24.\n`,
);
console.log(output);
