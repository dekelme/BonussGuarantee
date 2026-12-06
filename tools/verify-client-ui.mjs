import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.QA_URL || 'http://127.0.0.1:8791';
const fronterId = process.env.QA_FRONTER_ID || '';
const deferPayment = process.env.QA_DEFER_PAYMENT === '1';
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
const label = (text) =>
  page.getByLabel(text, { exact: false }).and(page.locator('input, select, textarea'));
async function choose(control, option) {
  control = control.and(page.locator('input, select'));
  if ((await control.getAttribute('role')) !== 'combobox') {
    await control.selectOption(option);
    return;
  }
  await control.click();
  const list = page.getByRole('listbox');
  await list.waitFor();
  const below = await control.evaluate((field) => {
    const options = document.getElementById(field.getAttribute('aria-controls'));
    if (!options) return false;
    return options.getBoundingClientRect().top >= field.getBoundingClientRect().bottom - 1;
  });
  assert(below, 'Dropdown must open below the field, including after scrolling a modal');
  const choices = list.getByRole('option');
  const target =
    typeof option === 'string'
      ? choices.and(page.locator(`[data-option-value="${option}"]`))
      : option.label
        ? page.getByRole('listbox').getByRole('option', { name: option.label, exact: true })
        : choices.nth(option.index);
  await target.click();
}
async function selectedValue(control) {
  return (await control.getAttribute('data-value')) ?? control.inputValue();
}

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
  const [r] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith(suffix) && r.request().method() === 'POST'),
    button(name).click(),
  ]);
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
  const oldWorkflow = (await api('/guarantees/demo-011/document-workflow')).data;
  if (!oldWorkflow.signed.some(({ kind }) => kind === 'request')) {
    await applicationRow.getByRole('button', { name: 'תיעוד חתימה', exact: true }).click();
    const directLink = button('קישור או העלאה של טופס חתום');
    if (await directLink.isVisible()) await directLink.click();
    const folder = String.raw`\\qa-server\signed applications`;
    await label('קישור או נתיב למסמך החתום').fill(folder);
    await label('שם החותם מטעם הלקוח *').fill('לקוח בדיקה');
    await label('תאריך חתימת הלקוח *').fill(today);
    const signatureCheck = page.getByRole('checkbox', { name: /בדקתי שהעותק נחתם/ });
    const checkboxBounds = await signatureCheck.boundingBox();
    assert(checkboxBounds && checkboxBounds.width <= 20 && checkboxBounds.height <= 20);
    await signatureCheck.check();
    await clickPost('שמירת בדיקת חתימה', '/received-application');
    check('Existing request accepts a folder link directly from its signature form');
  }
  await applicationRow.getByText(/נבדקה חתימת לקוח בדיקה/).waitFor();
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
  const owner = label('הלקוח / בעל המסגרת *');
  const directory = await api('/bootstrap');
  const customer = directory.data.companies.find(({ id }) => id === 'c1');
  assert(customer?.registration);
  await owner.fill(customer.registration);
  const matches = page.getByRole('listbox').getByRole('option');
  await matches.getByText(customer.name, { exact: true }).waitFor();
  assert.equal(await matches.count(), 1);
  await owner.press('Enter');
  assert.equal(await selectedValue(owner), 'c1');
  check('Customer search finds the exact company registration and supports keyboard selection');
  await choose(label('החברה הנערבת *'), 'c2');
  await choose(label('ענף משק עיקרי *'), { label: 'בינוי ונדל״ן' });
  await choose(label('המוטב *'), 'b1');
  await page
    .locator('summary')
    .filter({ hasText: /^מוטבים נוספים/ })
    .click();
  await choose(label('מוטב נוסף 1 (רשות)'), 'b2');
  await choose(label('מוטב נוסף 2 (רשות)'), 'b3');
  await label('סכום הקרן בש״ח *').fill('999999999');
  await page.getByText(/הסכום חורג מהיתרה הפנויה/).waitFor();
  await label('סכום הקרן בש״ח *').fill('123456.78');
  assert.equal(await label('סכום הקרן בש״ח *').inputValue(), '123,456.78');
  await page
    .locator('summary')
    .filter({ hasText: /^הצמדה ותמחור חריג/ })
    .click();
  await choose(label('סוג המדד'), '120010');
  await Promise.all([savedDraft(), choose(label('שנת מדד הבסיס'), '2026')]);
  await page.reload();
  await button('בקשה חדשה').click();
  await label('מוטב נוסף 2 (רשות)').waitFor();
  await page.getByText(/שוחזרה טיוטת/).waitFor();
  assert.equal(await label('סכום הקרן בש״ח *').inputValue(), '123,456.78');
  assert.equal(await selectedValue(label('מוטב נוסף 2 (רשות)')), 'b3');
  assert.equal(await label('שנת מדד הבסיס').inputValue(), '2026');
  check('Draft restores parties, amount and partially chosen index after refresh');
  await choose(label('חודש וערך בסיס'), 'qa-base');
  await label('סיום תוקף *').fill('2027-07-01');
  await label('ימי חילוט *').fill('14');
  await page.locator('summary').filter({ hasText: 'פרטים משלימים' }).click();
  await label('מספר הזמנה / חוזה').fill('QA-' + Date.now());
  if (fronterId) await choose(page.getByLabel('פרונטר', { exact: true }), fronterId);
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
  await choose(label('המוטב *'), 'b1');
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
  if (!deferPayment) {
    const feeRow = page
      .getByRole('row')
      .filter({ has: page.getByRole('cell', { name: /^נספח עמלות(?:$| אפשר לתעד)/ }) })
      .filter({ has: button('הפקת Word') });
    const [generatedResponse] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().endsWith('/generate-document') && r.request().method() === 'POST',
      ),
      feeRow.getByRole('button', { name: 'הפקת Word', exact: true }).click(),
    ]);
    assert(generatedResponse.ok(), await generatedResponse.text());
    await page.waitForLoadState('networkidle');
    const wf = await api('/guarantees/' + id + '/document-workflow');
    const fileResponse = await context.request.get(
      base + '/api/documents/' + wf.data.sourceIds.fees + '/file',
    );
    assert.equal(fileResponse.status(), 200);
    assert.equal((await fileResponse.body()).subarray(0, 2).toString(), 'PK');
    check('Fee annex generates a downloadable Word document from saved pricing');
  }
  async function linkDocument(kind) {
    await button('הוספת מסמך / עותק חתום').click();
    await choose(label('סוג מסמך'), kind);
    await label('שם המסמך').fill(kind + ' QA');
    await label('קישור או נתיב רשת למסמך').fill(String.raw`\\qa-server\signed.pdf`);
    await clickPost('שמירת מסמך', '/api/documents');
  }
  async function receiveFees() {
    await button('הוספת מסמך / עותק חתום').click();
    await choose(label('סוג מסמך'), 'נספח עמלות חתום');
    await label('קישור או נתיב למסמך החתום').fill(String.raw`\\qa-server\fees.pdf`);
    await label('שם החותם מטעם הלקוח *').fill('לקוח בדיקה');
    await label('תאריך חתימת הלקוח *').fill(today);
    await page.getByRole('checkbox', { name: /בדקתי שהעותק נחתם בידי/ }).check();
    await clickPost('שמירת מסמך', '/received-signed-document');
  }
  await linkDocument('טופס בקשה');
  const newApplicationRow = page
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: 'טופס בקשה', exact: true }) });
  await newApplicationRow.getByText(/נבדקה חתימת/).waitFor();
  assert.equal(await newApplicationRow.getByRole('button', { name: /תיעוד חתימה/ }).count(), 0);
  check(
    'The original application stays verified after adding another copy and requires no repeat approval',
  );
  if (!deferPayment) await receiveFees();
  await button('נוסח והנפקה').click();
  await label('אסמכתה').fill('QA-REVIEW');
  await label('הערת בדיקה').fill('בדיקת נוסח עצמאית');
  await clickPost('שמירת החלטה', '/wording-review');
  async function transition(label, issueWithoutPayment = false) {
    await button(label).click();
    if (issueWithoutPayment) await page.locator('input[name=deferPayment]').check();
    await page.getByLabel('נימוק / תיעוד הפעולה *', { exact: true }).fill('בדיקת ממשק מקומית');
    await clickPost('אישור הפעולה', '/actions');
  }
  await transition('אישור הבקשה');
  if (!deferPayment) await transition('קליטת תשלום');
  await page.getByText('מספר לקלף לפני הנפקה', { exact: false }).waitFor();
  const beforeIssue = (await api('/guarantees/' + id)).data.guarantee;
  assert.equal(beforeIssue.status, deferPayment ? 'payment' : 'ready');
  assert.equal(beforeIssue.number, null);
  assert.match(beforeIssue.reservedNumber, /\S+-\d+$/);
  await openRequest('issuance');
  await page.getByText(beforeIssue.reservedNumber, { exact: true }).waitFor();
  check(
    'The physical guarantee number is allocated automatically and survives a reload before issuance',
  );
  if (fronterId) {
    if (deferPayment) assert.equal(await button('הנפקה לפני תיעוד תשלום').count(), 0);
    else assert(await button('רישום הנפקה').isDisabled());
    check('Issue with a fronter is blocked until the external signed document is verified');
    await page.getByRole('button', { name: /^מסמכים \(/ }).click();
    await linkDocument('ערבות סופית');
    await button('נוסח והנפקה').click();
    const evidenceForm = page
      .locator('form')
      .filter({ has: page.getByRole('heading', { name: 'אימות המסמך החתום אצל הפרונטר' }) });
    await choose(evidenceForm.getByLabel('מסמך ערבות סופית'), { index: 1 });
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
    assert(await button(deferPayment ? 'הנפקה לפני תיעוד תשלום' : 'רישום הנפקה').isEnabled());
  }
  await transition(deferPayment ? 'הנפקה לפני תיעוד תשלום' : 'רישום הנפקה', deferPayment);
  const afterIssue = (await api('/guarantees/' + id)).data.guarantee;
  assert.equal(afterIssue.status, 'active');
  assert.equal(afterIssue.number, beforeIssue.reservedNumber);
  check(fronterId ? 'Issued with verified fronter evidence' : 'Issued without fronter evidence');
  if (deferPayment) {
    assert.equal(afterIssue.paymentDeferred, 1);
    await page.getByText('הערבות הונפקה וממתינה לתיעוד תשלום.').waitFor();
    await page.goto(
      `${base}/?page=guarantees&g.status=active&g.search=${encodeURIComponent(afterIssue.number)}`,
    );
    await page.getByText('טרם תועד תשלום', { exact: true }).waitFor();
    await openRequest('documents');
    await receiveFees();
    await page.getByText('הערבות הונפקה וממתינה לתיעוד תשלום.').waitFor();
    await transition('קליטת תשלום');
    assert.equal((await api('/guarantees/' + id)).data.guarantee.paymentDeferred, 0);
    await page.goto(
      `${base}/?page=guarantees&g.status=active&g.search=${encodeURIComponent(afterIssue.number)}`,
    );
    const activeRow = page.getByRole('row').filter({ hasText: afterIssue.number });
    await activeRow.waitFor();
    assert.equal(await activeRow.getByText('טרם תועד תשלום', { exact: true }).count(), 0);
    await openRequest('workflow');
    check(
      'Invoice annex and payment can be recorded after issue, and the active-list alert clears only after payment',
    );
  }
  const savedCopyDraft = (await api('/request-form-draft')).data.draft;
  await button('בקשה חדשה על בסיס ערבות זו').click();
  if (savedCopyDraft) {
    await page.getByText(/שוחזרה טיוטת הבקשה האחרונה שלך/).waitFor();
    assert.equal((await api('/request-form-draft')).data.draft.id, savedCopyDraft.id);
    await clickPost('מחיקת הטיוטה וטעינת פרטי הערבות', '/request-form-draft/discard');
    check('Reuse preserves the existing draft until the user explicitly discards it');
  }
  await page.getByText(/פרטי הבסיס מולאו/).waitFor();
  assert.equal(await selectedValue(label('הלקוח / בעל המסגרת *')), 'c1');
  assert.equal(await selectedValue(label('החברה הנערבת *')), 'c2');
  assert.equal(await selectedValue(label('המוטב *')), 'b1');
  assert.equal(await label('סכום הקרן בש״ח *').inputValue(), '');
  await choose(label('המסגרת שממנה מנוצל הקפסיטי'), { label: 'ללא מסגרת' });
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
