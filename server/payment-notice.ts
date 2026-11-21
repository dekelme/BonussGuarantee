import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { can, type User } from '../shared/domain';
import { getGuarantee, eventStatement } from './db';
import { creditSummary } from './customer-credit';
const escape = (value: unknown) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const amount = (value: number) =>
  new Intl.NumberFormat('he-IL', {
    style: 'currency',
    currency: 'ILS',
    maximumFractionDigits: 2,
  }).format(value / 100);
export const paymentNotices = new Hono<{ Bindings: Env; Variables: { user: User } }>();
paymentNotices.get('/guarantees/:id/payment-notice', async (c) => {
  const user = c.get('user');
  if (!can(user.role, 'documents'))
    throw new HTTPException(403, { message: 'אין הרשאת הפקת מסמך' });
  const g = await getGuarantee(c.env.DB, c.req.param('id'));
  if (!g) throw new HTTPException(404, { message: 'בקשה לא נמצאה' });
  const internal = c.req.query('view') === 'internal';
  const credit = await creditSummary(c.env.DB, g.companyId, g.id);
  const rows = [
    ['חברה נערבת', g.companyName],
    ['מוטב', g.beneficiaryName],
    ['מסגרת', g.facilityName],
    ['מספר חוזה / הזמנה', g.contractNumber || '—'],
    ['תוקף', `${g.startsOn} — ${g.endsOn}`],
    ['קרן בעת התמחור', amount(g.pricing.principalMinor)],
    ...(internal
      ? [
          ['ימי ערבות', `${g.pricing.days} / בסיס ${g.pricing.basis}`],
          ['שיעור שנתי', `${g.pricing.annualRateBps / 100}%`],
          ['עמלה מחושבת לפי כללי תמחור', amount(g.pricing.calculatedMinor)],
          ['עמלת מינימום לפי ההסכם', amount(g.pricing.minFeeMinor ?? 0)],
          ...(g.pricing.manualFee ? [['נימוק עמלה ידנית', g.pricing.manualFee.reason]] : []),
        ]
      : []),
    ['עמלת ערבות', amount(g.pricing.feeMinor)],
    ['עמלת מסמכים', amount(g.pricing.documentFeeMinor)],
    ['מע״מ', amount(g.pricing.vatMinor)],
    ...(credit.balanceMinor > 0 ? [['יתרת זכות זמינה ללקוח', amount(credit.balanceMinor)]] : []),
    ...(credit.appliedMinor > 0 ? [['יתרת זכות שקוזזה מהעסקה', amount(credit.appliedMinor)]] : []),
    ['סך לתשלום', amount(g.pricing.totalMinor - credit.appliedMinor)],
  ];
  await eventStatement(c.env.DB, {
    entityType: 'guarantee',
    entityId: g.id,
    actor: user.id,
    action: 'הפקת נספח עמלות',
    after: { pricing: g.pricing, credit, internal, version: g.version },
    reason: 'הפקת מסמך מתוך תמונת התמחור השמורה',
  }).run();
  c.header(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
  );
  return c.html(
    `<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>נספח עמלות ${escape(g.number ?? g.id)}</title><style>body{font-family:Arial,sans-serif;color:#263f48;max-width:760px;margin:45px auto;padding:25px}h1{font-size:26px;border-bottom:3px solid #acdae4;padding-bottom:20px}table{width:100%;border-collapse:collapse;margin:30px 0}td{padding:12px;border-bottom:1px solid #ddd}td:last-child{text-align:left}tr:last-child{background:#fff0f5;font-weight:bold}p,footer{font-size:13px;line-height:1.7}header{background:#e7f4f7;border-radius:8px;padding:15px 20px;color:#21566a}header strong{font-size:24px}footer{border-top:1px solid #ddd;padding-top:20px}@media print{body{margin:0;padding:10mm}@page{size:A4;margin:15mm}}</style><header><strong>בונוס+</strong> · מערכת ניהול ערבויות</header><h1>${internal ? 'דוח בקרה פנימי · פירוט חישוב העמלות' : 'פירוט עמלות לבקשת ערבות'}</h1><p>מספר מערכת / בקשה: <bdi>${escape(g.number ?? g.id)}</bdi><br>גרסת נתונים: ${escape(g.version)}<br>מועד הפקה: ${escape(new Date().toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' }))}</p><table>${rows.map(([k, v]) => `<tr><td>${escape(k)}</td><td><bdi>${escape(v)}</bdi></td></tr>`).join('')}</table><p>המסמך הופק ממערכת ניהול הערבויות של בונוס על בסיס התמחור והקיזוזים השמורים במועד ההפקה.</p><footer>מסמך פירוט עמלות; אינו חשבונית מס ואינו מסמך ערבות. פרטי ביצוע התשלום יימסרו בערוץ המאושר של החברה.</footer></html>`,
  );
});
