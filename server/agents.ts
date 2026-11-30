import { Hono } from 'hono';
import { z } from 'zod';
import {
  agentSchema,
  addMonths,
  commissionAmount,
  commissionQuarterFields,
  quarterDueOn,
  type Agent,
  type AgentTerms,
  type Referral,
  type CommissionEntry,
} from '../shared/agents';
import { safeUrl, today, canReviewRecord } from '../shared/domain';
import { deny, pageNumber, requirePermission, type AppContext } from './http';
import { eventStatement, getGuarantee, guardedStatements, versionedStatements } from './db';

export const agents = new Hono<AppContext>();
const required = z.string().trim().min(3).max(1000);
const money = z.number().int().positive().max(1e12);
const referralSelect = `SELECT ar.*,a.name agentName,g.number,c.name companyName,b.name beneficiaryName FROM agent_referrals ar JOIN agents a ON a.id=ar.agentId JOIN requests r ON r.id=ar.requestId JOIN companies c ON c.id=r.companyId JOIN beneficiaries b ON b.id=r.beneficiaryId LEFT JOIN guarantees g ON g.requestId=r.id`;
type ReferralRow = Omit<Referral, 'terms'> & { termsJson: string };
const mapReferral = ({ termsJson, ...r }: ReferralRow): Referral => ({
  ...r,
  terms: JSON.parse(termsJson) as AgentTerms,
});
const entrySelect = `SELECT e.*,a.name agentName,ar.requestId,g.number,g.issuedAt,r.principalMinor,c.name companyName,p.paidOn paidAt,p.paymentReference FROM agent_commissions e JOIN agent_referrals ar ON ar.id=e.referralId JOIN agents a ON a.id=ar.agentId JOIN requests r ON r.id=ar.requestId JOIN companies c ON c.id=r.companyId LEFT JOIN guarantees g ON g.requestId=r.id LEFT JOIN agent_payments p ON p.entryId=e.id`;

