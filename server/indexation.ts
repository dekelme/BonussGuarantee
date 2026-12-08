import type { RuntimeEnv, Database } from './runtime-env';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { can, indexedAmount, type User } from '../shared/domain';
import { eventStatement, getGuarantee, versionedStatements } from './db';
const valueSchema = z.object({
  year: z.number().int(),
  month: z.number().int().min(1).max(12),
  currBase: z.object({ baseDesc: z.string().min(1), value: z.number().positive() }),
});
const cbsSchema = z.object({
  month: z
    .array(
      z.object({ code: z.number().int(), name: z.string(), date: z.array(valueSchema).min(1) }),
    )
    .min(1),
});
export function parseCbs(payload: unknown, code: string) {
  const result = cbsSchema.parse(payload).month.find((x) => String(x.code) === code);
  if (!result) throw new Error('הסדרה בתשובת הלמ״ס אינה תואמת לבקשה');
  return {
    name: result.name,
    values: result.date.map((d) => ({
      period: `${d.year}-${String(d.month).padStart(2, '0')}`,
      base: d.currBase.baseDesc,
      value: d.currBase.value,
    })),
  };
}
export async function syncSeries(db: Database, code: string) {
  const url = `https://api.cbs.gov.il/index/data/price?id=${encodeURIComponent(code)}&format=json&download=false&last=84`;
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(15000),
      headers: { Accept: 'application/json', 'User-Agent': 'BonusGuarantees/1.0' },
    });
    if (!response.ok) throw new Error(`CBS HTTP ${response.status}`);
    if (!response.headers.get('content-type')?.includes('json'))
      throw new Error(
        `הלמ״ס החזירה עמוד שאינו נתוני JSON (${response.status}). נדרש לבדוק את זמינות שירות המדדים לשרת.`,
      );
    const data = parseCbs(await response.json(), code),
      now = new Date().toISOString();
    await db.batch([
      db.prepare('UPDATE index_series SET name=? WHERE code=?').bind(data.name, code),
      ...data.values.map((v) =>
        db
          .prepare(
            'INSERT OR IGNORE INTO index_values(id,seriesCode,period,base,value,fetchedAt,sourceUrl) VALUES(?,?,?,?,?,?,?)',
          )
          .bind(crypto.randomUUID(), code, v.period, v.base, v.value, now, url),
      ),
      db
        .prepare("INSERT INTO sync_runs(id,seriesCode,status) VALUES(?,?,'success')")
        .bind(crypto.randomUUID(), code),
    ]);
    return { code, ok: true, count: data.values.length };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : 'כשל בסנכרון';
    await db
      .prepare("INSERT INTO sync_runs(id,seriesCode,status,error) VALUES(?,?,'failed',?)")
      .bind(crypto.randomUUID(), code, message)
      .run();
    return { code, ok: false, error: 'עדכון המדד נכשל. הערכים האחרונים המאומתים נשמרו.' };
  }
}
interface Value {
  id: string;
  seriesCode: string;
  period: string;
  base: string;
  value: number;
  fetchedAt: string;
}
interface Component {
  weightBps: number;
  baseValueId: string | null;
}
export async function calculateValuation(
  db: Database,
  id: string,
  principalMinor: number,
  components?: Component[],
) {
  const parts =
    components ??
    (
      await db
        .prepare('SELECT weightBps,baseValueId FROM index_components WHERE requestId=?')
        .bind(id)
        .all<Component>()
    ).results;
  if (!parts.length) return { indexedMinor: principalMinor, snapshot: [], parts };
  if (parts.reduce((s, c) => s + c.weightBps, 0) !== 10000)
    throw new HTTPException(422, { message: 'משקלי הרכיבים חייבים להסתכם ב־100%' });
  const snapshot = [];
  for (const part of parts) {
    if (!part.baseValueId) {
      snapshot.push({
        ...part,
        weight: part.weightBps / 100,
        base: 1,
        current: 1,
        series: 'ללא הצמדה',
        baseRecord: null,
        currentRecord: null,
      });
      continue;
    }
    const base = await db
      .prepare('SELECT * FROM index_values WHERE id=?')
      .bind(part.baseValueId)
      .first<Value>();
    if (!base) throw new HTTPException(422, { message: 'ערך הבסיס לא נמצא במאגר המאומת' });
    const current = await db
      .prepare(
        'SELECT * FROM index_values WHERE seriesCode=? ORDER BY period DESC,fetchedAt DESC LIMIT 1',
      )
      .bind(base.seriesCode)
      .first<Value>();
    if (!current || current.base !== base.base)
      throw new HTTPException(422, {
        message: 'בסיס הסדרה השתנה. נדרש בירור מקדם קישור לפני שערוך; החשיפה הקודמת נשמרה.',
      });
    snapshot.push({
      ...part,
      weight: part.weightBps / 100,
      base: base.value,
      current: current.value,
      series: base.seriesCode,
      baseRecord: base,
      currentRecord: current,
    });
  }
  return { indexedMinor: indexedAmount(principalMinor, snapshot), snapshot, parts };
}

export function calculationStatement(
  db: Database,
  id: string,
  principalMinor: number,
  valuation: Awaited<ReturnType<typeof calculateValuation>>,
  actor: string,
) {
  return db
    .prepare(
      'INSERT INTO index_calculations(id,requestId,principalMinor,indexedMinor,componentsJson,actor) VALUES(?,?,?,?,?,?)',
    )
    .bind(
      crypto.randomUUID(),
      id,
      principalMinor,
      valuation.indexedMinor,
      JSON.stringify(valuation.snapshot),
      actor,
    );
}

