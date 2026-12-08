import { reviews } from './reviews';
import { Hono } from 'hono';
import { releaseExpired } from './release';
import { HTTPException } from 'hono/http-exception';
import { bodyLimit } from 'hono/body-limit';
import { ZodError } from 'zod';
import { authenticate, checkPerimeter, passwordExpired, publicUser } from './auth';
import { accounts } from './accounts';
import { facilities } from './facilities';
import { indexation, syncAll } from './indexation';
import { directories } from './directories';
import { settings } from './settings';
import { paymentNotices } from './payment-notice';
import { guarantees } from './guarantees';
import { documents } from './documents';
import { networkFiles } from './network-files';
import { alerts } from './alerts';
import { agents } from './agents';
import { agentSettlements } from './agent-settlements';
import { customerCredit } from './customer-credit';
import { history } from './history';
import { issuance } from './issuance';
import { getEvents, getFacilities } from './db';
import { portfolio } from './portfolio';
import { deny, requirePermission, type AppContext } from './http';
import type { Company, Beneficiary, Fronter } from '../shared/domain';
import { developmentReports } from './development-reports';
import { documentWorkflow } from './document-workflow';
import { trackingExport } from './tracking-export';
import { amendments } from './amendments';
import { applyRolePreview } from './role-preview';
import { ROLE_PREVIEW_HEADER } from '../shared/role-preview';
import { industrySectorRoutes } from './industry-sectors';
import { getVatBps, syncVat } from './vat';
import { canEditPaymentTransfer, transferSettings } from './payment-transfer';
import { claims } from './claims';
const app = new Hono<AppContext>();
app.use('/api/*', async (c, next) =>
  bodyLimit({
    maxSize:
      ['/api/documents/upload', '/api/guarantees', '/api/request-form-draft'].includes(
        c.req.path,
      ) ||
      /^\/api\/guarantees\/[^/]+\/received-(application|wording|signed-document)$/.test(c.req.path)
        ? 1500 * 1024
        : 64 * 1024,
    onError: (ctx) => ctx.json({ error: 'הבקשה גדולה מדי' }, 413),
  })(c, next),
);
app.use('/api/*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  let status = 500;
  try {
    const origin = c.req.header('Origin');
    if (
      !['GET', 'HEAD'].includes(c.req.method) &&
      (!origin || origin !== new URL(c.req.url).origin)
    )
      deny('מקור בקשה לא מורשה', 403);
    const accessEmail = await checkPerimeter(c.req.raw, c.env);
    c.set('accessEmail', accessEmail);
    if (c.req.path !== '/api/auth/login') {
      const account = await authenticate(c.req.raw, c.env);
      if (accessEmail && accessEmail !== account.email.toLowerCase())
        throw new HTTPException(403, { message: 'החשבון צריך להתאים לזהות הארגונית המחוברת' });
      c.set('account', account);
      c.set('user', publicUser(account));
      c.set(
        'user',
        applyRolePreview(
          publicUser(account),
          c.req.header(ROLE_PREVIEW_HEADER),
          c.req.method,
          c.req.path,
        ),
      );
      if (passwordExpired(account) && !c.req.path.startsWith('/api/auth/'))
        throw new HTTPException(403, { message: 'יש להחליף סיסמה לפני המשך העבודה' });
    }
    await next();
    status = c.res.status;
  } catch (error) {
    status = error instanceof HTTPException ? error.status : 500;
    throw error;
  } finally {
    await c.env.DB.prepare(
      'INSERT INTO access_logs(id,actor,method,path,status,sourceIp) VALUES(?,?,?,?,?,?)',
    )
      .bind(
        crypto.randomUUID(),
        c.get('user')?.id ?? 'anonymous',
        c.req.method,
        c.req.path,
        status,
        c.req.header('CF-Connecting-IP') ?? 'local',
      )
      .run();
  }
});
app.route('/api', accounts);
app.route('/api', industrySectorRoutes);
app.route('/api', reviews);
app.route('/api/facilities', facilities);
app.route('/api', indexation);
app.route('/api', directories);
app.route('/api/settings', settings);
app.route('/api', transferSettings);
app.route('/api', paymentNotices);
app.route('/api', guarantees);
app.route('/api', documents);
app.route('/api', networkFiles);
app.route('/api', documentWorkflow);
app.route('/api', trackingExport);
app.route('/api', amendments);
app.route('/api', claims);
app.route('/api', alerts);
app.route('/api', agents);
app.route('/api', agentSettlements);
app.route('/api', customerCredit);
app.route('/api', history);
app.route('/api', issuance);
app.route('/api', developmentReports);
app.get('/api/bootstrap', async (c) => {
  const [companies, beneficiaries, fronters, facilities, industrySectors, vatBps, vatSync] =
    await Promise.all([
      c.env.DB.prepare('SELECT * FROM companies ORDER BY name').all<Company>(),
      c.env.DB.prepare('SELECT * FROM beneficiaries ORDER BY name').all<Beneficiary>(),
      c.env.DB.prepare('SELECT * FROM fronters ORDER BY name').all<Fronter>(),
      getFacilities(c.env.DB),
      c.env.DB.prepare('SELECT name FROM industry_sectors WHERE active=1 ORDER BY rowid').all<{
        name: string;
      }>(),
      getVatBps(c.env.DB),
      c.env.DB.prepare('SELECT checkedAt,succeeded FROM vat_sync_status WHERE id=1').first<{
        checkedAt: string;
        succeeded: number;
      }>(),
    ]);
  return c.json({
    user: c.get('user'),
    paymentTransferEditable:
      canEditPaymentTransfer(c.env, c.get('account').email) && !c.req.header(ROLE_PREVIEW_HEADER),
    vatBps,
    vatSync,
    industrySectors: industrySectors.results.map((sector) => sector.name),
    demo: c.env.ENVIRONMENT === 'development' && c.env.LOCAL_DEMO === 'true',
    companies: companies.results,
    beneficiaries: beneficiaries.results,
    fronters: fronters.results,
    facilities: facilities.filter((f) => f.kind !== 'standalone'),
  });
});
app.get('/api/portfolio', async (c) => c.json(await portfolio(c.env.DB)));
app.get('/api/audit', async (c) => {
  requirePermission(c.get('user'), 'audit');
  return c.json(await getEvents(c.env.DB));
});
app.notFound((c) => c.json({ error: 'הנתיב אינו קיים' }, 404));
app.onError((err, c) => {
  const reviewErrors: Record<string, string> = {
    FACILITY_CLAIM_HOLD: 'המסגרת מוקפאת עקב חילוט פתוח. יש להשלים את הטיפול בחילוט ולאשר שחרור.',
    FACILITY_HAS_GUARANTEES: 'לא ניתן לבטל מסגרת שיש בה ניצול או שריון. יש לבחור Run-Off.',
    FACILITY_CLOSED_TO_ISSUANCE: 'המסגרת סגורה להנפקות חדשות',
    REVIEW_APPROVALS_REQUIRED:
      'יש להשלים את כל הבדיקות שנבחרו, לתנאים ולנוסח הנוכחיים, לפני מעבר לתשלום',
    REVIEW_DECISION_INVALID: 'הבקשה או ההרשאה השתנו. יש לרענן את סבב האישורים',
  };
  for (const [code, error] of Object.entries(reviewErrors))
    if (err.message.includes(code)) return c.json({ error }, 422);
  if (err.message.includes('REFUND_EVIDENCE_REQUIRED'))
    return c.json(
      { error: 'להחזר נדרשים החזרת ערבות פיזית ומכתב ביטול מהמוטב, מאומתים בידי מנהל' },
      422,
    );
  if (err.message.includes('CUSTOMER_CREDIT_INVALID'))
    return c.json({ error: 'יתרת הזכות או היתרה לתשלום אינה מספיקה לקיזוז המבוקש' }, 422);
  if (err.message.includes('AMENDMENT_DOCUMENTS_REQUIRED'))
    return c.json(
      {
        error:
          'בקשת השינוי אינה מוכנה: נדרשים אישור מנהל, התחשבנות ומסמכים חתומים התואמים לגרסה הנוכחית',
      },
      422,
    );
  if (err.message.includes('CUSTOMER_DOCUMENTS_REQUIRED'))
    return c.json(
      {
        error:
          'לפני הנפקה נדרשים טופס בקשה חתום, אישור נוסח חתום, נספח עמלות חתום והמחאת זכות אם הוגדרה כחובה',
      },
      422,
    );
  if (err.message.includes('CUSTOMER_SIGNATURE_INVALID'))
    return c.json({ error: 'האישור אינו תואם לגרסת המסמך ולתנאים הנוכחיים' }, 422);
  if (
    ['ISSUANCE_DOCUMENTS_REQUIRED', 'WORDING_REVIEW_INVALID', 'ISSUANCE_EVIDENCE_INVALID'].some(
      (code) => err.message.includes(code),
    )
  )
    return c.json(
      {
        error: 'גרסת הנוסח או תנאי הערבות השתנו. נדרש אישור נוסח וקישור מסמך חתום תואם לפני הנפקה.',
      },
      422,
    );
  if (err.message.includes('STALE_VERSION'))
    return c.json({ error: 'הרשומה עודכנה במקביל. יש לרענן ולנסות שוב.' }, 409);
  if (err.message.includes('last_active_admin'))
    return c.json({ error: 'לא ניתן להשבית את מנהל המערכת הפעיל האחרון' }, 409);
  if (err instanceof ZodError)
    return c.json({ error: err.issues.map((i) => i.message).join(' · ') }, 422);
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  if (err.message.includes('CAPACITY_EXCEEDED'))
    return c.json({ error: 'אין יתרה מספקת במסגרת. ייתכן שבקשה אחרת שריינה אותה כעת.' }, 409);
  if (err.message.includes('UNIQUE constraint'))
    return c.json({ error: 'כבר קיימת רשומה עם אותו מזהה או מספר גרסה' }, 409);
  if (err.message.includes('FOREIGN KEY'))
    return c.json({ error: 'אחת הרשומות המקושרות אינה קיימת' }, 422);
  console.error(
    JSON.stringify({ event: 'request_failed', path: new URL(c.req.url).pathname, type: err.name }),
  );
  return c.json({ error: 'הפעולה לא הושלמה. יש לנסות שוב או לפנות למנהל המערכת.' }, 500);
});
export { app };
export default {
  fetch: app.fetch,
  scheduled: async (_event: ScheduledController, env: Env) => {
    const release = await releaseExpired(env.DB);
    if (release.released)
      console.info(
        JSON.stringify({ event: 'automatic_expiry_release', released: release.released }),
      );
    if (_event.cron === '0 17 * * *') {
      await Promise.all([
        syncAll(env.DB),
        syncVat(env.DB).catch((error: Error) =>
          console.error(JSON.stringify({ event: 'vat_sync_failed', message: error.message })),
        ),
      ]);
    }
  },
};