agents.get('/agents', async (c) => {
  const page = pageNumber(c.req.query('page')),
    search = `%${(c.req.query('search') ?? '').slice(0, 100)}%`;
  const where = ' WHERE name LIKE ? OR registration LIKE ?';
  const [rows, count] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM agents' + where + ' ORDER BY name,id LIMIT 50 OFFSET ?')
      .bind(search, search, (page - 1) * 50)
      .all<Agent>(),
    c.env.DB.prepare('SELECT COUNT(*) total FROM agents' + where)
      .bind(search, search)
      .first<{ total: number }>(),
  ]);
  return c.json({ items: rows.results, total: count?.total ?? 0, page, pageSize: 50 });
});
agents.get('/agents/options', async (c) =>
  c.json(
    (
      await c.env.DB.prepare(
        'SELECT id,name,registration FROM agents' +
          (c.req.query('active') === 'true' ? ' WHERE active=1' : '') +
          ' ORDER BY name,id',
      ).all()
    ).results,
  ),
);
agents.post('/agents', async (c) => {
  const user = c.get('user');
  if (!['admin', 'manager'].includes(user.role))
    deny('ניהול הסכמי סוכנים דורש מנהל עסקי או מנהל מערכת', 403);
  const x = agentSchema.parse(await c.req.json()),
    id = crypto.randomUUID();
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO agents(id,name,registration,email,phone,agreementUrl,startsOn,endsOn,initialRateBps,renewalRateBps,renewalMonths,notes,active,settlementMethod,settlementBasis) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    ).bind(
      id,
      x.name,
      x.registration,
      x.email,
      x.phone,
      x.agreementUrl,
      x.startsOn,
      x.endsOn,
      x.initialRateBps,
      x.renewalRateBps,
      x.renewalMonths,
      x.notes,
      Number(x.active),
      x.settlementMethod,
      x.settlementBasis,
    ),
    eventStatement(c.env.DB, {
      entityType: 'agent',
      entityId: id,
      actor: user.id,
      action: 'הקמת סוכן והסכם',
      after: x,
      reason: 'קליטת הסכם שיתוף פעולה',
    }),
  ]);
  return c.json({ id }, 201);
});
agents.post('/agents/:id', async (c) => {
  const user = c.get('user');
  if (!['admin', 'manager'].includes(user.role))
    deny('ניהול הסכמי סוכנים דורש מנהל עסקי או מנהל מערכת', 403);
  const raw = await c.req.json(),
    x = agentSchema.parse(raw),
    meta = z.object({ version: z.number().int().positive(), reason: required }).parse(raw);
  const id = c.req.param('id'),
    before = await c.env.DB.prepare('SELECT * FROM agents WHERE id=?').bind(id).first<Agent>();
  if (!before) deny('הסוכן לא נמצא', 404);
  await c.env.DB.batch(
    versionedStatements(c.env.DB, 'agents', id, meta.version, [
      c.env.DB.prepare(
        'UPDATE agents SET name=?,registration=?,email=?,phone=?,agreementUrl=?,startsOn=?,endsOn=?,initialRateBps=?,renewalRateBps=?,renewalMonths=?,notes=?,active=?,settlementMethod=?,settlementBasis=?,version=version+1 WHERE id=?',
      ).bind(
        x.name,
        x.registration,
        x.email,
        x.phone,
        x.agreementUrl,
        x.startsOn,
        x.endsOn,
        x.initialRateBps,
        x.renewalRateBps,
        x.renewalMonths,
        x.notes,
        Number(x.active),
        raw.settlementMethod === undefined ? before.settlementMethod : x.settlementMethod,
        raw.settlementBasis === undefined ? before.settlementBasis : x.settlementBasis,
        id,
      ),
      eventStatement(c.env.DB, {
        entityType: 'agent',
        entityId: id,
        actor: user.id,
        action: 'עדכון הסכם סוכן',
        before,
        after: x,
        reason: meta.reason,
      }),
    ]),
  );
  return c.json({ ok: true });
});
agents.get('/guarantees/:id/referrals', async (c) => {
  const id = c.req.param('id');
  if (!(await getGuarantee(c.env.DB, id))) deny('הערבות לא נמצאה', 404);
  const [referrals, entries] = await Promise.all([
    c.env.DB.prepare(referralSelect + ' WHERE ar.requestId=? ORDER BY ar.createdAt DESC,ar.id')
      .bind(id)
      .all<ReferralRow>(),
    c.env.DB.prepare(entrySelect + ' WHERE ar.requestId=? ORDER BY e.collectedOn DESC,e.id')
      .bind(id)
      .all<CommissionEntry>(),
  ]);
  return c.json({ referrals: referrals.results.map(mapReferral), entries: entries.results });
});
agents.get('/referrals', async (c) => {
  const page = pageNumber(c.req.query('page')),
    agentId = c.req.query('agentId');
  const where = agentId ? ' WHERE ar.agentId=?' : '';
  const bindings = agentId ? [agentId] : [];
  const [rows, count] = await Promise.all([
    c.env.DB.prepare(referralSelect + where + ' ORDER BY ar.createdAt DESC,ar.id LIMIT 50 OFFSET ?')
      .bind(...bindings, (page - 1) * 50)
      .all<ReferralRow>(),
    c.env.DB.prepare('SELECT COUNT(*) total FROM agent_referrals ar' + where)
      .bind(...bindings)
      .first<{ total: number }>(),
  ]);
  return c.json({ items: rows.results.map(mapReferral), total: count?.total ?? 0, page });
});
agents.post('/guarantees/:id/referrals', async (c) => {
  const user = c.get('user');
  requirePermission(user, 'write');
  const x = z
    .object({
      agentId: z.string().min(1),
      kind: z.enum(['initial', 'renewal']),
      originalRequestId: z.string().default(''),
      referredOn: z.iso.date(),
      consentReference: required,
      recognitionReference: required,
    })
    .parse(await c.req.json());
  const requestId = c.req.param('id'),
    g = await getGuarantee(c.env.DB, requestId);
  if (!g || ['cancelled', 'returned'].includes(g.status))
    deny('אין אפשרות לשייך הפניה לעסקה זו', 422);
  const agent = await c.env.DB.prepare('SELECT * FROM agents WHERE id=?')
    .bind(x.agentId)
    .first<Agent>();
  if (!agent) deny('הסוכן לא נמצא', 404);
  if (
    x.referredOn > today() ||
    (x.kind === 'initial' &&
      (x.referredOn < agent.startsOn || (agent.endsOn && x.referredOn > agent.endsOn)))
  )
    deny('תאריך ההפניה חייב להיות בתקופת ההסכם ולא בעתיד', 422);
  if (!agent.agreementUrl) deny('נדרש קישור להסכם סוכן לפני שיוך עסקה', 422);
  let terms: AgentTerms = {
    name: agent.name,
    registration: agent.registration,
    agreementUrl: agent.agreementUrl,
    initialRateBps: agent.initialRateBps,
    renewalRateBps: agent.renewalRateBps,
    renewalMonths: agent.renewalMonths,
    settlementMethod: agent.settlementMethod,
    settlementBasis: agent.settlementBasis,
    version: agent.version,
  };
  let originalReferralId: string | null = null,
    renewalUntil: string | null = null;
  if (x.kind === 'renewal') {
    const original = await c.env.DB.prepare(
      `SELECT ar.*,r.companyId,r.beneficiaryId,g.issuedAt FROM agent_referrals ar JOIN requests r ON r.id=ar.requestId JOIN guarantees g ON g.requestId=r.id WHERE ar.requestId=? AND ar.agentId=? AND ar.kind='initial' AND ar.status='approved'`,
    )
      .bind(x.originalRequestId, x.agentId)
      .first<ReferralRow & { companyId: string; beneficiaryId: string; issuedAt: string }>();
    if (
      !original ||
      original.companyId !== g.companyId ||
      original.beneficiaryId !== g.beneficiaryId ||
      x.originalRequestId === requestId
    )
      deny('חידוש מחייב ערבות ראשונה שהונפקה, עם אותו סוכן, לקוח ומוטב והפניה מאושרת', 422);
    terms = mapReferral(original).terms;
    originalReferralId = original.id;
    renewalUntil = addMonths(original.issuedAt.slice(0, 10), terms.renewalMonths);
    if (x.referredOn < original.referredOn || x.referredOn >= renewalUntil)
      deny('החידוש מחוץ לתקופת הזכאות בהסכם המקורי', 422);
  } else if (!agent.active) deny('הסוכן אינו פעיל להפניות חדשות', 422);
  const id = crypto.randomUUID(),
    rateBps = x.kind === 'initial' ? terms.initialRateBps : terms.renewalRateBps;
  await c.env.DB.batch(
    guardedStatements(
      c.env.DB,
      'SELECT 1 FROM requests r JOIN agents a ON a.id=? WHERE r.id=? AND r.version=? AND a.version=?',
      [agent.id, requestId, g.version, agent.version],
      [
        c.env.DB.prepare(
          'INSERT INTO agent_referrals(id,requestId,agentId,kind,originalReferralId,referredOn,termsJson,rateBps,renewalUntil,consentReference,recognitionReference,createdBy) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        ).bind(
          id,
          requestId,
          x.agentId,
          x.kind,
          originalReferralId,
          x.referredOn,
          JSON.stringify(terms),
          rateBps,
          renewalUntil,
          x.consentReference,
          x.recognitionReference,
          user.id,
        ),
        eventStatement(c.env.DB, {
          entityType: 'guarantee',
          entityId: requestId,
          actor: user.id,
          action: 'שיוך סוכן לאישור',
          after: { id, ...x, terms, rateBps, renewalUntil },
          reason: x.recognitionReference,
        }),
      ],
    ),
  );
  return c.json({ id }, 201);
});
agents.post('/referrals/:id/review', async (c) => {
  const user = c.get('user');
  requirePermission(user, 'approve');
  const x = z
    .object({
      version: z.number().int().positive(),
      decision: z.enum(['approved', 'rejected']),
      reason: required,
    })
    .parse(await c.req.json());
  const before = await c.env.DB.prepare(referralSelect + ' WHERE ar.id=?')
    .bind(c.req.param('id'))
    .first<ReferralRow>();
  if (!before) deny('ההפניה לא נמצאה', 404);
  if (before.status !== 'pending') deny('ההפניה כבר נבדקה', 409);
  if (!canReviewRecord(user, before.createdBy)) deny('אישור הפניה דורש משתמש אחר מהיוצר', 403);
  await c.env.DB.batch(
    versionedStatements(c.env.DB, 'agent_referrals', before.id, x.version, [
      c.env.DB.prepare(
        'UPDATE agent_referrals SET status=?,approvedBy=?,version=version+1 WHERE id=?',
      ).bind(x.decision, user.id, before.id),
      eventStatement(c.env.DB, {
        entityType: 'guarantee',
        entityId: before.requestId,
        actor: user.id,
        action: 'החלטה בשיוך סוכן',
        before: mapReferral(before),
        after: { status: x.decision, approvedBy: user.id },
        reason: x.reason,
      }),
    ]),
  );
  return c.json({ ok: true });
});
agents.post('/referrals/:id/collections', async (c) => {
  const user = c.get('user');
  requirePermission(user, 'write');
  const x = z
    .object({
      collectedOn: z.iso.date(),
      reference: required,
      baseMinor: money,
      vatBps: z.number().int().min(0).max(10000),
      reason: required,
      guaranteeFeeOnly: z.literal(true),
      originalEntryId: z.string().default(''),
    })
    .parse(await c.req.json());
  const referral = await c.env.DB.prepare(referralSelect + ' WHERE ar.id=?')
    .bind(c.req.param('id'))
    .first<ReferralRow>();
  if (!referral || referral.status !== 'approved') deny('נדרש שיוך סוכן מאושר', 422);
  const issued = await c.env.DB.prepare('SELECT issuedAt FROM guarantees WHERE requestId=?')
    .bind(referral.requestId)
    .first<{ issuedAt: string }>();
  if (!issued) deny('צבירת עמלה אפשרית רק לאחר הנפקה', 422);
  if (x.collectedOn > today() || x.collectedOn < referral.referredOn)
    deny('תאריך גבייה לא תקין', 422);
  let baseMinor = x.baseMinor,
    rateBps = referral.rateBps,
    vatBps = x.vatBps;
  let commissionMinor = commissionAmount(baseMinor, rateBps);
  if (x.originalEntryId) {
    const original = await c.env.DB.prepare(
      "SELECT * FROM agent_commissions WHERE id=? AND referralId=? AND kind='collection'",
    )
      .bind(x.originalEntryId, referral.id)
      .first<CommissionEntry>();
    if (!original || x.collectedOn < original.collectedOn) deny('מקור ההחזר אינו תקין', 422);
    const previous = await c.env.DB.prepare(
      'SELECT COALESCE(-SUM(baseMinor),0) refunded,COALESCE(-SUM(commissionMinor),0) commission,COALESCE(-SUM(vatMinor),0) vat FROM agent_commissions WHERE originalEntryId=?',
    )
      .bind(original.id)
      .first<{ refunded: number; commission: number; vat: number }>();
    if (x.baseMinor + (previous?.refunded ?? 0) > original.baseMinor)
      deny('ההחזר עולה על הגבייה המקורית שנותרה', 422);
    baseMinor = -x.baseMinor;
    rateBps = original.rateBps;
    vatBps = original.vatBps;
    // Cumulative rounding ensures a complete refund exactly reverses all original cents.
    commissionMinor = -(
      commissionAmount((previous?.refunded ?? 0) + x.baseMinor, rateBps) -
      (previous?.commission ?? 0)
    );
    const cumulativeVat = commissionAmount(
      commissionAmount((previous?.refunded ?? 0) + x.baseMinor, rateBps),
      vatBps,
    );
    const vatMinor = -(cumulativeVat - (previous?.vat ?? 0));
    return record(vatMinor, previous?.refunded ?? 0);
  }
  if (referral.renewalUntil && issued.issuedAt.slice(0, 10) >= referral.renewalUntil)
    deny('הערבות חודשה לאחר תום הזכאות', 422);
  if (referral.originalReferralId) {
    const original = await c.env.DB.prepare(
      'SELECT g.issuedAt FROM guarantees g JOIN agent_referrals ar ON ar.requestId=g.requestId WHERE ar.id=?',
    )
      .bind(referral.originalReferralId)
      .first<{ issuedAt: string }>();
    if (!original || issued.issuedAt < original.issuedAt)
      deny('ערבות החידוש חייבת להיות מונפקת לאחר הערבות הראשונה', 422);
  }
  return record(commissionAmount(commissionMinor, vatBps));

  async function record(vatMinor: number, refunded?: number) {
    const id = crypto.randomUUID(),
      dueOn = quarterDueOn(x.collectedOn),
      after = {
        ...x,
        id,
        baseMinor,
        rateBps,
        commissionMinor,
        vatBps,
        vatMinor,
        totalMinor: commissionMinor + vatMinor,
        dueOn,
      };
    const statements = [
      c.env.DB.prepare(
        'INSERT INTO agent_commissions(id,referralId,collectedOn,reference,kind,originalEntryId,baseMinor,rateBps,commissionMinor,vatBps,vatMinor,totalMinor,dueOn,reason,createdBy) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      ).bind(
        id,
        referral!.id,
        x.collectedOn,
        x.reference,
        x.originalEntryId ? 'refund' : 'collection',
        x.originalEntryId || null,
        baseMinor,
        rateBps,
        commissionMinor,
        vatBps,
        vatMinor,
        commissionMinor + vatMinor,
        dueOn,
        x.reason,
        user.id,
      ),
      eventStatement(c.env.DB, {
        entityType: 'guarantee',
        entityId: referral!.requestId,
        actor: user.id,
        action: x.originalEntryId ? 'התאמת עמלת סוכן' : 'גבייה וצבירת עמלת סוכן',
        after: { ...after, baseMinor, vatBps },
        reason: x.reason,
      }),
    ];
    await c.env.DB.batch(
      refunded === undefined
        ? statements
        : guardedStatements(
            c.env.DB,
            'SELECT 1 WHERE COALESCE((SELECT -SUM(baseMinor) FROM agent_commissions WHERE originalEntryId=?),0)=?',
            [x.originalEntryId, refunded],
            statements,
          ),
    );
    return c.json({ id }, 201);
  }
});
agents.get('/commissions', async (c) => {
  const exporting = c.req.query('export') === 'true';
  if (exporting) requirePermission(c.get('user'), 'export');
  const page = pageNumber(c.req.query('page')),
    conditions: string[] = [],
    bindings: string[] = [];
  const agentId = c.req.query('agentId'),
    quarter = c.req.query('quarter');
  const quarterField = z
    .enum(commissionQuarterFields)
    .default('collected')
    .parse(c.req.query('quarterField'));
  if (agentId) {
    conditions.push('ar.agentId=?');
    bindings.push(agentId);
  }
  if (c.req.query('unpaid') === 'true') conditions.push('p.id IS NULL');
  if (quarter) {
    const match = z
      .string()
      .regex(/^\d{4}-Q[1-4]$/)
      .parse(quarter)
      .split('-Q');
    const year = Number(match[0]),
      q = Number(match[1]);
    const dateColumn = quarterField === 'due' ? 'e.dueOn' : 'e.collectedOn';
    conditions.push(`${dateColumn}>=? AND ${dateColumn}<?`);
    bindings.push(
      `${year}-${String((q - 1) * 3 + 1).padStart(2, '0')}-01`,
      new Date(Date.UTC(year, q * 3, 1)).toISOString().slice(0, 10),
    );
  }
  const sql = entrySelect + (conditions.length ? ' WHERE ' + conditions.join(' AND ') : '');
  if (exporting) {
    const rows = await c.env.DB.prepare(sql + ' ORDER BY e.collectedOn DESC,e.id LIMIT 10001')
      .bind(...bindings)
      .all<CommissionEntry>();
    if (rows.results.length > 10000) deny('הייצוא מוגבל ל־10,000 רשומות. נדרש פיצול הדוח.', 422);
    await eventStatement(c.env.DB, {
      entityType: 'export',
      entityId: crypto.randomUUID(),
      actor: c.get('user').id,
      action: 'ייצוא התחשבנות סוכנים',
      after: {
        count: rows.results.length,
        agentId,
        quarter,
        quarterField,
        unpaid: c.req.query('unpaid') === 'true',
      },
      reason: 'ייצוא Excel',
    }).run();
    return c.json({ items: rows.results });
  }
  const [rows, total] = await Promise.all([
    c.env.DB.prepare(sql + ' ORDER BY e.collectedOn DESC,e.id LIMIT 50 OFFSET ?')
      .bind(...bindings, (page - 1) * 50)
      .all<CommissionEntry>(),
    c.env.DB.prepare(
      'SELECT COUNT(*) total,COALESCE(SUM(commissionMinor),0) commissionMinor,COALESCE(SUM(totalMinor),0) totalMinor,COALESCE(SUM(CASE WHEN paidAt IS NULL THEN totalMinor ELSE 0 END),0) unpaidMinor FROM (' +
        sql +
        ')',
    )
      .bind(...bindings)
      .first(),
  ]);
  return c.json({ items: rows.results, summary: total, page, pageSize: 50 });
});
agents.post('/commissions/:id/payment', async (c) => {
  const user = c.get('user');
  requirePermission(user, 'approve');
  const x = z
    .object({
      paidOn: z.iso.date(),
      paymentReference: required,
      invoiceUrl: safeUrl.refine(Boolean, { message: 'נדרשת חשבונית תקפה' }),
      taxCertificateUrl: safeUrl.refine(Boolean, { message: 'נדרש אישור ניכוי מס וניהול ספרים' }),
      reason: required,
    })
    .parse(await c.req.json());
  const e = await c.env.DB.prepare(entrySelect + ' WHERE e.id=?')
    .bind(c.req.param('id'))
    .first<CommissionEntry>();
  if (!e) deny('הרשומה לא נמצאה', 404);
  if (e.paidAt) deny('התשלום כבר תועד', 409);
  if (!canReviewRecord(user, e.createdBy))
    deny('רישום תשלום או קיזוז דורש משתמש אחר ממזין הגבייה', 403);
  if (x.paidOn > today() || x.paidOn < e.collectedOn) deny('תאריך תשלום לא תקין', 422);
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO agent_payments(id,entryId,paidOn,paymentReference,invoiceUrl,taxCertificateUrl,reason,actor) VALUES(?,?,?,?,?,?,?,?)',
    ).bind(
      crypto.randomUUID(),
      e.id,
      x.paidOn,
      x.paymentReference,
      x.invoiceUrl,
      x.taxCertificateUrl,
      x.reason,
      user.id,
    ),
    eventStatement(c.env.DB, {
      entityType: 'guarantee',
      entityId: e.requestId,
      actor: user.id,
      action: 'תיעוד תשלום / קיזוז לסוכן',
      before: e,
      after: x,
      reason: x.reason,
    }),
  ]);
  return c.json({ ok: true });
});