export async function revalue(
  db: Database,
  id: string,
  actor: string,
  reason: string,
  components?: Component[],
  version?: number,
) {
  const g = await getGuarantee(db, id);
  if (!g) throw new HTTPException(404, { message: 'ערבות לא נמצאה' });
  if (!['draft', 'approval', 'payment', 'ready', 'active', 'expired'].includes(g.status))
    throw new HTTPException(422, { message: 'לא ניתן לשערך ערבות סגורה או ערבות בחילוט' });
  const valuation = await calculateValuation(db, id, g.principalMinor, components);
  const { parts, snapshot, indexedMinor } = valuation;
  if (!parts.length) return;
  // Scheduled checks with identical official inputs must not create duplicate
  // calculations or invalidate a pending amendment every day.
  if (!components && version === undefined && indexedMinor === g.indexedMinor) {
    const previous = await db
      .prepare(
        'SELECT componentsJson FROM index_calculations WHERE requestId=? ORDER BY rowid DESC LIMIT 1',
      )
      .bind(id)
      .first<{ componentsJson: string }>();
    if (previous?.componentsJson === JSON.stringify(snapshot)) {
      await db
        .prepare(
          "UPDATE valuation_failures SET resolvedAt=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE requestId=? AND resolvedAt IS NULL",
        )
        .bind(id)
        .run();
      return { indexedMinor };
    }
  }
  await db.batch(
    versionedStatements(db, 'requests', id, version ?? g.version, [
      ...(components
        ? [
            db.prepare('DELETE FROM index_components WHERE requestId=?').bind(id),
            ...parts.map((p) =>
              db
                .prepare(
                  'INSERT INTO index_components(id,requestId,weightBps,baseValueId) VALUES(?,?,?,?)',
                )
                .bind(crypto.randomUUID(), id, p.weightBps, p.baseValueId),
            ),
          ]
        : []),
      db
        .prepare('UPDATE requests SET indexedMinor=?,version=version+1 WHERE id=?')
        .bind(indexedMinor, id),
      calculationStatement(db, id, g.principalMinor, valuation, actor),
      eventStatement(db, {
        entityType: 'guarantee',
        entityId: id,
        actor,
        action: components ? 'הגדרת הצמדה ושערוך' : 'עדכון שערוך',
        before: { indexedMinor: g.indexedMinor },
        after: { indexedMinor, components: snapshot },
        reason,
      }),
      db
        .prepare(
          "UPDATE valuation_failures SET resolvedAt=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE requestId=?",
        )
        .bind(id),
    ]),
  );
  return { indexedMinor };
}
export async function syncAll(db: Database) {
  const series = (
    await db.prepare('SELECT code FROM index_series WHERE active=1').all<{ code: string }>()
  ).results;
  const results = [];
  for (const s of series) results.push(await syncSeries(db, s.code));
  const requests = (
    await db
      .prepare(
        "SELECT DISTINCT r.id FROM requests r JOIN index_components i ON i.requestId=r.id WHERE r.status IN ('active','expired') AND r.releasedAt IS NULL",
      )
      .all<{ id: string }>()
  ).results;
  const failures = [];
  for (const r of requests) {
    try {
      await revalue(db, r.id, 'system-index', 'שערוך לאחר סנכרון מדדים רשמיים');
    } catch (error) {
      failures.push(r.id);
      await db
        .prepare(
          `INSERT INTO valuation_failures(requestId,message,occurredAt) VALUES(?,?,?) ON CONFLICT(requestId) DO UPDATE SET message=excluded.message,occurredAt=excluded.occurredAt,resolvedAt=NULL`,
        )
        .bind(
          r.id,
          error instanceof Error ? error.message.slice(0, 500) : 'שערוך לא הושלם',
          new Date().toISOString(),
        )
        .run();
    }
  }
  return { results, revaluationFailures: failures };
}
export const indexation = new Hono<{ Bindings: RuntimeEnv; Variables: { user: User } }>();
indexation.get('/indices', async (c) => {
  const [series, values, runs] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM index_series ORDER BY name').all(),
    c.env.DB.prepare(
      'SELECT * FROM index_values ORDER BY period DESC,fetchedAt DESC LIMIT 3000',
    ).all(),
    c.env.DB.prepare('SELECT * FROM sync_runs ORDER BY createdAt DESC LIMIT 30').all(),
  ]);
  return c.json({ series: series.results, values: values.results, runs: runs.results });
});
indexation.post('/indices/sync', async (c) => {
  if (!can(c.get('user').role, 'admin') && !can(c.get('user').role, 'sensitive'))
    throw new HTTPException(403, { message: 'נדרשת הרשאת מנהל' });
  return c.json(await syncAll(c.env.DB));
});
indexation.get('/guarantees/:id/indexation', async (c) => {
  const id = c.req.param('id');
  return c.json({
    components: (
      await c.env.DB.prepare('SELECT * FROM index_components WHERE requestId=?').bind(id).all()
    ).results,
    calculations: (
      await c.env.DB.prepare(
        'SELECT * FROM index_calculations WHERE requestId=? ORDER BY createdAt DESC LIMIT 100',
      )
        .bind(id)
        .all()
    ).results,
  });
});
indexation.post('/guarantees/:id/indexation', async (c) => {
  if (!can(c.get('user').role, 'sensitive'))
    throw new HTTPException(403, { message: 'שינוי הצמדה דורש מנהל עסקי' });
  const input = z
    .object({
      version: z.number().int(),
      reason: z.string().min(3).max(2000),
      components: z
        .array(
          z.object({
            weightBps: z.number().int().min(1).max(10000),
            baseValueId: z.string().nullable(),
          }),
        )
        .min(1)
        .max(10),
    })
    .parse(await c.req.json());
  return c.json(
    await revalue(
      c.env.DB,
      c.req.param('id'),
      c.get('user').id,
      input.reason,
      input.components,
      input.version,
    ),
  );
});
