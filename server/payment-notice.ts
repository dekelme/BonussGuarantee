import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { can, type User } from '../shared/domain';
import { getGuarantee, eventStatement } from './db';
import { creditSummary } from './customer-credit';
import { guaranteeIndexBases } from './document-fields';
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
  const [credit, bases] = await Promise.all([
    creditSummary(c.env.DB, g.companyId, g.id),
    guaranteeIndexBases(c.env.DB, g.id),
  ]);
  const rows = [
    ['חברה נערבת', g.companyName],
    ['מוטב', g.beneficiaryName],
    ...(internal ? [['מסגרת', g.facilityName]] : []),
    ['מספר חוזה / הזמנה', g.contractNumber || '—'],
    ['תוקף', `${g.startsOn} — ${g.endsOn}`],
    [internal ? 'קרן בעת התמחור' : 'סכום הערבות', amount(g.pricing.principalMinor)],
    ...bases.map(({ name, weightBps, period }) => [
      'הצמדה',
      `${name} · ${weightBps / 100}% · תקופת בסיס ${period}`,
    ]),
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
    after: { pricing: g.pricing, bases, credit, internal, version: g.version },
    reason: 'הפקת מסמך מתוך תמונת התמחור השמורה',
  }).run();
  c.header(
    'Content-Security-Policy',
    "default-src 'none'; img-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
  );
  return c.html(`<!doctype html>
<html lang="he" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width">
  <title>נספח עמלות ${escape(g.number ?? g.id)}</title>
  <link rel="icon" type="image/jpeg" href="/bonuss-icon.jpg">
  <link rel="stylesheet" href="/brand-loading.css">
  <style>
    body { font-family: Arial, sans-serif; color: #263f48; max-width: 760px; margin: 32px auto; padding: 20px; }
    header { background: #e7f4f7; border-radius: 8px; padding: 12px 18px; color: #21566a; }
    header { display: flex; align-items: center; gap: 12px; }
    header .bonuss-logo { --logo-width: 100px; print-color-adjust: exact; }
    h1 { font-size: 26px; border-bottom: 3px solid #acdae4; padding-bottom: 14px; }
    table { width: 100%; border-collapse: collapse; margin: 18px 0; }
    th, td { padding: 8px 10px; border-bottom: 1px solid #ddd; }
    th { text-align: start; font-weight: normal; }
    td { text-align: end; overflow-wrap: anywhere; }
    tr { break-inside: avoid; }
    tr:last-child { background: #fff0f5; font-weight: bold; }
    tr:last-child th { font-weight: bold; }
    p, footer, .signatures, .transfer { font-size: 13px; line-height: 1.6; }
    .transfer { border: 1px solid #acdae4; padding: 10px 14px; margin: 12px 0; }
    .transfer h2 { font-size: 15px; margin: 0 0 4px; }
    .transfer p { margin: 0; }
    .signatures { display: flex; gap: 32px; margin: 36px 0 14px; }
    .signatures span { flex: 1; border-top: 1px solid; padding-top: 6px; text-align: center; }
    .customer-approval { break-inside: avoid; }
    footer { border-top: 1px solid #ddd; padding-top: 8px; }
    @media print { body { margin: 0; padding: 0; } @page { size: A4; margin: 15mm; } }
  </style>
</head>
<body>
  <header><img class="bonuss-logo" src="/bonuss-logo.png" alt="א.ר.א.ב. בונוס">מערכת ניהול ערבויות</header>
  <h1>${internal ? 'דוח בקרה פנימי · פירוט חישוב העמלות' : 'פירוט עמלות לבקשת ערבות'}</h1>
  <p>מספר מערכת / בקשה: <bdi>${escape(g.number ?? g.id)}</bdi><br>
     גרסת נתונים: ${escape(g.version)}<br>
     מועד הפקה: ${escape(new Date().toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem' }))}</p>
  <table>
    ${rows.map(([k, v]) => `<tr><th scope="row">${escape(k)}</th><td><bdi>${escape(v)}</bdi></td></tr>`).join('')}
  </table>
  <p>המסמך הופק ממערכת ניהול הערבויות של בונוס על בסיס התמחור והקיזוזים השמורים במועד ההפקה.</p>
  ${internal ? '' : customerApproval}
  <footer>מסמך פירוט עמלות · אינו חשבונית מס ואינו מסמך ערבות.</footer>
</body>
</html>`);
});

// The two transfer identifiers are reproduced as approved from the existing fee annex.
const customerApproval = `
  <section class="customer-approval">
    <div class="transfer">
      <h2>פרטי חשבון להעברה</h2>
      <p>א.ר.א.ב. בונוס בע״מ · בנק לאומי (10) · סניף <bdi>800</bdi><br>
         מספר חשבון להעברה רגילה: <bdi>264723000</bdi><br>
         מספר זה״ב (IBAN): <bdi>IL540108000000026472300</bdi></p>
    </div>
    <div class="signatures"><span>תאריך</span><span>חתימת הלקוח</span></div>
  </section>`;
