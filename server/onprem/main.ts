import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { backup, DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { releaseExpired } from '../release';
import { syncAll } from '../indexation';
import { syncVat } from '../vat';
import { officeServer } from './http';
import { officeNetworkFiles } from './network-files';
import { migrateOfficeDatabase, officeDatabaseBinding, openOfficeDatabase } from './sqlite';
import { bootstrapAdmin, importAccounts, sealAccounts } from './users';
import type { RuntimeEnv } from '../runtime-env';

const configSchema = z.object({
  mode: z.enum(['prod', 'dev']),
  publicUrl: z.url(),
  bind: z.string().default('0.0.0.0'),
  pfxFile: z.string().optional(),
  pfxPassphrase: z.string().optional(),
  syncExternal: z.boolean().default(false),
  documents: z.object({ root: z.string().min(1), xDriveRoot: z.string().optional() }).optional(),
});
type Mode = z.infer<typeof configSchema>['mode'];
const log = (event: string, fields: Record<string, unknown> = {}) =>
  console.info(JSON.stringify({ time: new Date().toISOString(), event, ...fields }));

function databasePath(folder: string, release: string) {
  if (release === 'base') return join(folder, 'database.sqlite');
  if (!/^[a-f0-9]{32}$/.test(release)) throw new Error('Invalid office release identifier.');
  return join(folder, `database-${release}.sqlite`);
}

function verifyMode(db: DatabaseSync, mode: Mode) {
  if (db.prepare('SELECT mode FROM office_instance WHERE id=1').get()?.mode !== mode)
    throw new Error('This database belongs to another office environment.');
}

async function prepareUpdate(folder: string, mode: Mode, target: string, previous: string) {
  const current = databasePath(folder, previous);
  const next = databasePath(folder, target);
  if (target === 'base' || existsSync(next) || !existsSync(current))
    throw new Error('Expected an existing office database and a new update destination.');

  const source = new DatabaseSync(current, { readOnly: true });
  try {
    verifyMode(source, mode);
    await backup(source, next);
  } finally {
    source.close();
  }
  const candidate = openOfficeDatabase(next);
  try {
    migrateOfficeDatabase(candidate, join(__dirname, 'migrations'));
    if (candidate.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok')
      throw new Error('The updated database did not pass the SQLite integrity check.');
  } finally {
    candidate.close();
  }
  log('office_update_database_verified', { mode, release: target });
}

async function officeBackup(db: DatabaseSync, folder: string, mode: Mode) {
  const dir = join(folder, 'backups');
  mkdirSync(dir, { recursive: true });
  const prefix = `bonuss-${mode}-`;
  const destination = join(dir, prefix + new Date().toISOString().slice(0, 10) + '.sqlite');
  if (existsSync(destination)) return;
  const temporary = destination + '.' + randomUUID() + '.partial';
  try {
    await backup(db, temporary);
    renameSync(temporary, destination);
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
  const retained = readdirSync(dir)
    .filter((file) => file.startsWith(prefix) && /-\d{4}-\d{2}-\d{2}\.sqlite$/.test(file))
    .sort();
  for (const file of retained.slice(0, -14)) unlinkSync(join(dir, file));
  log('office_backup_completed', { mode });
}

async function main() {
  const [action, argument, extra, previous] = process.argv.slice(2);
  if (action === 'seal-users') {
    const payload = z
      .object({ users: z.unknown(), passphrase: z.string() })
      .parse(JSON.parse(readFileSync(0, 'utf8')));
    log('office_users_sealed', {
      count: sealAccounts(resolve(argument), payload.users, payload.passphrase),
    });
    return;
  }
  if (!argument) throw new Error('Expected action and configuration file.');
  const filename = resolve(argument);
  const folder = dirname(filename);
  const config = configSchema.parse(
    JSON.parse(readFileSync(filename, 'utf8').replace(/^\uFEFF/, '')),
  );
  if (action === 'prepare-update') {
    if (!extra || !previous) throw new Error('Expected target and current releases.');
    await prepareUpdate(folder, config.mode, extra, previous);
    return;
  }
  const testDocumentsRoot = join(folder, 'test-documents');
  const openNetworkFile =
    config.mode === 'dev'
      ? officeNetworkFiles(testDocumentsRoot)
      : config.documents && officeNetworkFiles(config.documents.root, config.documents.xDriveRoot);
  const url = new URL(config.publicUrl);
  const loopback = config.bind === '127.0.0.1' && url.hostname === '127.0.0.1';
  if (
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
    (url.protocol === 'https:' && !config.pfxFile)
  )
    throw new Error(
      'Use an HTTPS URL and a certificate. HTTP is available only for loopback testing.',
    );
  const installedPointer = join(dirname(folder), `active-${config.mode}.txt`);
  const release =
    action === 'serve' || action === 'backup'
      ? (extra ??
        (existsSync(installedPointer) ? readFileSync(installedPointer, 'utf8').trim() : 'base'))
      : 'base';
  const database = databasePath(folder, release);
  if ((action === 'serve' || action === 'backup') && !existsSync(database))
    throw new Error('The configured office database is missing.');
  const db = openOfficeDatabase(database);
  db.exec(
    'CREATE TABLE IF NOT EXISTS office_instance(id INTEGER PRIMARY KEY CHECK(id=1),mode TEXT NOT NULL)',
  );
  db.prepare('INSERT OR IGNORE INTO office_instance(id,mode) VALUES(1,?)').run(config.mode);
  verifyMode(db, config.mode);
  migrateOfficeDatabase(db, join(__dirname, 'migrations'));
  if (action === 'bootstrap') await bootstrapAdmin(db, JSON.parse(readFileSync(0, 'utf8')));
  else if (action === 'import-users') {
    if (config.mode !== 'prod' || !extra)
      throw new Error('Import is available only on production.');
    const secret = z.string().parse(JSON.parse(readFileSync(0, 'utf8')));
    log('office_users_imported', { count: importAccounts(db, resolve(extra), secret) });
  } else if (action === 'seed-demo') {
    if (config.mode !== 'dev') throw new Error('Demo data can only be loaded into DEV.');
    if (db.prepare('SELECT 1 FROM requests LIMIT 1').get())
      throw new Error('Demo seed requires an empty portfolio.');
    db.exec(readFileSync(join(__dirname, 'demo', 'seed.sql'), 'utf8'));
    db.exec(readFileSync(join(__dirname, 'demo', 'agent-demo.sql'), 'utf8'));
  } else if (action === 'backup') await officeBackup(db, folder, config.mode);
  else if (action !== 'serve') throw new Error('Unknown office command.');
  if (action !== 'serve') {
    db.close();
    return;
  }
  if (config.mode === 'dev') mkdirSync(testDocumentsRoot, { recursive: true });

  const env: RuntimeEnv = {
    DB: officeDatabaseBinding(db),
    ASSETS: {
      fetch: async () => new Response(null, { status: 404 }),
      connect: () => {
        throw new Error('Socket binding is unavailable on the office server.');
      },
    },
    ENVIRONMENT: config.mode === 'prod' ? 'production' : 'development',
    LOCAL_DEMO: config.mode === 'dev' ? 'true' : 'false',
    ACCESS_MODE: 'password',
    ACCESS_TEAM_DOMAIN: '',
    ACCESS_AUD: '',
    SESSION_COOKIE_NAME: `${url.protocol === 'https:' ? '__Host-' : ''}bonuss_office_${config.mode}`,
    OFFICE_NETWORK_FILE: openNetworkFile,
  };
  const tls = config.pfxFile
    ? { pfx: readFileSync(resolve(folder, config.pfxFile)), passphrase: config.pfxPassphrase }
    : undefined;
  const maintenanceFile = join(dirname(folder), `maintenance-${config.mode}.json`);
  const servicing = () => existsSync(maintenanceFile);
  const listener = officeServer({
    url,
    env,
    mode: config.mode,
    assets: join(__dirname, 'dist'),
    tls,
    release,
    servicing,
  });
  let maintenance = false;
  let lastSync = '';
  async function runMaintenance() {
    if (maintenance || servicing()) return;
    maintenance = true;
    try {
      await releaseExpired(env.DB);
      await officeBackup(db, folder, config.mode);
      const date = new Date().toISOString().slice(0, 10);
      if (config.syncExternal && lastSync !== date) {
        await Promise.all([syncAll(env.DB), syncVat(env.DB)]);
        lastSync = date;
      }
    } catch (error) {
      log('office_maintenance_failed', { type: (error as Error).name });
    } finally {
      maintenance = false;
    }
  }
  listener.on('error', (error: NodeJS.ErrnoException) => {
    log('office_listen_failed', { code: error.code });
    process.exitCode = 1;
  });
  listener.listen(Number(url.port || (url.protocol === 'https:' ? 443 : 80)), config.bind, () => {
    log('office_ready', { mode: config.mode, url: url.origin });
    void runMaintenance();
    const timer = setInterval(() => void runMaintenance(), 300_000);
    timer.unref();
  });
}

void main().catch((error: Error) => {
  // Validation errors may contain credentials or archive data. Keep them off the console.
  console.error(
    error instanceof z.ZodError || error instanceof SyntaxError
      ? 'Invalid configuration or account data.'
      : error.message,
  );
  process.exitCode = 1;
});
