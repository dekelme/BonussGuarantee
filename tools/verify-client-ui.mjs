import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.QA_URL || 'http://127.0.0.1:8791';
const fronterId = process.env.QA_FRONTER_ID || '';
if (!['localhost', '127.0.0.1'].includes(new URL(base).hostname))
  throw new Error('This write test is restricted to an isolated local database');
const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
  locale: 'he-IL',
});
const page = await context.newPage();
page.setDefaultTimeout(12000);
const errors = [],
  checks = [];
page.on('pageerror', (e) => errors.push(e.message));
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());
const check = (name) => {
  checks.push(name);
  console.log('PASS ' + name);
};
const label = (text) => page.getByLabel(text, { exact: false });
const button = (text) => page.getByRole('button', { name: text, exact: true });
const nav = (text) =>
  page.getByRole('navigation').getByRole('button', { name: text, exact: false }).click();
const api = async (path, body) =>
  page.evaluate(
    async ({ path, body }) => {
      const r = await fetch('/api' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: r.status, data: await r.json() };
    },
    { path, body },
  );
async function login(role) {
  await page.goto(base);
  await page.locator('input[type=email]').fill(role + '@qa.example.test');
  await page.locator('input[type=password]').fill('Client-QA-Only-5824');
  await button('כניסה').click();
  await page.getByRole('navigation').waitFor();
}
async function savedDraft() {
  await page.waitForResponse(
    (r) =>
      r.url().endsWith('/api/request-form-draft') &&
      r.request().method() === 'POST' &&
      r.status() === 200,
    { timeout: 15000 },
  );
}
async function clickPost(name, suffix) {
  const response = page.waitForResponse(
    (r) => r.url().endsWith(suffix) && r.request().method() === 'POST',
  );
  await button(name).click();
  const r = await response;
  assert(r.ok(), await r.text());
  await page.waitForLoadState('networkidle');
}
mkdirSync('tmp/client-ui', { recursive: true });
try {
  await login('operator');
  await page.goto(base + '/?page=guarantees&guarantee=demo-011&guarantee.tab=documents');
  const applicationRow = page.getByRole('row').filter({
    has: page.getByRole('cell', { name: 'טופס בקשה', exact: true }),
  });
  await applicationRow.getByRole('button', { name: 'תיעוד חתימה', exact: true }).click();
  const directLink = button('קישור או העלאה של טופס חתום');
  if (await directLink.isVisible()) await directLink.click();
  const folder = String.raw`\\qa-server\signed applications`;
  await label('קישור או נתיב למסמך החתום').fill(folder);
  await label('שם החותם מטעם הלקוח *').fill('לקוח בדיקה');
  await label('תאריך חתימת הלקוח *').fill(today);
  await page.getByRole('checkbox', { name: /בדקתי שהעותק נחתם/ }).check();
  await clickPost('שמירת בדיקת חתימה', '/received-application');
  await applicationRow.getByText(/נבדקה חתימת לקוח בדיקה/).waitFor();
  check('Existing request accepts a folder link directly from its signature form');
  await button('סגירה').click();
  await nav('ערבויות');
  assert.equal(await button('ייצוא Excel').count(), 0);
  check('Operator cannot see Excel export');
  const existing = await api('/request-form-draft');
  if (existing.data.draft) await api('/request-form-draft/discard', { id: existing.data.draft.id });
  await button('בקשה חדשה').click();
  await label('ימי חילוט *').waitFor();
  assert.equal(await label('ימי חילוט *').inputValue(), '');
  await page.mouse.click(10, 10);
  assert.equal(await page.locator('dialog[open]').count(), 1);
  check('Required claim days starts blank and backdrop preserves modal');
  await label('הלקוח / בעל המסגרת *').selectOption('c1');
  await label('החברה הנערבת *').selectOption('c2');
  await label('ענף משק עיקרי *').selectOption({ label: 'בינוי ונדל״ן' });
  await label('המוטב *').selectOption('b1');
  await page
    .locator('summary')
    .filter({ hasText: /^מוטבים נוספים/ })
    .click();
  await label('מוטב נוסף 1 (רשות)').selectOption('b2');
  await label('מוטב נוסף 2 (רשות)').selectOption('b3');
  await label('סכום הקרן בש״ח *').fill('999999999');
  await page.getByText(/הסכום חורג מהיתרה הפנויה/).waitFor();
  await label('סכום הקרן בש״ח *').fill('123456.78');
  assert.equal(await label('סכום הקרן בש״ח *').inputValue(), '123,456.78');
  await page
    .locator('summary')
    .filter({ hasText: /^הצמדה ותמחור חריג/ })
    .click();
  await label('סוג המדד').selectOption('120010');
  await Promise.all([savedDraft(), label('שנת מדד הבסיס').selectOption('2026')]);
  await page.reload();
  await button('בקשה חדשה').click();
  await label('מוטב נוסף 2 (רשות)').waitFor();
  await page.getByText(/שוחזרה טיוטת/).waitFor();
  assert.equal(await label('סכום הקרן בש״ח *').inputValue(), '123,456.78');
  assert.equal(await label('מוטב נוסף 2 (רשות)').inputValue(), 'b3');
  assert.equal(await label('שנת מדד הבסיס').inputValue(), '2026');
  check('Draft restores parties, amount and partially chosen index after refresh');
  await label('חודש וערך בסיס').selectOption('qa-base');
  await label('סיום תוקף *').fill('2027-07-01');
  await label('ימי חילוט *').fill('14');
  await page.locator('summary').filter({ hasText: 'פרטים משלימים' }).click();
  await label('מספר הזמנה / חוזה').fill('QA-' + Date.now());
  if (fronterId)
    await page.locator('select').filter({ hasText: 'ללא פרונטר' }).selectOption(fronterId);
  // Test nested form and Escape without losing the parent.
  await button('הקמת מוטב חדש').click();
  await page
    .locator('dialog')
    .last()
    .getByLabel('שם *', { exact: true })
    .fill('מוטב בדיקת ממשק ' + Date.now());
  await page.locator('dialog').last().getByRole('button', { name: 'שמירה', exact: true }).click();
  await page.locator('dialog').last().getByLabel('ימי חילוט *', { exact: true }).waitFor();
  assert.equal(await label('סכום הקרן בש״ח *').inputValue(), '123,456.78');
  check('Inline beneficiary creation preserves parent values');
  await label('המוטב *').selectOption('b1');
  await button('המשך לבדיקה').click();
  await label('קישור או נתיב למסמך החתום').fill(String.raw`\\qa-server\signed-application.pdf`);
  await label('שם החותם מטעם הלקוח *').fill('לקוח בדיקה');
  await label('תאריך חתימת הלקוח *').fill(today);
  await page.getByRole('checkbox', { name: /בדקתי שהעותק נחתם/ }).check();
  const createdResponse = page.waitForResponse(
    (r) => r.url().endsWith('/api/guarantees') && r.request().method() === 'POST',
  );
  await button('יצירת בקשה').click();
  const created = await createdResponse;
  assert.equal(created.status(), 201, await created.text());
  const { id } = await created.json();
  await page.getByRole('heading', { name: 'תהליך הטיפול והמשך עבודה' }).waitFor();
  const detail = await api('/guarantees/' + id);
  assert.equal(detail.data.guarantee.indexedMinor, 13580246);
  assert.equal(detail.data.workflow.items.find((i) => i.id === 'request').done, true);
  assert.equal(detail.data.guarantee.additionalBeneficiaryIds.length, 2);
  assert.equal((await api('/request-form-draft')).data.draft, null);
  check(
    'Create stores receipt, additional parties and initial indexation atomically; opens workflow',
  );
  await button('מסמכים (2)').click();
  await button('קליטת נוסח מאושר וחתום מהלקוח').click();
  await label('קישור או נתיב למסמך החתום').fill(
    String.raw`\\qa-server\customer-approved-wording.pdf`,
  );
  await label('שם החותם מטעם הלקוח *').fill('לקוח בדיקה');
  await label('תאריך חתימת הלקוח *').fill(today);
  await page.getByRole('checkbox', { name: /בדקתי שהעותק נחתם/ }).check();
  const wordingResponse = page.waitForResponse(
    (r) => r.url().endsWith('/received-wording') && r.request().method() === 'POST',
  );
  await button('שמירת הנוסח ואימות החתימה').click();
  const wording = await wordingResponse;
  assert.equal(wording.status(), 201, await wording.text());
  await button('תהליך הטיפול').click();
  await page.getByRole('heading', { name: 'תהליך הטיפול והמשך עבודה' }).waitFor();
  const updated = await api('/guarantees/' + id);
  assert.equal(updated.data.workflow.items.find((i) => i.id === 'draft').done, true);
  assert.equal(updated.data.workflow.items.find((i) => i.id === 'wording').done, false);
  check('Single receipt flow records customer signature without bypassing independent review');
  await page.screenshot({ path: 'tmp/client-ui/workflow.png' });
  writeFileSync('tmp/client-ui/request.json', JSON.stringify({ id }));
  await page.getByRole('button', { name: 'סגירה', exact: true }).click();
  for (const title of [
    'סקירת תיק',
    'תור אישורים',
    'מסגרות',
    'חברות וקבוצות',
    'מוטבים',
    'פרונטרים',
    'סוכנים ועמלות',
    'דוחות',
    'מדדי מחירים',
    'התראות',
    'הגדרות',
  ]) {
    await nav(title);
    await page.waitForLoadState('networkidle');
    assert.equal(
      await page.locator('.error:visible').count(),
      0,
      `${title}: ${await page.locator('.error:visible').allTextContents()}`,
    );
  }
  check('All operator navigation pages render without application errors');
  await nav('ערבויות');
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForLoadState('networkidle');
  const footer = page.locator('.rail-footer');
  const bounds = await footer.boundingBox();
  assert(
    bounds && bounds.y >= 0 && bounds.y + bounds.height <= 720,
    'Sidebar footer must fit viewport',
  );
  await page.screenshot({ path: 'tmp/client-ui/sidebar-720.png' });
  check('Sidebar user and logout remain visible at 1280x720');
  await button('יציאה').click();
  await login('manager');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await nav('ערבויות');
  const downloadPromise = page.waitForEvent('download');
  await button('ייצוא Excel').click();
  const download = await downloadPromise;
  assert(download.suggestedFilename().endsWith('.xlsx'));
  await download.saveAs('tmp/client-ui/manager-export.xlsx');
  check('Manager can download the guarantee Excel export');
  const openRequest = async (tab) => {
    await page.goto(`${base}/?page=guarantees&guarantee=${id}&guarantee.tab=${tab}`);
    await page.locator('dialog[open]').waitFor();
  };
  await openRequest('reviews');
  await page.getByText('תנאי המסגרת לבדיקת החתם', { exact: true }).waitFor();
  await button('פתיחת תנאי המסגרת ואישור הוועדה').click();
  await page.waitForURL(
    (url) => url.searchParams.has('facility') && !url.searchParams.has('guarantee'),
  );
  check('Reviewer can open the actual facility terms from the request');
  await openRequest('documents');
  const feeRow = page
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: 'נספח עמלות', exact: true }) });
  const generated = page.waitForResponse(
    (r) => r.url().endsWith('/generate-document') && r.request().method() === 'POST',
  );
  await feeRow.getByRole('button', { name: 'הפקת Word', exact: true }).click();
  const generatedResponse = await generated;
  assert(generatedResponse.ok(), await generatedResponse.text());
  await page.waitForLoadState('networkidle');
  const wf = await api('/guarantees/' + id + '/document-workflow');
  const fileResponse = await context.request.get(
    base + '/api/documents/' + wf.data.sourceIds.fees + '/file',
  );
  assert.equal(fileResponse.status(), 200);
  assert.equal((await fileResponse.body()).subarray(0, 2).toString(), 'PK');
  check('Fee annex generates a downloadable Word document from saved pricing');
  async function linkDocument(kind) {
    await button('הוספת מסמך / עותק חתום').click();
    await label('שם המסמך').fill(kind + ' QA');
    await label('סוג מסמך').selectOption(kind);
    await label('קישור או נתיב רשת למסמך').fill(String.raw`\\qa-server\signed.pdf`);
    await clickPost('שמירת מסמך', '/api/documents');
  }
  await linkDocument('נספח עמלות חתום');
  await feeRow.getByRole('button', { name: 'תיעוד חתימה', exact: true }).click();
  await label('עותק חתום').selectOption({ index: 1 });
  await label('שם החותם').fill('לקוח בדיקה');
  await label('תיעוד הבדיקה').fill('בדיקת ממשק — חתימת לקוח');
  await page.getByRole('checkbox', { name: /בדקתי שהעותק נחתם בידי/ }).check();
  await clickPost('שמירת בדיקת חתימה', '/customer-signature');
  await button('נוסח והנפקה').click();
  await label('אסמכתה').fill('QA-REVIEW');
  await label('הערת בדיקה').fill('בדיקת נוסח עצמאית');
  await clickPost('שמירת החלטה', '/wording-review');
  async function transition(label) {
    await button(label).click();
    await page.getByLabel('נימוק / תיעוד הפעולה *', { exact: true }).fill('בדיקת ממשק מקומית');
    await clickPost('אישור הפעולה', '/actions');
  }
  await transition('אישור הבקשה');
  await transition('קליטת תשלום');
  if (fronterId) {
    assert(await button('רישום הנפקה').isDisabled());
    check('Issue with a fronter is blocked until the external signed document is verified');
    await page.getByRole('button', { name: /^מסמכים \(/ }).click();
    await linkDocument('ערבות סופית');
    await button('נוסח והנפקה').click();
    const evidenceForm = page
      .locator('form')
      .filter({ has: page.getByRole('heading', { name: 'אימות המסמך החתום אצל הפרונטר' }) });
    await evidenceForm.getByLabel('מסמך ערבות סופית').selectOption({ index: 1 });
    await evidenceForm.getByLabel('אסמכתה', { exact: true }).fill('QA-FRONTER');
    await evidenceForm.getByLabel('הערת בדיקה', { exact: true }).fill('אימות מסמך סופי חתום');
    await evidenceForm.getByRole('checkbox').check();
    await clickPost('תיעוד אימות מסמך חתום', '/issuance-evidence');
  } else {
    await button('תהליך הטיפול').click();
    await page
      .locator('summary')
      .filter({ hasText: /^שלבים שהושלמו ופעולות רשות/ })
      .click();
    await page.getByText('אופציונלי בערבות ללא פרונטר', { exact: true }).waitFor();
    assert(await button('רישום הנפקה').isEnabled());
  }
  await transition('רישום הנפקה');
  assert.equal((await api('/guarantees/' + id)).data.guarantee.status, 'active');
  check(fronterId ? 'Issued with verified fronter evidence' : 'Issued without fronter evidence');
  const savedCopyDraft = (await api('/request-form-draft')).data.draft;
  await button('בקשה חדשה על בסיס ערבות זו').click();
  if (savedCopyDraft) {
    await page.getByText(/שוחזרה טיוטת הבקשה האחרונה שלך/).waitFor();
    assert.equal((await api('/request-form-draft')).data.draft.id, savedCopyDraft.id);
    await clickPost('מחיקת הטיוטה וטעינת פרטי הערבות', '/request-form-draft/discard');
    check('Reuse preserves the existing draft until the user explicitly discards it');
  }
  await page.getByText(/פרטי הבסיס מולאו/).waitFor();
  assert.equal(await label('הלקוח / בעל המסגרת *').inputValue(), 'c1');
  assert.equal(await label('החברה הנערבת *').inputValue(), 'c2');
  assert.equal(await label('המוטב *').inputValue(), 'b1');
  assert.equal(await label('סכום הקרן בש״ח *').inputValue(), '');
  await label('המסגרת שממנה מנוצל הקפסיטי').selectOption({ label: 'ללא מסגרת' });
  await label('סכום הקרן בש״ח *').fill('1000');
  await label('סיום תוקף *').fill('2027-07-01');
  await label('ימי חילוט *').fill('0');
  await button('המשך לבדיקה').click();
  assert.equal(await label('קישור או נתיב למסמך החתום').inputValue(), '');
  check('Reuse fills parties only and an explicit standalone request reaches final review');
  await button('סגירה').click();
  await page.getByRole('button', { name: 'בקשה חדשה על בסיס ערבות זו', exact: true }).waitFor();
  await button('סגירה').click();
  await button('יציאה').click();
  await login('viewer');
  await nav('ערבויות');
  assert.equal(await button('בקשה חדשה').count(), 0);
  assert.equal(await button('ייצוא Excel').count(), 0);
  for (const endpoint of [
    '/export',
    '/tracking-export',
    '/facilities?export=true',
    '/commissions?export=true',
    '/agent-settlements?method=quarterAccrued&month=2026-10&export=true',
    '/reports/credit-conversion?export=true',
  ])
    assert.equal((await api(endpoint)).status, 403, endpoint);
  check('Viewer cannot create or export; export is also denied by the server');
  assert.deepEqual(errors, []);
  writeFileSync('tmp/client-ui/results.json', JSON.stringify({ checks, errors, id }, null, 2));
} catch (error) {
  await page.screenshot({ path: 'tmp/client-ui/failure.png' });
  console.log((await page.locator('body').innerText()).slice(-900));
  throw error;
} finally {
  await browser.close();
}
