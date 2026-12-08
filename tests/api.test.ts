import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { app } from '../server/index';
import { hashPassword, tokenHash } from '../server/password';
import { syncSeries, revalue } from '../server/indexation';
import { releaseExpired } from '../server/release';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { today } from '../shared/domain';
import { issuanceAlerts } from '../server/issuance';
import JSZip from 'jszip';
import { decodePDFRawStream, PDFArray, PDFDocument, PDFHexString, PDFRawStream } from 'pdf-lib';
import { emptyDocumentData, DOCX_MIME } from '../shared/document-workflow';
import type { RuntimeEnv } from '../server/runtime-env';
let db: DatabaseSync, env: Env;
const testPassword = 'Testing-only-5824';
class Statement {
  params: (string | number | null)[] = [];
  constructor(private sql: string) {}
  bind(...params: (string | number | null)[]) {
    const s = new Statement(this.sql);
    s.params = params;
    return s;
  }
  async first<T>() {
    return (db.prepare(this.sql).get(...this.params) ?? null) as T | null;
  }
  async all<T>() {
    return { results: db.prepare(this.sql).all(...this.params) as T[], success: true, meta: {} };
  }
  async run() {
    const s = db.prepare(this.sql);
    const result = s.columns().length ? s.all(...this.params) : s.run(...this.params);
    const changes = db.prepare('SELECT changes() n').get()?.n;
    return {
      results: Array.isArray(result) ? result : [],
      success: true,
      meta: { changes: Number(changes) },
    };
  }
}
beforeEach(async () => {
  db = new DatabaseSync(':memory:');
  for (const f of readdirSync('db/migrations').sort())
    db.exec(readFileSync(`db/migrations/${f}`, 'utf8'));
  const hash = await hashPassword(testPassword);
  for (const role of ['admin', 'manager', 'operator', 'approver', 'viewer'])
    db.prepare(
      `INSERT INTO users(id,email,name,role,passwordHash,passwordChangedAt,mustChangePassword) VALUES(?,?,?,?,?,?,0)`,
    ).run(role, `${role}@example.test`, role, role, hash, new Date().toISOString());
  db.exec(`INSERT INTO companies(id,name,registration,groupName,industry) VALUES('c','Company','123456789','Group','build');INSERT INTO beneficiaries(id,name,kind) VALUES('b','Beneficiary','private');
    INSERT INTO facilities(id,name,companyId,limitMinor,expiresOn,minMinor,maxMinor,maxDays,allowedTypes,annualRateBps,minFeeMinor,documentFeeMinor,vatBps) VALUES('f','Facility','c',1000000,'2099-01-01',1,1000000,3650,'["performance"]',150,100,100,1800);
    INSERT INTO facility_companies VALUES('f','c');`);
  env = {
    ENVIRONMENT: 'development',
    LOCAL_DEMO: 'true',
    DB: {
      prepare: (sql: string) => new Statement(sql),
      batch: async (statements: Statement[]) => {
        db.exec('BEGIN');
        try {
          const results = [];
          for (const s of statements) results.push(await s.run());
          db.exec('COMMIT');
          return results;
        } catch (e) {
          db.exec('ROLLBACK');
          throw e;
        }
      },
    },
  } as unknown as Env;
});
afterEach(() => {
  vi.unstubAllGlobals();
  db.close();
});
async function request(
  path: string,
  body?: unknown,
  cookie = '',
  origin = 'http://localhost',
  extraHeaders: Record<string, string> = {},
) {
  return app.request(
    `http://localhost/api${path}`,
    {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        Cookie: cookie,
        ...extraHeaders,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    env,
  );
}
async function login(role: string) {
  const response = await request('/auth/login', {
    email: `${role}@example.test`,
    password: testPassword,
  });
  expect(response.status).toBe(200);
  return response.headers.get('set-cookie')!.split(';')[0];
}

it('opens only saved network file references through the authenticated office API', async () => {
  const reference = 'X:\\guarantees\\document.pdf';
  db.prepare(
    `INSERT INTO documents(id,entityType,entityId,name,kind,url,version,actor)
     VALUES('network-doc','facility','f','Document','reference',?,1,'operator')`,
  ).run(reference);
  const reader = vi.fn(async () => new Response('document'));
  const office = env as RuntimeEnv;
  office.OFFICE_NETWORK_FILE = reader;
  const route = '/network-files/document/network-doc';
  expect((await request(route)).status).toBe(401);
  const cookie = await login('operator');
  const result = await request(route + '?path=X%3A%5Cprivate.pdf', undefined, cookie);
  expect(result.status).toBe(200);
  expect(await result.text()).toBe('document');
  expect(result.headers.get('Cache-Control')).toBe('no-store');
  expect(reader).toHaveBeenCalledExactlyOnceWith(reference, false);
  expect((await request('/network-files/document/missing', undefined, cookie)).status).toBe(404);
  delete office.OFFICE_NETWORK_FILE;
  expect((await request(route, undefined, cookie)).status).toBe(404);
});
async function prepareIssuanceApproval(
  id: string,
  operator: string,
  approver: string,
  { signFees = true } = {},
) {
  const version = Number(db.prepare('SELECT version FROM requests WHERE id=?').get(id)?.version);
  const doc = async (kind: string) => {
    const r = await request(
      '/documents',
      {
        entityId: id,
        entityType: 'guarantee',
        name: kind,
        kind,
        url: 'https://example.test/document',
        version: Number(
          db
            .prepare(
              "SELECT COALESCE(MAX(version),0)+1 n FROM documents WHERE entityType='guarantee' AND entityId=? AND kind=?",
            )
            .get(id, kind)?.n,
        ),
        notes: 'Test document',
      },
      operator,
    );
    expect(r.status).toBe(201);
    return ((await r.json()) as { id: string }).id;
  };
  const draftId = await doc('נוסח ערבות');
  for (const [kind, sourceKind, signedKind] of [
    ['request', 'טופס בקשה', 'טופס בקשה חתום'],
    ['draft', 'נוסח ערבות', 'אישור נוסח חתום'],
    ['fees', 'נספח עמלות', 'נספח עמלות חתום'],
  ] as const) {
    if (kind === 'fees' && !signFees) continue;
    if (
      kind === 'request' &&
      db
        .prepare("SELECT 1 FROM current_customer_signatures WHERE requestId=? AND kind='request'")
        .get(id)
    )
      continue;
    const sourceId = kind === 'draft' ? draftId : await doc(sourceKind);
    const documentId = await doc(signedKind);
    expect(
      (
        await request(
          '/guarantees/' + id + '/customer-signature',
          {
            kind,
            version,
            sourceId,
            documentId,
            signerName: 'Test customer',
            signedOn: today(),
            verified: true,
            reason: 'Signed copy verified',
          },
          operator,
        )
      ).status,
    ).toBe(201);
  }
  const review = await request(
    `/guarantees/${id}/wording-review`,
    {
      version,
      documentId: draftId,
      decision: 'approved',
      reference: 'REVIEW-TEST',
      reason: 'Independent wording check',
    },
    approver,
  );
  expect(review.status, await review.clone().text()).toBe(201);
  const reviewId = ((await review.json()) as { id: string }).id;
  return { draftId, reviewId, version, doc };
}
async function prepareExternalIssuance(id: string, operator: string, approver: string) {
  const { draftId, reviewId, version, doc } = await prepareIssuanceApproval(id, operator, approver);
  const signedId = await doc('ערבות סופית');
  const evidence = await request(
    `/guarantees/${id}/issuance-evidence`,
    {
      version,
      documentId: signedId,
      reviewId,
      verified: true,
      reference: 'SIGNED-TEST',
      reason: 'Externally signed document checked',
    },
    operator,
  );
  expect(evidence.status, await evidence.clone().text()).toBe(201);
  return { draftId, reviewId, signedId, version };
}
const input = {
  application: {
    reference: 'https://example.test/signed-application.pdf',
    signerName: 'Test customer',
    signedOn: today(),
    verified: true,
  },
  industrySector: 'בינוי ונדל״ן',
  companyId: 'c',
  facilityId: 'f',
  beneficiaryId: 'b',
  type: 'performance',
  principalMinor: 100000,
  startsOn: today(),
  endsOn: new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10),
  releaseOn: new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10),
  claimDays: 0,
  fronterId: null,
  contractNumber: 'API-TEST',
  folderUrl: '',
  crmReference: '',
  notes: '',
};
async function amendmentDocument(id: string, kind: string, cookie: string, version = 1) {
  const r = await request(
    '/documents',
    {
      entityType: 'amendment',
      entityId: id,
      name: kind,
      kind,
      url: 'https://example.test/amendment-file',
      version,
      notes: 'Integration fixture',
    },
    cookie,
  );
  expect(r.status, await r.clone().text()).toBe(201);
  return (await r.json()) as { id: string };
}
async function amendmentAction(
  id: string,
  action: string,
  cookie: string,
  extra: Record<string, unknown> = {},
) {
  const version = Number(
    db.prepare('SELECT version FROM guarantee_amendments WHERE id=?').get(id)?.version,
  );
  return request(
    '/amendments/' + id + '/actions',
    {
      version,
      action,
      reason: 'Test amendment action',
      minimumDocumentFeeMinor: 0,
      reference: 'TEST-REF',
      verified: true,
      ...extra,
    },
    cookie,
  );
}
async function startAmendment(
  requestId: string,
  cookie: string,
  principalMinor = 200000,
  kind = 'amend',
) {
  const g = db.prepare('SELECT * FROM requests WHERE id=?').get(requestId)!;
  const r = await request(
    '/guarantees/' + requestId + '/amendments',
    {
      version: g.version,
      kind,
      principalMinor,
      endsOn: g.endsOn,
      releaseOn: g.releaseOn,
      wording: 'Customer supplied amendment wording',
      reason: 'Customer signed change request',
    },
    cookie,
  );
  expect(r.status, await r.clone().text()).toBe(201);
  return (await r.json()) as { id: string };
}
async function issuedFixture(operator: string, approver: string) {
  const { id } = (await (await request('/guarantees', input, operator)).json()) as { id: string };
  for (const [action, version, cookie] of [
    ['approve', 1, approver],
    ['payment', 2, operator],
  ] as const)
    expect(
      (
        await request(
          '/guarantees/' + id + '/actions',
          { action, version, reason: 'Fixture workflow' },
          cookie,
        )
      ).status,
    ).toBe(200);
  await prepareExternalIssuance(id, operator, approver);
  expect(
    (
      await request(
        '/guarantees/' + id + '/actions',
        { action: 'issue', version: 3, reason: 'Fixture issue' },
        operator,
      )
    ).status,
  ).toBe(200);
  return id;
}
async function amendmentApprovalDocuments(id: string, operator: string, kind = 'amend') {
  await amendmentDocument(id, 'טופס בקשת שינוי חתום', operator);
  if (kind === 'amend') {
    const version = Number(
      db.prepare('SELECT version FROM guarantee_amendments WHERE id=?').get(id)?.version,
    );
    expect(
      (
        await request(
          '/amendments/' + id + '/generate-document',
          { version, kind: 'draft' },
          operator,
        )
      ).status,
    ).toBe(201);
    await amendmentDocument(id, 'אישור נוסח שינוי חתום', operator);
  } else await amendmentDocument(id, 'מסמך ביטול ממוטב / מנפיק', operator);
}
async function amendmentFinalDocuments(id: string, operator: string) {
  await amendmentDocument(id, 'נספח עמלות שינוי חתום', operator);
  await amendmentDocument(id, 'שינוי סופי', operator);
}
describe('Authenticated application integration', () => {
  it('retains the approved underwriting and initial signature when the agreement reference is added after signing fees', async () => {
    db.exec("UPDATE users SET canUnderwrite=1 WHERE id='approver'");
    const operator = await login('operator'),
      approver = await login('approver');
    const created = await request('/guarantees', input, operator);
    const { id } = (await created.json()) as { id: string };
    const path = '/guarantees/' + id;
    const initialSignature = db
      .prepare(
        "SELECT sourceId,documentId FROM customer_signatures WHERE requestId=? AND kind='request'",
      )
      .get(id);
    const sent = await request(
      path + '/reviews',
      {
        version: 1,
        reason: 'Independent business review',
        tasks: [{ scope: 'underwriting', assigneeId: 'approver' }],
      },
      operator,
    );
    expect(sent.status, await sent.clone().text()).toBe(201);
    const task = db.prepare("SELECT id FROM review_tasks WHERE scope='underwriting'").get()?.id;
    expect(
      (
        await request(
          path + '/reviews/' + task,
          { decision: 'approved', reason: 'Approved by underwriter' },
          approver,
        )
      ).status,
    ).toBe(200);
    const revision = Number(db.prepare('SELECT version FROM requests WHERE id=?').get(id)?.version);
    const fees = await request(
      path + '/received-signed-document',
      { version: revision, kind: 'fees', receipt: input.application },
      operator,
    );
    expect(fees.status, await fees.clone().text()).toBe(201);
    expect(
      db
        .prepare("SELECT kind FROM current_customer_signatures WHERE requestId=? AND kind='fees'")
        .get(id),
    ).toEqual({ kind: 'fees' });
    const currentVersion = Number(
      db.prepare('SELECT version FROM requests WHERE id=?').get(id)?.version,
    );
    expect(
      (
        await request(
          path + '/document-data',
          {
            version: 0,
            requestVersion: currentVersion,
            data: { ...emptyDocumentData(), agreementReference: 'AGREEMENT-REF' },
            reason: 'Added the agreement reference',
          },
          operator,
        )
      ).status,
    ).toBe(200);
    expect(
      db.prepare('SELECT current,ready FROM workflow_review_readiness WHERE requestId=?').get(id),
    ).toEqual({ current: 1, ready: 1 });
    expect(
      db
        .prepare(
          "SELECT COUNT(*) n FROM current_customer_signatures WHERE requestId=? AND kind='request'",
        )
        .get(id)?.n,
    ).toBe(1);
    expect(
      db.prepare("SELECT kind FROM customer_signatures WHERE requestId=? AND kind='fees'").get(id),
    ).toEqual({ kind: 'fees' });
    const extraCopy = await request(
      '/documents',
      {
        entityId: id,
        entityType: 'guarantee',
        name: 'Unsigned copy',
        kind: 'טופס בקשה',
        url: 'https://example.test/unsigned-application.pdf',
        version: 2,
      },
      operator,
    );
    expect(extraCopy.status).toBe(201);
    const feeEdit = await request(
      path + '/manual-fee',
      {
        version: currentVersion,
        amountMinor: 2000,
        reason: 'Approved correction to the fee',
      },
      await login('manager'),
    );
    expect(feeEdit.status, await feeEdit.clone().text()).toBe(200);
    const workflow = (await (
      await request(path + '/document-workflow', undefined, operator)
    ).json()) as import('../shared/document-workflow').DocumentWorkflow;
    expect(workflow.sourceIds.request).toBe(initialSignature?.sourceId);
    expect(workflow.signed).toContainEqual(
      expect.objectContaining({ kind: 'request', ...initialSignature }),
    );
    expect(
      db.prepare('SELECT current,ready FROM workflow_review_readiness WHERE requestId=?').get(id),
    ).toEqual({ current: 1, ready: 1 });
    db.prepare("UPDATE requests SET type='tender' WHERE id=?").run(id);
    expect(
      db
        .prepare("SELECT 1 FROM current_customer_signatures WHERE requestId=? AND kind='request'")
        .get(id),
    ).toBeUndefined();
    expect(
      db
        .prepare("SELECT COUNT(*) n FROM customer_signatures WHERE requestId=? AND kind='request'")
        .get(id)?.n,
    ).toBe(1);
  });
  it('restricts payment-transfer settings to the configured identity', async () => {
    const admin = await login('admin');
    expect((await request('/payment-transfer', undefined, admin)).status).toBe(403);
    db.exec("UPDATE users SET email='noam@bonuss.co.il' WHERE id='manager'");
    const loginResponse = await request('/auth/login', {
      email: 'noam@bonuss.co.il',
      password: testPassword,
    });
    expect(loginResponse.status).toBe(200);
    const noam = loginResponse.headers.get('set-cookie')!.split(';')[0];
    const stored = await request('/payment-transfer', undefined, noam);
    expect(stored.status).toBe(200);
    const details = (await stored.json()) as object;
    expect(
      (
        await request(
          '/payment-transfer',
          { ...details, iban: 'IL-invalid', reason: 'Testing invalid value' },
          noam,
        )
      ).status,
    ).toBe(422);
    const saved = await request(
      '/payment-transfer',
      { ...details, holder: 'Account Holder', reason: 'Approved update' },
      noam,
    );
    expect(saved.status, await saved.clone().text()).toBe(200);
    expect(await (await request('/payment-transfer', undefined, noam)).json()).toMatchObject({
      holder: 'Account Holder',
      version: 1,
    });
  });
  it('keeps a capacity exception unreserved until a manager approves it with a reference', async () => {
    const operator = await login('operator'),
      manager = await login('manager'),
      approver = await login('approver');
    expect(
      (await request('/guarantees', { ...input, principalMinor: 950000 }, operator)).status,
    ).toBe(201);
    expect((await request('/guarantees', input, operator)).status).toBe(422);
    const response = await request(
      '/guarantees',
      { ...input, capacityExceptionAcknowledged: true },
      operator,
    );
    expect(response.status, await response.clone().text()).toBe(201);
    const { id } = (await response.json()) as { id: string };
    const balance = () =>
      db.prepare("SELECT reservedMinor FROM facility_balances WHERE id='f'").get()?.reservedMinor;
    expect(balance()).toBe(950000);
    const path = `/guarantees/${id}/actions`,
      payload = { action: 'approve', version: 1, reason: 'Approved capacity exception' };
    expect((await request(path, { ...payload, reference: 'LIMIT-1' }, approver)).status).toBe(403);
    expect((await request(path, payload, manager)).status).toBe(422);
    const approved = await request(path, { ...payload, reference: 'LIMIT-1' }, manager);
    expect(approved.status, await approved.clone().text()).toBe(200);
    expect(balance()).toBe(950000 + input.principalMinor);
  });
  it.each([false, true])(
    'issues before payment and signed fees, with fronter=%s, and clears the alert only when payment is recorded',
    async (hasFronter) => {
      const operator = await login('operator'),
        approver = await login('approver');
      if (hasFronter) db.exec("INSERT INTO fronters(id,name) VALUES('front','Partner bank')");
      const created = await request(
        '/guarantees',
        { ...input, fronterId: hasFronter ? 'front' : null },
        operator,
      );
      expect(created.status, await created.clone().text()).toBe(201);
      const { id } = (await created.json()) as { id: string };
      const path = `/guarantees/${id}`;
      expect(
        (
          await request(
            path + '/actions',
            { action: 'approve', version: 1, reason: 'Approved' },
            approver,
          )
        ).status,
      ).toBe(200);
      const { doc, reviewId } = await prepareIssuanceApproval(id, operator, approver, {
        signFees: false,
      });
      expect(
        db.prepare('SELECT kind FROM customer_signatures WHERE requestId=? ORDER BY kind').all(id),
      ).toEqual([{ kind: 'draft' }, { kind: 'request' }]);
      const reserved = await request(path + '/reserve-number', { version: 2 }, operator);
      expect(reserved.status, await reserved.clone().text()).toBe(200);
      const { number } = (await reserved.json()) as { number: string };
      const issue = { action: 'issue', version: 2, reason: 'Issued before payment' };
      expect((await request(path + '/actions', issue, operator)).status).toBe(422);
      if (hasFronter) {
        expect(
          (await request(path + '/actions', { ...issue, deferPayment: true }, operator)).status,
        ).toBe(422);
        const documentId = await doc('ערבות סופית');
        const evidence = await request(
          path + '/issuance-evidence',
          {
            version: 2,
            reviewId,
            documentId,
            reference: 'FINAL-CARD',
            reason: 'Verified signed guarantee',
            verified: true,
          },
          operator,
        );
        expect(evidence.status, await evidence.clone().text()).toBe(201);
      }
      const issued = await request(path + '/actions', { ...issue, deferPayment: true }, operator);
      expect(issued.status, await issued.clone().text()).toBe(200);
      expect(db.prepare('SELECT number FROM guarantees WHERE requestId=?').get(id)?.number).toBe(
        number,
      );
      expect(
        db.prepare('SELECT paymentDeferred FROM requests WHERE id=?').get(id)?.paymentDeferred,
      ).toBe(1);
      const pendingPayment = async () => {
        const portfolio = (await (
          await request('/portfolio', undefined, operator)
        ).json()) as import('../shared/domain').Portfolio;
        return portfolio.alerts.some((alert) => alert.id === `pending-payment:${id}`);
      };
      expect(await pendingPayment()).toBe(true);
      const active = (await (
        await request('/guarantees?status=active', undefined, operator)
      ).json()) as { items: import('../shared/domain').Guarantee[] };
      expect(active.items).toEqual([expect.objectContaining({ id, number, paymentDeferred: 1 })]);
      const receipt = await request(
        path + '/received-signed-document',
        { version: 3, kind: 'fees', receipt: input.application },
        operator,
      );
      expect(receipt.status, await receipt.clone().text()).toBe(201);
      expect(await pendingPayment()).toBe(true);
      if (hasFronter) {
        const yesterday = new Date(Date.parse(today()) - 86_400_000).toISOString().slice(0, 10);
        db.prepare("UPDATE requests SET startsOn='2020-01-01',endsOn=? WHERE id=?").run(
          yesterday,
          id,
        );
        expect(
          (
            await request(
              path + '/actions',
              { action: 'expire', version: 3, reason: 'Reached the end date' },
              await login('manager'),
            )
          ).status,
        ).toBe(200);
        expect(await pendingPayment()).toBe(true);
      }
      const pay = {
        action: 'payment',
        version: hasFronter ? 4 : 3,
        reason: 'Received after issuance',
        reference: 'PAY-1',
      };
      expect((await request(path + '/actions', pay, operator)).status).toBe(200);
      expect(db.prepare('SELECT paymentDeferred,status FROM requests WHERE id=?').get(id)).toEqual({
        paymentDeferred: 0,
        status: hasFronter ? 'expired' : 'active',
      });
      expect(await pendingPayment()).toBe(false);
    },
    20000,
  );
  it('stores weighted indexation at submission and restricts a fee override to a manager', async () => {
    const operator = await login('operator');
    const manager = await login('manager');
    const addIndex = db.prepare(
      "INSERT INTO index_values VALUES(?, ?, ?, '2024', ?, '2026-10-02', 'https://api.cbs.gov.il/')",
    );
    addIndex.run('road-base', '240010', '2026-07', 100);
    addIndex.run('road-latest', '240010', '2026-09', 110);
    addIndex.run('housing-base', '200010', '2026-08', 100);
    addIndex.run('housing-latest', '200010', '2026-09', 105);
    const created = await request(
      '/guarantees',
      {
        ...input,
        initialIndexComponents: [
          { baseValueId: 'road-base', weightBps: 8000 },
          { baseValueId: 'housing-base', weightBps: 2000 },
        ],
      },
      operator,
    );
    expect(created.status, await created.clone().text()).toBe(201);
    const { id } = (await created.json()) as { id: string };
    expect(db.prepare('SELECT indexedMinor FROM requests WHERE id=?').get(id)?.indexedMinor).toBe(
      109000,
    );
    expect(
      db
        .prepare('SELECT weightBps FROM index_components WHERE requestId=? ORDER BY weightBps')
        .all(id),
    ).toEqual([{ weightBps: 2000 }, { weightBps: 8000 }]);
    const notice = await request(`/guarantees/${id}/payment-notice`, undefined, operator);
    expect(notice.status).toBe(200);
    const html = await notice.text();
    expect(html).toMatch(/סלילה[^<]*80% · תקופת בסיס 2026-07/);
    expect(html).toMatch(/בנייה[^<]*20% · תקופת בסיס 2026-08/);
    const path = '/guarantees/' + id + '/manual-fee';
    const override = { version: 1, amountMinor: 1250, reason: 'Agreed special fee' };
    expect((await request(path, override, operator)).status).toBe(403);
    const saved = await request(path, override, manager);
    expect(saved.status, await saved.clone().text()).toBe(200);
    expect(await saved.json()).toMatchObject({
      pricing: {
        feeMinor: 1250,
        documentFeeMinor: 100,
        vatMinor: 243,
        totalMinor: 1593,
      },
    });
    expect((await request(path, override, manager)).status).toBe(409);
    const reset = await request(path, { ...override, version: 2, amountMinor: null }, manager);
    expect(reset.status).toBe(200);
    expect(
      ((await reset.json()) as { pricing: { manualFee?: unknown } }).pricing.manualFee,
    ).toBeUndefined();
  }, 15000);

  it('automatically releases only expired unclaimed guarantees, ignores claim days and is retry safe', async () => {
    const operator = await login('operator'),
      approver = await login('approver');
    const id = await issuedFixture(operator, approver);
    db.prepare(
      "UPDATE requests SET startsOn='2020-01-01',endsOn=?,releaseOn='2099-01-01',claimDays=365 WHERE id=?",
    ).run(today(), id);
    expect((await releaseExpired(env.DB)).released).toBe(0);
    const tomorrow = new Date(Date.parse(today()) + 86400000).toISOString().slice(0, 10);
    expect((await releaseExpired(env.DB, tomorrow)).released).toBe(1);
    expect((await releaseExpired(env.DB, tomorrow)).released).toBe(0);
    expect(
      db.prepare('SELECT activeMinor FROM facility_balances WHERE id=?').get('f')?.activeMinor,
    ).toBe(0);
    expect(
      db.prepare('SELECT actor FROM release_authorizations WHERE requestId=?').get(id)?.actor,
    ).toBe('system-expiry');
    expect(
      db
        .prepare(
          "SELECT COUNT(*) n FROM events WHERE entityId=? AND action='שחרור אוטומטי בתום התוקף'",
        )
        .get(id)?.n,
    ).toBe(1);
  });
  it('retains open claims during automatic expiry and rolls back release if audit recording fails', async () => {
    const operator = await login('operator'),
      approver = await login('approver');
    const id = await issuedFixture(operator, approver);
    db.prepare(
      "UPDATE requests SET status='claimed',startsOn='2020-01-01',endsOn='2020-01-02',releaseOn='2020-01-02' WHERE id=?",
    ).run(id);
    expect((await releaseExpired(env.DB)).released).toBe(0);
    db.prepare("UPDATE requests SET status='expired' WHERE id=?").run(id);
    db.exec(
      "CREATE TRIGGER fail_auto_audit BEFORE INSERT ON events WHEN NEW.action='שחרור אוטומטי בתום התוקף' BEGIN SELECT RAISE(ABORT,'audit-failure'); END",
    );
    await expect(releaseExpired(env.DB)).rejects.toThrow('audit-failure');
    expect(db.prepare('SELECT releasedAt FROM requests WHERE id=?').get(id)?.releasedAt).toBeNull();
    expect(db.prepare('SELECT COUNT(*) n FROM release_authorizations').get()?.n).toBe(0);
    db.exec('DROP TRIGGER fail_auto_audit');
    expect((await releaseExpired(env.DB)).released).toBe(1);
  });
  it('does not release a guarantee when a claim arrives concurrently with the scheduled check', async () => {
    const operator = await login('operator'),
      approver = await login('approver');
    const id = await issuedFixture(operator, approver);
    db.prepare(
      "UPDATE requests SET startsOn='2020-01-01',endsOn='2020-01-02',releaseOn='2020-01-02' WHERE id=?",
    ).run(id);
    const normalBatch = env.DB.batch.bind(env.DB);
    env.DB.batch = async (statements) => {
      db.prepare("UPDATE requests SET status='claimed',version=version+1 WHERE id=?").run(id);
      return normalBatch(statements);
    };
    expect((await releaseExpired(env.DB)).released).toBe(0);
    expect(db.prepare('SELECT status,releasedAt FROM requests WHERE id=?').get(id)).toEqual({
      status: 'claimed',
      releasedAt: null,
    });
  });
  it('applies both contracted minimum fees and lets business managers edit fronter terms with version protection', async () => {
    const operator = await login('operator'),
      manager = await login('manager');
    db.exec(
      "UPDATE facilities SET minFeeMinor=5000,minDocumentFeeMinor=10000,documentFeeMinor=100 WHERE id='f'",
    );
    const r = await request('/guarantees', input, operator);
    expect(r.status).toBe(201);
    const { id } = (await r.json()) as { id: string };
    const p = JSON.parse(
      String(db.prepare('SELECT pricing FROM requests WHERE id=?').get(id)?.pricing),
    );
    expect(p.feeMinor).toBe(5000);
    expect(p.documentFeeMinor).toBe(10000);
    expect(p.minDocumentFeeMinor).toBe(10000);
    expect(p.totalMinor).toBe(17700);
    const generated = await request(
      '/guarantees/' + id + '/generate-document',
      { kind: 'fees', version: 1, profileVersion: 0 },
      operator,
    );
    expect(generated.status).toBe(201);
    const doc = (await generated.json()) as { id: string };
    const file = db
      .prepare('SELECT contentBase64,snapshotJson FROM document_files WHERE documentId=?')
      .get(doc.id)!;
    expect(JSON.parse(String(file.snapshotJson)).fields.reconciliationNote).toContain('100 ₪');
    mkdirSync('tmp/templates/client-policy', { recursive: true });
    writeFileSync(
      'tmp/templates/client-policy/minimum-fees.docx',
      Buffer.from(String(file.contentBase64), 'base64'),
    );
    const created = await request(
      '/fronters',
      { name: 'Manager terms', limitMinor: 1000000, annualRateBps: 120, documentFeeMinor: 123 },
      manager,
    );
    expect(created.status).toBe(201);
    const f = (await created.json()) as { id: string };
    const update = {
      name: 'Manager terms',
      limitMinor: 2000000,
      annualRateBps: 110,
      documentFeeMinor: 234,
      active: true,
      version: 1,
      reason: 'Updated bank agreement',
    };
    expect((await request('/fronters/' + f.id, update, operator)).status).toBe(403);
    expect((await request('/fronters/' + f.id, update, manager)).status).toBe(200);
    expect((await request('/fronters/' + f.id, update, manager)).status).toBe(409);
  });
  it('holds only incremental capacity and applies a verified amendment after approval, payment and final documents', async () => {
    const operator = await login('operator'),
      manager = await login('manager'),
      approver = await login('approver'),
      viewer = await login('viewer');
    const id = await issuedFixture(operator, approver),
      original = db.prepare('SELECT * FROM requests WHERE id=?').get(id)!,
      pricing = JSON.parse(String(original.pricing));
    expect(
      (
        await request(
          '/guarantees/' + id + '/actions',
          { action: 'amend', version: 4, principalMinor: 200000, reason: 'Old shortcut' },
          manager,
        )
      ).status,
    ).toBe(422);
    const a = await startAmendment(id, operator);
    expect((await amendmentAction(a.id, 'submit', operator)).status).toBe(422);
    await amendmentApprovalDocuments(a.id, operator);
    expect((await amendmentAction(a.id, 'submit', operator)).status).toBe(200);
    expect(
      db.prepare('SELECT activeMinor,reservedMinor FROM facility_balances WHERE id=?').get('f'),
    ).toEqual({ activeMinor: 100000, reservedMinor: 100000 });
    const summary = (await (await request('/portfolio', undefined, operator)).json()) as {
      reservedMinor: number;
      alerts: { id: string }[];
    };
    expect(summary.reservedMinor).toBe(100000);
    expect(summary.alerts.some((x) => x.id.startsWith('amendment:' + a.id))).toBe(true);
    expect(
      (await request('/guarantees', { ...input, principalMinor: 900000 }, operator)).status,
    ).toBe(422);
    const approved = {
      feeMinor: pricing.feeMinor + 10000,
      additionalDocumentFeeMinor: 1000,
      minimumFeeMinor: 100,
      paidBeforeMinor: pricing.totalMinor,
    };
    expect((await amendmentAction(a.id, 'approve', operator, approved)).status).toBe(403);
    expect(
      (await amendmentAction(a.id, 'approve', manager, { ...approved, verified: false })).status,
    ).toBe(422);
    expect((await amendmentAction(a.id, 'approve', manager, approved)).status).toBe(200);
    expect(
      db.prepare('SELECT deltaMinor,status FROM guarantee_amendments WHERE id=?').get(a.id),
    ).toEqual({ deltaMinor: 12980, status: 'payment' });
    expect((await amendmentAction(a.id, 'settle', viewer)).status).toBe(403);
    expect((await amendmentAction(a.id, 'apply', operator)).status).toBe(422);
    expect((await amendmentAction(a.id, 'settle', operator)).status).toBe(200);
    expect((await amendmentAction(a.id, 'cancel', operator)).status).toBe(422);
    expect((await amendmentAction(a.id, 'reverse', operator)).status).toBe(403);
    expect((await amendmentAction(a.id, 'reverse', manager, { verified: false })).status).toBe(422);
    expect((await amendmentAction(a.id, 'reverse', manager)).status).toBe(200);
    expect((await amendmentAction(a.id, 'settle', operator)).status).toBe(200);
    expect((await amendmentAction(a.id, 'apply', operator)).status).toBe(422);
    const version = Number(
      db.prepare('SELECT version FROM guarantee_amendments WHERE id=?').get(a.id)?.version,
    );
    expect(
      (
        await request(
          '/amendments/' + a.id + '/generate-document',
          { version, kind: 'fees' },
          operator,
        )
      ).status,
    ).toBe(201);
    mkdirSync('tmp/templates/amendments', { recursive: true });
    for (const doc of db
      .prepare(
        "SELECT f.contentBase64,f.templateKind FROM document_files f JOIN documents d ON d.id=f.documentId WHERE d.entityType='amendment' AND d.entityId=?",
      )
      .all(a.id)) {
      writeFileSync(
        'tmp/templates/amendments/' + doc.templateKind + '.docx',
        Buffer.from(String(doc.contentBase64), 'base64'),
      );
    }
    await amendmentFinalDocuments(a.id, operator);
    expect((await amendmentAction(a.id, 'apply', operator)).status).toBe(200);
    expect(
      db.prepare('SELECT activeMinor,reservedMinor FROM facility_balances WHERE id=?').get('f'),
    ).toEqual({ activeMinor: 200000, reservedMinor: 0 });
    const applied = db
      .prepare('SELECT beforeJson,status FROM guarantee_amendments WHERE id=?')
      .get(a.id)!;
    expect(JSON.parse(String(applied.beforeJson)).pricing).toEqual(pricing);
    expect(db.prepare('SELECT COUNT(*) n FROM guarantees WHERE requestId=?').get(id)?.n).toBe(1);
    expect((await amendmentAction(a.id, 'apply', operator)).status).toBe(422);
    expect(() =>
      db.prepare('UPDATE guarantee_amendments SET paidBeforeMinor=0 WHERE id=?').run(a.id),
    ).toThrow('IMMUTABLE_AUDIT');
  });
  it.each([
    { template: 'amendment-extension', extend: true, changeAmount: false, heading: 'הארכת ערבות' },
    {
      template: 'amendment-amount',
      extend: false,
      changeAmount: true,
      heading: 'שינוי סכום ערבות',
    },
    { template: 'amendment-both', extend: true, changeAmount: true, heading: 'שינוי פרטי ערבות' },
  ] as const)(
    'generates and saves $template from the requested changes',
    async ({ template, extend, changeAmount, heading }) => {
      const operator = await login('operator'),
        approver = await login('approver');
      const requestId = await issuedFixture(operator, approver);
      const g = db
        .prepare(
          'SELECT r.*,g.number FROM requests r JOIN guarantees g ON g.requestId=r.id WHERE r.id=?',
        )
        .get(requestId)!;
      const newEnd = new Date(Date.parse(String(g.endsOn)) + 90 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const proposed = await request(
        `/guarantees/${requestId}/amendments`,
        {
          version: g.version,
          kind: 'amend',
          principalMinor: changeAmount ? 245025 : g.principalMinor,
          endsOn: extend ? newEnd : g.endsOn,
          releaseOn: extend ? newEnd : g.releaseOn,
          wording: '',
          reason: 'Signed change request',
        },
        operator,
      );
      expect(proposed.status, await proposed.clone().text()).toBe(201);
      const { id } = (await proposed.json()) as { id: string };
      const path = `/amendments/${id}/generate-document`;
      const payload = { version: 1, kind: 'draft' };
      expect((await request(path, payload, await login('viewer'))).status).toBe(403);
      expect((await request(path, { ...payload, version: 2 }, operator)).status).toBe(409);
      const generated = await request(path, payload, operator);
      expect(generated.status, await generated.clone().text()).toBe(201);
      const file = db
        .prepare(
          'SELECT f.* FROM document_files f JOIN documents d ON d.id=f.documentId WHERE d.entityId=?',
        )
        .get(id)!;
      expect(file.templateKind).toBe('draft');
      const source = JSON.parse(readFileSync(`server/templates/${template}.json`, 'utf8'));
      expect(file.templateHash).toBe(source.sourceSha256);
      expect(file.mime).toBe('application/pdf');
      expect(JSON.parse(String(file.snapshotJson)).template).toBe(template);
      const download = await request(`/documents/${file.documentId}/file`, undefined, operator);
      expect(download.status).toBe(200);
      expect(download.headers.get('Content-Type')).toBe('application/pdf');
      expect(download.headers.get('Content-Disposition')).toMatch(/\.pdf$/);
      const pdf = await PDFDocument.load(await download.arrayBuffer());
      expect(pdf.getPageCount()).toBe(1);
      const streams = pdf.getPage(0).node.Contents() as PDFArray;
      const operators = streams
        .asArray()
        .map((ref) => {
          const stream = pdf.context.lookup(ref);
          if (!(stream instanceof PDFRawStream)) throw new Error('Expected a PDF content stream');
          return Buffer.from(decodePDFRawStream(stream).decode()).toString();
        })
        .join('\n');
      const content = [...operators.matchAll(/\/ActualText <([0-9A-F]+)>/g)]
        .map((match) => PDFHexString.of(match[1]).decodeText())
        .join(' ');
      expect(content).toContain(heading);
      expect(content).toContain('Beneficiary');
      expect(content).toContain('לבקשת Company, ח.פ. 123456789');
      expect(content.split(String(g.number))).toHaveLength(3);
      expect(
        content.includes('תוקף הערבות מוארך עד ליום ' + newEnd.split('-').reverse().join('/')),
      ).toBe(extend);
      expect(content.includes('סכום הערבות יעודכן מסך של 1,000 ₪ לסך של 2,450.25')).toBe(
        changeAmount,
      );
      expect(content).not.toMatch(/\{\{|_{4,}/);
    },
  );
  it('applies facility discounts only to extension fees, preserves prior charges and snapshots the rates', async () => {
    const operator = await login('operator'),
      approver = await login('approver'),
      manager = await login('manager');
    const settings = {
      version: 1,
      reason: 'Approved extension discounts',
      rules: [],
      basis: 360,
      utilizationTiming: 'after',
      extensionGuaranteeDiscountBps: 2500,
      extensionDocumentDiscountBps: 5000,
    };
    const pricingPath = '/facilities/f/pricing';
    expect((await request(pricingPath, settings, operator)).status).toBe(403);
    expect(
      (await request(pricingPath, { ...settings, extensionDocumentDiscountBps: 10001 }, manager))
        .status,
    ).toBe(422);
    expect((await request(pricingPath, settings, manager)).status).toBe(200);
    const id = await issuedFixture(operator, approver);
    const g = db.prepare('SELECT * FROM requests WHERE id=?').get(id)!;
    const original = JSON.parse(String(g.pricing)) as import('../shared/domain').Pricing;
    expect(original.extensionDiscount).toBeUndefined();
    expect(original.documentFeeMinor).toBe(100);
    const newEnd = new Date(Date.parse(String(g.endsOn)) + 90 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const open = async (change: Record<string, unknown>) => {
      const response = await request(
        `/guarantees/${id}/amendments`,
        {
          version: g.version,
          kind: 'amend',
          principalMinor: g.principalMinor,
          endsOn: newEnd,
          releaseOn: newEnd,
          wording: '',
          reason: 'Customer requested modification',
          ...change,
        },
        operator,
      );
      expect(response.status, await response.clone().text()).toBe(201);
      return (await response.json()) as { id: string };
    };
    const detail = async (id: string) =>
      (await (
        await request('/amendments/' + id, undefined, manager)
      ).json()) as import('../shared/amendments').Amendment;
    for (const change of [
      { principalMinor: 200000, endsOn: g.endsOn, releaseOn: g.releaseOn },
      { principalMinor: 200000 },
      { kind: 'earlyReturn' },
    ]) {
      const { id } = await open(change);
      expect((await detail(id)).suggestedPricing.extensionDiscount).toBeUndefined();
      expect((await amendmentAction(id, 'cancel', operator)).status).toBe(200);
    }
    const extension = await open({});
    const suggested = (await detail(extension.id)).suggestedPricing;
    expect(suggested.extensionDiscount).toEqual({
      guaranteeBps: 2500,
      documentBps: 5000,
      guaranteeBaseMinor: 375,
      documentBaseMinor: 100,
      guaranteeDiscountMinor: 94,
      documentDiscountMinor: 50,
    });
    expect(suggested.feeMinor).toBe(original.feeMinor + 281);
    expect(suggested.documentFeeMinor).toBe(150);
    expect(
      (
        await request(
          pricingPath,
          {
            ...settings,
            version: 2,
            extensionGuaranteeDiscountBps: 0,
            extensionDocumentDiscountBps: 0,
          },
          manager,
        )
      ).status,
    ).toBe(200);
    await amendmentDocument(extension.id, 'טופס בקשת שינוי חתום', operator);
    expect((await amendmentAction(extension.id, 'submit', operator)).status).toBe(200);
    const approved = await amendmentAction(extension.id, 'approve', manager, {
      feeMinor: original.feeMinor + 1000,
      additionalDocumentFeeMinor: 100,
      minimumFeeMinor: original.minFeeMinor,
      minimumDocumentFeeMinor: 0,
      paidBeforeMinor: original.totalMinor,
    });
    expect(approved.status, await approved.clone().text()).toBe(200);
    const final = await detail(extension.id);
    expect(final.approvedPricing).toMatchObject({
      feeMinor: original.feeMinor + 750,
      documentFeeMinor: 150,
      extensionDiscount: {
        guaranteeBps: 2500,
        documentBps: 5000,
        guaranteeDiscountMinor: 250,
        documentDiscountMinor: 50,
      },
    });
    const subtotal = final.approvedPricing!.feeMinor + final.approvedPricing!.documentFeeMinor;
    expect(final.approvedPricing!.totalMinor).toBe(
      subtotal + Math.round((subtotal * original.vatBps) / 10000),
    );
    expect(final.deltaMinor).toBe(final.approvedPricing!.totalMinor - original.totalMinor);
  }, 20000);
  it('keeps Bonuss wording out of drafts for guarantees with an external issuer', async () => {
    const operator = await login('operator'),
      approver = await login('approver');
    const requestId = await issuedFixture(operator, approver);
    db.prepare("UPDATE requests SET externalNumber='BANK-001' WHERE id=?").run(requestId);
    const g = db.prepare('SELECT * FROM requests WHERE id=?').get(requestId)!;
    const proposed = await request(
      `/guarantees/${requestId}/amendments`,
      {
        version: g.version,
        kind: 'amend',
        principalMinor: 200000,
        endsOn: g.endsOn,
        releaseOn: g.releaseOn,
        wording: '',
        reason: 'External amendment requested',
      },
      operator,
    );
    expect(proposed.status, await proposed.clone().text()).toBe(201);
    const { id } = (await proposed.json()) as { id: string };
    const generated = await request(
      `/amendments/${id}/generate-document`,
      { version: 1, kind: 'draft' },
      operator,
    );
    expect(generated.status).toBe(422);
    expect(
      db.prepare("SELECT 1 FROM documents WHERE entityType='amendment' AND entityId=?").get(id),
    ).toBeUndefined();
  });
  it('computes and records a refund from manager-approved amounts without releasing capacity before final amendment', async () => {
    const operator = await login('operator'),
      approver = await login('approver'),
      manager = await login('manager');
    const id = await issuedFixture(operator, approver),
      p = JSON.parse(
        String(db.prepare('SELECT pricing FROM requests WHERE id=?').get(id)?.pricing),
      ),
      a = await startAmendment(id, operator, 50000);
    await amendmentDocument(a.id, 'טופס בקשת שינוי חתום', operator);
    expect((await amendmentAction(a.id, 'submit', operator)).status).toBe(200);
    expect(await (await request('/reviews/pending-amendments', undefined, manager)).json()).toEqual(
      [expect.objectContaining({ id: a.id, requestId: id })],
    );
    expect(await (await request('/reviews/counts', undefined, manager)).json()).toEqual({
      total: 1,
    });
    expect(
      (
        await amendmentAction(a.id, 'approve', manager, {
          feeMinor: p.feeMinor - 100,
          additionalDocumentFeeMinor: 0,
          minimumFeeMinor: 100,
          paidBeforeMinor: p.totalMinor,
        })
      ).status,
    ).toBe(200);
    expect(
      db.prepare('SELECT deltaMinor,status FROM guarantee_amendments WHERE id=?').get(a.id),
    ).toEqual({ deltaMinor: -118, status: 'payment' });
    const notice = await request(`/amendments/${a.id}/payment-notice`, undefined, operator);
    expect(notice.status).toBe(200);
    expect(await notice.text()).toContain('סכום ששולם לפני השינוי');
    expect(
      db.prepare('SELECT activeMinor FROM facility_balances WHERE id=?').get('f')?.activeMinor,
    ).toBe(100000);
    expect((await amendmentAction(a.id, 'settle', operator, { verified: false })).status).toBe(422);
    expect((await amendmentAction(a.id, 'settle', operator)).status).toBe(200);
    await amendmentFinalDocuments(a.id, operator);
    expect((await amendmentAction(a.id, 'apply', operator)).status).toBe(200);
    expect(
      db.prepare('SELECT activeMinor FROM facility_balances WHERE id=?').get('f')?.activeMinor,
    ).toBe(50000);
  });
  it('reactivates an expired guarantee through a documented extension without creating a second issuance', async () => {
    const operator = await login('operator'),
      approver = await login('approver'),
      manager = await login('manager');
    const id = await issuedFixture(operator, approver);
    db.prepare("UPDATE requests SET status='expired',version=version+1 WHERE id=?").run(id);
    const p = JSON.parse(
      String(db.prepare('SELECT pricing FROM requests WHERE id=?').get(id)?.pricing),
    );
    const a = await startAmendment(id, operator);
    await amendmentApprovalDocuments(a.id, operator);
    expect((await amendmentAction(a.id, 'submit', operator)).status).toBe(200);
    expect(
      (
        await amendmentAction(a.id, 'approve', manager, {
          feeMinor: p.feeMinor,
          minimumFeeMinor: 100,
          additionalDocumentFeeMinor: 0,
          paidBeforeMinor: p.totalMinor,
        })
      ).status,
    ).toBe(200);
    await amendmentFinalDocuments(a.id, operator);
    expect((await amendmentAction(a.id, 'apply', operator)).status).toBe(200);
    expect(db.prepare('SELECT status FROM requests WHERE id=?').get(id)?.status).toBe('active');
    expect(db.prepare('SELECT COUNT(*) n FROM guarantees WHERE requestId=?').get(id)?.n).toBe(1);
  });
  it('allows documented early return before expiry only after manager confirms cancellation evidence', async () => {
    const operator = await login('operator'),
      approver = await login('approver'),
      manager = await login('manager');
    const id = await issuedFixture(operator, approver),
      p = JSON.parse(
        String(db.prepare('SELECT pricing FROM requests WHERE id=?').get(id)?.pricing),
      ),
      a = await startAmendment(id, operator, 100000, 'earlyReturn');
    expect(
      (
        await request(
          '/guarantees/' + id + '/actions',
          { action: 'return', version: 4, reason: 'Ordinary return', reference: 'R' },
          manager,
        )
      ).status,
    ).toBe(422);
    await amendmentDocument(a.id, 'מכתב ביטול מהמוטב', operator);
    expect((await amendmentAction(a.id, 'submit', operator)).status).toBe(200);
    const finance = {
      feeMinor: p.feeMinor,
      additionalDocumentFeeMinor: 0,
      paidBeforeMinor: p.totalMinor,
    };
    expect((await amendmentAction(a.id, 'approve', manager, finance)).status).toBe(422);
    expect(
      (await amendmentAction(a.id, 'approve', manager, { ...finance, liabilityEnded: true }))
        .status,
    ).toBe(200);
    const approved = db.prepare('SELECT status FROM guarantee_amendments WHERE id=?').get(a.id);
    if (approved?.status === 'payment')
      expect(
        (await amendmentAction(a.id, 'settle', manager, { settlementKind: 'credit' })).status,
      ).toBe(200);
    expect((await amendmentAction(a.id, 'apply', operator)).status).toBe(200);
    expect(db.prepare('SELECT status,releasedAt FROM requests WHERE id=?').get(id)?.status).toBe(
      'returned',
    );
    expect(
      db.prepare('SELECT activeMinor FROM facility_balances WHERE id=?').get('f')?.activeMinor,
    ).toBe(0);
    expect(db.prepare('SELECT COUNT(*) n FROM release_authorizations').get()?.n).toBe(0);
  });
  it('calculates a physical-return refund and preserves customer credit through offset and cancellation', async () => {
    const operator = await login('operator'),
      approver = await login('approver'),
      manager = await login('manager');
    const source = await issuedFixture(operator, approver);
    const a = await startAmendment(source, operator, 100000, 'earlyReturn');
    expect((await amendmentAction(a.id, 'submit', operator)).status).toBe(200);
    const totals = db
      .prepare("SELECT json_extract(pricing,'$.totalMinor') paid FROM requests WHERE id=?")
      .get(source)!;
    const decision = await amendmentAction(a.id, 'approve', manager, {
      liabilityEnded: true,
      returnOn: today(),
      physicalReturned: true,
      physicalReturnedOn: today(),
      physicalReturnReference: 'Original returned',
      paidBeforeMinor: totals.paid,
    });
    expect(decision.status, await decision.clone().text()).toBe(200);
    expect(
      (await amendmentAction(a.id, 'settle', manager, { settlementKind: 'credit' })).status,
    ).toBe(200);
    expect((await amendmentAction(a.id, 'apply', operator)).status).toBe(200);
    const getCredit = async (id: string) =>
      (await (
        await request('/guarantees/' + id + '/customer-credit', undefined, manager)
      ).json()) as { balanceMinor: number; appliedMinor: number };
    const { balanceMinor } = await getCredit(source);
    expect(balanceMinor).toBeGreaterThan(100);
    const next = await request('/guarantees', input, operator);
    expect(next.status).toBe(201);
    const { id } = (await next.json()) as { id: string };
    expect(
      (
        await request(
          '/guarantees/' + id + '/actions',
          { action: 'approve', version: 1, reason: 'Verified' },
          approver,
        )
      ).status,
    ).toBe(200);
    const offset = await request(
      '/guarantees/' + id + '/customer-credit',
      {
        version: 2,
        amountMinor: 100,
        reference: 'Credit applied to next guarantee',
      },
      manager,
    );
    expect(offset.status, await offset.clone().text()).toBe(201);
    expect(await getCredit(id)).toEqual({ balanceMinor: balanceMinor - 100, appliedMinor: 100 });
    expect(
      (
        await request(
          '/guarantees/' + id + '/actions',
          { action: 'cancel', version: 3, reason: 'Customer cancellation' },
          manager,
        )
      ).status,
    ).toBe(200);
    expect(await getCredit(id)).toEqual({ balanceMinor, appliedMinor: 0 });
  }, 20000);
  it('rejects stale source versions and replacement signed documents and frees reservation on cancellation', async () => {
    const operator = await login('operator'),
      approver = await login('approver'),
      manager = await login('manager');
    const id = await issuedFixture(operator, approver),
      p = JSON.parse(
        String(db.prepare('SELECT pricing FROM requests WHERE id=?').get(id)?.pricing),
      ),
      a = await startAmendment(id, operator);
    await amendmentApprovalDocuments(a.id, operator);
    expect((await amendmentAction(a.id, 'submit', operator)).status).toBe(200);
    expect(
      (
        await amendmentAction(a.id, 'approve', manager, {
          feeMinor: p.feeMinor,
          additionalDocumentFeeMinor: 0,
          minimumFeeMinor: 100,
          paidBeforeMinor: p.totalMinor,
        })
      ).status,
    ).toBe(200);
    await amendmentFinalDocuments(a.id, operator);
    await amendmentDocument(a.id, 'טופס בקשת שינוי חתום', operator, 2);
    expect((await amendmentAction(a.id, 'apply', operator)).status).toBe(422);
    db.prepare('UPDATE requests SET version=version+1 WHERE id=?').run(id);
    expect((await amendmentAction(a.id, 'apply', operator)).status).toBe(409);
    expect((await amendmentAction(a.id, 'cancel', operator)).status).toBe(200);
    expect(
      db.prepare('SELECT reservedMinor FROM facility_balances WHERE id=?').get('f')?.reservedMinor,
    ).toBe(0);
  });
  it('generates private Word files from saved pricing, records immutable snapshots and rejects missing or stale document data', async () => {
    const admin = await login('admin'),
      viewer = await login('viewer');
    db.exec("UPDATE facilities SET minFeeMinor=200000 WHERE id='f'");
    const { id } = (await (await request('/guarantees', input, admin)).json()) as { id: string };
    const generate = { kind: 'fees', version: 1, profileVersion: 0 };
    expect(
      (await request('/guarantees/' + id + '/generate-document', generate, viewer)).status,
    ).toBe(403);
    expect(
      (
        await request(
          '/guarantees/' + id + '/generate-document',
          { ...generate, kind: 'draft' },
          admin,
        )
      ).status,
    ).toBe(422);
    expect(
      (
        await request(
          '/guarantees/' + id + '/generate-document',
          { ...generate, profileVersion: 1 },
          admin,
        )
      ).status,
    ).toBe(409);
    const generated = await request('/guarantees/' + id + '/generate-document', generate, admin);
    expect(generated.status, await generated.clone().text()).toBe(201);
    const doc = (await generated.json()) as { id: string; url: string };
    expect((await request(doc.url.replace('/api', ''))).status).toBe(401);
    const download = await request(doc.url.replace('/api', ''), undefined, admin);
    expect(download.headers.get('content-type')).toContain(DOCX_MIME);
    const zip = await JSZip.loadAsync(await download.arrayBuffer());
    const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml).toContain('2,001');
    expect(xml).not.toContain('{{');
    expect(() =>
      db.prepare("UPDATE document_files SET sha256='changed' WHERE documentId=?").run(doc.id),
    ).toThrow('IMMUTABLE_AUDIT');
    const info = await request('/guarantees/' + id + '/document-workflow', undefined, admin);
    expect(info.status, await info.clone().text()).toBe(200);
    expect(((await info.json()) as { required: boolean }).required).toBe(true);
  });
  it('requires all current signed customer documents before issue, with assignment controlled by managers', async () => {
    const admin = await login('admin'),
      operator = await login('operator');
    const { id } = (await (await request('/guarantees', input, admin)).json()) as { id: string };
    const data = {
      ...emptyDocumentData(),
      purpose: 'Contract performance',
      wording: 'Customer wording',
      contractAmountMinor: 500000,
      contractEndsOn: input.endsOn,
      assignmentRequired: true,
      assignmentReason: 'Customer agreement requires assignment',
      debtorName: 'Contract payer',
      contractAmountWords: 'Five thousand',
    };
    const body = { version: 0, requestVersion: 1, data, reason: 'Document details' };
    expect((await request('/guarantees/' + id + '/document-data', body, operator)).status).toBe(
      403,
    );
    expect((await request('/guarantees/' + id + '/document-data', body, admin)).status).toBe(422);
    expect(
      (
        await request(
          '/facilities/f/collateral',
          {
            kind: 'המחאת זכות',
            description: 'Assignment',
            amountMinor: 0,
            percentageBps: 0,
            expiresOn: '2099-01-01',
            url: '',
            notes: '',
            reason: 'Agreed collateral',
          },
          admin,
        )
      ).status,
    ).toBe(201);
    expect((await request('/guarantees/' + id + '/document-data', body, admin)).status).toBe(200);
    expect((await request('/guarantees/' + id + '/document-data', body, admin)).status).toBe(409);
    for (const [action, version] of [
      ['approve', 1],
      ['payment', 2],
    ] as const)
      expect(
        (
          await request(
            '/guarantees/' + id + '/actions',
            { action, version, reason: 'Checked' },
            admin,
          )
        ).status,
      ).toBe(200);
    await prepareExternalIssuance(id, admin, admin);
    expect(
      (
        await request(
          '/guarantees/' + id + '/actions',
          { action: 'issue', version: 3, reason: 'Issue' },
          admin,
        )
      ).status,
    ).toBe(422);
    const assignment = (await (
      await request(
        '/guarantees/' + id + '/generate-document',
        { kind: 'assignment', version: 3, profileVersion: 1 },
        admin,
      )
    ).json()) as { id: string };
    const doc = await request(
      '/documents/upload',
      {
        entityId: id,
        entityType: 'guarantee',
        name: 'Signed assignment',
        kind: 'המחאת זכות חתומה',
        version: 1,
        mime: 'application/pdf',
        base64: Buffer.from('%PDF-1.7\nTest fixture').toString('base64'),
      },
      admin,
    );
    expect(doc.status, await doc.clone().text()).toBe(201);
    const signed = (await doc.json()) as { id: string };
    const signature = {
      kind: 'assignment',
      version: 3,
      sourceId: assignment.id,
      documentId: signed.id,
      signerName: 'Customer',
      signedOn: today(),
      verified: true,
      reason: 'Original signed copy checked',
    };
    expect(
      (
        await request(
          '/guarantees/' + id + '/customer-signature',
          { ...signature, verified: false },
          admin,
        )
      ).status,
    ).toBe(422);
    expect(
      (await request('/guarantees/' + id + '/customer-signature', signature, admin)).status,
    ).toBe(201);
    expect(
      (
        await request(
          '/guarantees/' + id + '/actions',
          { action: 'issue', version: 3, reason: 'Issue' },
          admin,
        )
      ).status,
    ).toBe(200);
  });
  it('retains wording approval until a new draft even if changes require a fresh customer signature', async () => {
    const admin = await login('admin');
    const { id } = (await (await request('/guarantees', input, admin)).json()) as { id: string };
    const data = {
      ...emptyDocumentData(),
      purpose: 'Original purpose',
      wording: 'Customer wording',
      contractAmountMinor: 100000,
      contractEndsOn: input.endsOn,
    };
    expect(
      (
        await request(
          '/guarantees/' + id + '/document-data',
          { version: 0, requestVersion: 1, data, reason: 'Original data' },
          admin,
        )
      ).status,
    ).toBe(200);
    const generated = (await (
      await request(
        '/guarantees/' + id + '/generate-document',
        { kind: 'draft', version: 1, profileVersion: 1 },
        admin,
      )
    ).json()) as { id: string };
    const linked = (await (
      await request(
        '/documents',
        {
          entityId: id,
          entityType: 'guarantee',
          name: 'Signed customer wording',
          kind: 'אישור נוסח חתום',
          url: 'https://example.test/signed',
          version: 1,
        },
        admin,
      )
    ).json()) as { id: string };
    const signature = {
      kind: 'draft',
      version: 1,
      sourceId: generated.id,
      documentId: linked.id,
      signerName: 'Customer',
      signedOn: today(),
      verified: true,
      reason: 'Checked signed draft',
    };
    expect(
      (await request('/guarantees/' + id + '/customer-signature', signature, admin)).status,
    ).toBe(201);
    const review = {
      documentId: generated.id,
      version: 1,
      decision: 'approved',
      reference: 'Reviewed',
      reason: 'Business review',
    };
    expect((await request('/guarantees/' + id + '/wording-review', review, admin)).status).toBe(
      201,
    );
    expect(
      (
        await request(
          '/guarantees/' + id + '/document-data',
          {
            version: 1,
            requestVersion: 1,
            data: { ...data, legacyNumber: 'B-10' },
            reason: 'Tracking number',
          },
          admin,
        )
      ).status,
    ).toBe(200);
    expect(
      db.prepare('SELECT wordingApproved FROM issuance_readiness WHERE requestId=?').get(id)
        ?.wordingApproved,
    ).toBe(1);
    expect(
      db
        .prepare(
          "SELECT COUNT(*) n FROM current_customer_signatures WHERE requestId=? AND kind='draft'",
        )
        .get(id)?.n,
    ).toBe(1);
    expect(
      (
        await request(
          '/guarantees/' + id + '/document-data',
          {
            version: 2,
            requestVersion: 1,
            data: { ...data, purpose: 'Changed legal purpose' },
            reason: 'Customer changed terms',
          },
          admin,
        )
      ).status,
    ).toBe(200);
    expect(
      db.prepare('SELECT wordingApproved FROM issuance_readiness WHERE requestId=?').get(id)
        ?.wordingApproved,
    ).toBe(1);
    expect(
      db
        .prepare(
          "SELECT COUNT(*) n FROM current_customer_signatures WHERE requestId=? AND kind='draft'",
        )
        .get(id)?.n,
    ).toBe(0);
    const freshCopy = (await (
      await request(
        '/documents',
        {
          entityId: id,
          entityType: 'guarantee',
          name: 'New signed copy',
          kind: 'אישור נוסח חתום',
          url: 'https://example.test/new-signed',
          version: 2,
        },
        admin,
      )
    ).json()) as { id: string };
    expect(
      (
        await request(
          '/guarantees/' + id + '/customer-signature',
          { ...signature, documentId: freshCopy.id },
          admin,
        )
      ).status,
    ).toBe(422);
    expect(
      (
        await request(
          '/guarantees/' + id + '/customer-signature',
          { ...signature, documentId: generated.id },
          admin,
        )
      ).status,
    ).toBe(422);
  });
  it('exports 31 tracking columns with actual filtered rows and leaves unknown values blank', async () => {
    const admin = await login('admin'),
      viewer = await login('viewer');
    db.exec("INSERT INTO fronters(id,name) VALUES('front','Partner bank')");
    const { id } = (await (
      await request('/guarantees', { ...input, fronterId: 'front' }, admin)
    ).json()) as { id: string };
    // Historic rows predate the explicit owner field; their facility still identifies the owner.
    db.prepare('UPDATE requests SET ownerId=NULL WHERE id=?').run(id);
    const data = {
      ...emptyDocumentData(),
      legacyNumber: 'B-100',
      collateralValueMinor: 50000,
      fronterCostBps: 200,
      realizationBps: 1250,
      insuranceFlag: 1 as const,
      extensionDeadline: input.endsOn,
    };
    expect(
      (
        await request(
          '/guarantees/' + id + '/document-data',
          { version: 0, requestVersion: 1, data, reason: 'Tracking fields' },
          admin,
        )
      ).status,
    ).toBe(200);
    const response = await request('/tracking-export?status=approval', undefined, admin);
    expect(response.status, await response.clone().text()).toBe(200);
    const result = (await response.json()) as { rows: (string | number | null)[][] };
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toHaveLength(31);
    expect(result.rows[0][1]).toBe('B-100');
    expect(result.rows[0][13]).toBe(input.endsOn);
    expect(result.rows[0][26]).toBe(0.02);
    expect(result.rows[0][28]).toBe(0.125);
    expect(result.rows[0][29]).toBe(500);
    expect(result.rows[0][30]).toBe(1);
    expect(result.rows[0][7]).toBeNull();
    expect(result.rows[0][16]).toBe(0);
    expect((await request('/tracking-export', undefined, viewer)).status).toBe(403);
    expect(
      (
        (await (await request('/tracking-export?status=active', undefined, admin)).json()) as {
          rows: unknown[];
        }
      ).rows,
    ).toEqual([]);
    expect(
      (
        await request(
          '/documents/upload',
          {
            entityId: id,
            entityType: 'guarantee',
            name: 'Invalid file',
            kind: 'נוסח לקוח',
            version: 1,
            mime: DOCX_MIME,
            base64: Buffer.from('not a zip').toString('base64'),
          },
          admin,
        )
      ).status,
    ).toBe(422);
  });
  it.each([false, true])(
    'requires final evidence only for a linked fronter (%s)',
    async (hasFronter) => {
      const operator = await login('operator');
      const approver = await login('approver');
      if (hasFronter) db.exec("INSERT INTO fronters(id,name) VALUES('front','Partner bank')");
      const created = await request(
        '/guarantees',
        { ...input, fronterId: hasFronter ? 'front' : null },
        operator,
      );
      expect(created.status).toBe(201);
      const { id } = (await created.json()) as { id: string };
      const action = (action: string, version: number, cookie: string) =>
        request(`/guarantees/${id}/actions`, { action, version, reason: 'Workflow test' }, cookie);
      expect((await action('approve', 1, approver)).status).toBe(200);
      expect((await action('payment', 2, operator)).status).toBe(200);
      expect((await action('issue', 3, operator)).status).toBe(422);
      const { reviewId, doc } = await prepareIssuanceApproval(id, operator, approver);
      const { workflow } = (await (
        await request(`/guarantees/${id}`, undefined, operator)
      ).json()) as {
        workflow: import('../shared/workflow-checklist').WorkflowChecklist;
      };
      expect(workflow.readyToIssue).toBe(!hasFronter);
      expect(workflow.readyForNumber).toBe(true);
      expect(workflow.items.find((item) => item.id === 'evidence')).toMatchObject({
        optional: !hasFronter,
        done: false,
      });
      expect((await issuanceAlerts(env.DB, today())).some((alert) => alert.entityId === id)).toBe(
        hasFronter,
      );
      const reserve = () => request(`/guarantees/${id}/reserve-number`, { version: 3 }, operator);
      const reservation = await reserve();
      expect(reservation.status, await reservation.clone().text()).toBe(200);
      const reserved = (await reservation.json()) as { number: string };
      expect(await (await reserve()).json()).toEqual(reserved);
      expect(reserved.number).toMatch(/^BG-/);
      expect(db.prepare('SELECT number FROM guarantees WHERE requestId=?').get(id)).toBeUndefined();
      expect(db.prepare('SELECT status FROM requests WHERE id=?').get(id)?.status).toBe('ready');
      const print = await request(`/guarantees/${id}/signer-checklist`, undefined, operator);
      expect(await print.text()).toContain(reserved.number);
      if (hasFronter) {
        expect((await action('issue', 3, operator)).status).toBe(422);
        expect(() => db.prepare("UPDATE requests SET status='active' WHERE id=?").run(id)).toThrow(
          'ISSUANCE_DOCUMENTS_REQUIRED',
        );
        const documentId = await doc('ערבות סופית');
        const proof = await request(
          `/guarantees/${id}/issuance-evidence`,
          {
            version: 3,
            reviewId,
            documentId,
            reference: 'FINAL',
            reason: 'Verified final',
            verified: true,
          },
          operator,
        );
        expect(proof.status).toBe(201);
      } else {
        await doc('נספח עמלות');
        expect(
          db
            .prepare(
              "SELECT COUNT(*) n FROM current_customer_signatures WHERE requestId=? AND kind='fees'",
            )
            .get(id)?.n,
        ).toBe(0);
      }
      expect((await action('issue', 3, operator)).status).toBe(200);
      expect(db.prepare('SELECT status FROM requests WHERE id=?').get(id)?.status).toBe('active');
      expect(db.prepare('SELECT number FROM guarantees WHERE requestId=?').get(id)?.number).toBe(
        reserved.number,
      );
    },
  );
  it('requires independent wording review and preserves verified issuance after a filing reference change', async () => {
    const operator = await login('operator'),
      approver = await login('approver'),
      admin = await login('admin');
    const { id } = (await (await request('/guarantees', input, operator)).json()) as { id: string };
    for (const [action, version, cookie] of [
      ['approve', 1, approver],
      ['payment', 2, operator],
    ] as const)
      expect(
        (
          await request(
            `/guarantees/${id}/actions`,
            { action, version, reason: 'Workflow test', reference: 'PAY-1' },
            cookie,
          )
        ).status,
      ).toBe(200);
    expect(() => db.prepare("UPDATE requests SET status='active' WHERE id=?").run(id)).toThrow(
      'ISSUANCE_DOCUMENTS_REQUIRED',
    );
    const evidence = await prepareExternalIssuance(id, operator, approver);
    expect((await issuanceAlerts(env.DB, today())).filter((a) => a.entityId === id)).toHaveLength(
      0,
    );
    const review = {
      version: 3,
      documentId: evidence.draftId,
      decision: 'approved',
      reference: 'REV-2',
      reason: 'Independent review',
    };
    expect(
      (await request(`/guarantees/${id}/wording-review`, { ...review, version: 2 }, admin)).status,
    ).toBe(409);
    expect((await request(`/guarantees/${id}/wording-review`, review, operator)).status).toBe(403);
    expect(
      (await request(`/guarantees/${id}/wording-review`, { ...review, version: 2 }, approver))
        .status,
    ).toBe(409);
    expect(() =>
      db
        .prepare("UPDATE requests SET status='active',principalMinor=principalMinor+1 WHERE id=?")
        .run(id),
    ).toThrow('ISSUANCE_DOCUMENTS_REQUIRED');
    db.prepare("UPDATE requests SET contractNumber='CHANGED' WHERE id=?").run(id);
    expect((await issuanceAlerts(env.DB, today())).find((a) => a.entityId === id)).toBeUndefined();
    expect(
      db.prepare('SELECT wordingApproved FROM issuance_readiness WHERE requestId=?').get(id)
        ?.wordingApproved,
    ).toBe(1);
    expect(
      (
        await request(
          `/guarantees/${id}/actions`,
          { action: 'issue', version: 3, reason: 'External issue', reference: 'ISS-1' },
          operator,
        )
      ).status,
    ).toBe(200);
    expect(() =>
      db
        .prepare("UPDATE wording_reviews SET decision='rejected' WHERE id=?")
        .run(evidence.reviewId),
    ).toThrow('IMMUTABLE_AUDIT');
    expect(() => db.prepare('DELETE FROM issuance_evidence WHERE requestId=?').run(id)).toThrow(
      'IMMUTABLE_AUDIT',
    );
    expect(db.prepare('SELECT COUNT(*) n FROM guarantees WHERE requestId=?').get(id)?.n).toBe(1);
  });
  it('invalidates approval for a newer draft, rejects self review and verifies the signed document belongs to this guarantee', async () => {
    const operator = await login('operator'),
      approver = await login('approver'),
      manager = await login('manager');
    const { id } = (await (await request('/guarantees', input, operator)).json()) as { id: string };
    for (const [action, version, cookie] of [
      ['approve', 1, approver],
      ['payment', 2, operator],
    ] as const)
      expect(
        (
          await request(
            `/guarantees/${id}/actions`,
            { action, version, reason: 'Workflow test', reference: 'PAY-1' },
            cookie,
          )
        ).status,
      ).toBe(200);
    const previous = await prepareExternalIssuance(id, operator, approver);
    const draft = await request(
      '/documents',
      {
        entityId: id,
        entityType: 'guarantee',
        kind: 'נוסח ערבות',
        name: 'נוסח ערבות',
        version: 2,
        url: 'https://example.test/draft2',
        notes: '',
      },
      approver,
    );
    const { id: documentId } = (await draft.json()) as { id: string };
    expect(
      db.prepare('SELECT wordingApproved FROM issuance_readiness WHERE requestId=?').get(id)
        ?.wordingApproved,
    ).toBe(0);
    const review = {
      version: 3,
      documentId,
      decision: 'approved',
      reference: 'REV-2',
      reason: 'Checked draft two',
    };
    expect((await request(`/guarantees/${id}/wording-review`, review, approver)).status).toBe(403);
    expect(
      (
        await request(
          `/guarantees/${id}/wording-review`,
          { ...review, documentId: previous.draftId },
          manager,
        )
      ).status,
    ).toBe(422);
    expect(
      (
        await request(
          `/guarantees/${id}/wording-review`,
          { ...review, decision: 'rejected' },
          manager,
        )
      ).status,
    ).toBe(201);
    expect(
      db.prepare('SELECT wordingApproved FROM issuance_readiness WHERE requestId=?').get(id)
        ?.wordingApproved,
    ).toBe(0);
    const approved = await request(`/guarantees/${id}/wording-review`, review, manager);
    const { id: reviewId } = (await approved.json()) as { id: string };
    const proof = {
      version: 3,
      reviewId,
      documentId: previous.signedId,
      verified: true,
      reference: 'SIG-2',
      reason: 'Signed final checked',
    };
    expect(
      (
        await request(
          `/guarantees/${id}/issuance-evidence`,
          { ...proof, verified: false },
          operator,
        )
      ).status,
    ).toBe(422);
    expect(
      (await request(`/guarantees/${id}/issuance-evidence`, { ...proof, documentId }, operator))
        .status,
    ).toBe(422);
    expect(
      (
        await request(
          `/guarantees/${id}/issuance-evidence`,
          { ...proof, reviewId: previous.reviewId },
          operator,
        )
      ).status,
    ).toBe(422);
    const other = (await (await request('/guarantees', input, operator)).json()) as { id: string };
    const foreignDoc = (await (
      await request(
        '/documents',
        {
          entityType: 'guarantee',
          entityId: other.id,
          kind: 'ערבות סופית',
          name: 'Other final',
          version: 1,
          url: 'https://example.test/other',
          notes: '',
        },
        operator,
      )
    ).json()) as { id: string };
    expect(
      (
        await request(
          `/guarantees/${id}/issuance-evidence`,
          { ...proof, documentId: foreignDoc.id },
          operator,
        )
      ).status,
    ).toBe(422);
    db.exec(
      "CREATE TRIGGER fail_evidence_audit BEFORE INSERT ON events WHEN NEW.action='אימות מסמך חתום חיצוני' BEGIN SELECT RAISE(ABORT,'TEST_AUDIT_FAILURE'); END",
    );
    expect((await request(`/guarantees/${id}/issuance-evidence`, proof, operator)).status).toBe(
      500,
    );
    expect(
      db.prepare('SELECT COUNT(*) n FROM issuance_evidence WHERE reviewId=?').get(reviewId)?.n,
    ).toBe(0);
    db.exec('DROP TRIGGER fail_evidence_audit');
    expect((await request(`/guarantees/${id}/issuance-evidence`, proof, operator)).status).toBe(
      201,
    );
    const finalVersion = (await (
      await request(
        '/documents',
        {
          entityType: 'guarantee',
          entityId: id,
          kind: 'ערבות סופית',
          name: 'ערבות סופית',
          version: 2,
          url: 'https://example.test/final2',
          notes: 'Replacement signed file',
        },
        operator,
      )
    ).json()) as { id: string };
    expect(
      db.prepare('SELECT evidenceId FROM issuance_readiness WHERE requestId=?').get(id)?.evidenceId,
    ).toBeNull();
    expect((await request(`/guarantees/${id}/issuance-evidence`, proof, operator)).status).toBe(
      422,
    );
    expect(
      (
        await request(
          `/guarantees/${id}/issuance-evidence`,
          { ...proof, documentId: finalVersion.id },
          operator,
        )
      ).status,
    ).toBe(201);
    const signedDraft = (await (
      await request(
        '/documents',
        {
          entityType: 'guarantee',
          entityId: id,
          name: 'Signed draft 2',
          kind: 'אישור נוסח חתום',
          version: 1,
          url: 'https://example.test/signed-draft-2',
        },
        operator,
      )
    ).json()) as { id: string };
    expect(
      (
        await request(
          '/guarantees/' + id + '/customer-signature',
          {
            kind: 'draft',
            version: 3,
            sourceId: documentId,
            documentId: signedDraft.id,
            signerName: 'Customer',
            signedOn: today(),
            verified: true,
            reason: 'Replacement wording signed',
          },
          operator,
        )
      ).status,
    ).toBe(201);
    expect(
      (
        await request(
          `/guarantees/${id}/actions`,
          { action: 'issue', version: 3, reason: 'External issue', reference: 'ISS-2' },
          operator,
        )
      ).status,
    ).toBe(200);
  });
  const agentInput = {
    name: 'Test referral partner',
    registration: 'PARTNER-TEST',
    email: '',
    phone: '',
    agreementUrl: 'https://example.test/agreement',
    startsOn: '2020-01-01',
    endsOn: '',
    initialRateBps: 700,
    renewalRateBps: 350,
    renewalMonths: 24,
    notes: '',
    active: true,
  };
  const referralInput = {
    kind: 'initial',
    referredOn: '2026-10-04',
    consentReference: 'Customer written consent',
    recognitionReference: 'Recognition of introduced client',
  };
  async function issueForAgent(operator: string, approver: string) {
    const created = await request('/guarantees', input, operator);
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    for (const [action, version, cookie] of [
      ['approve', 1, approver],
      ['payment', 2, operator],
      ['issue', 3, operator],
    ] as const) {
      if (action === 'issue') await prepareExternalIssuance(id, operator, approver);
      const response = await request(
        `/guarantees/${id}/actions`,
        { action, version, reason: 'Agent test lifecycle', reference: 'PAYMENT-TEST' },
        cookie,
      );
      expect(response.status).toBe(200);
    }
    return id;
  }
  it('filters period settlement results by agent and uses the agreed basis and method', async () => {
    const admin = await login('admin');
    const created = await request(
      '/agents',
      {
        ...agentInput,
        initialRateBps: 1000,
        settlementMethod: 'quarterFull',
        settlementBasis: 'principal',
      },
      admin,
    );
    expect(created.status).toBe(201);
    const { id: agentId } = (await created.json()) as { id: string };
    const id = await issueForAgent(admin, admin);
    const referral = await request(
      '/guarantees/' + id + '/referrals',
      {
        ...referralInput,
        referredOn: today(),
        agentId,
      },
      admin,
    );
    expect(referral.status, await referral.clone().text()).toBe(201);
    const { id: referralId } = (await referral.json()) as { id: string };
    const approval = await request(
      '/referrals/' + referralId + '/review',
      {
        version: 1,
        decision: 'approved',
        reason: 'Agreed commission',
      },
      admin,
    );
    expect(approval.status, await approval.clone().text()).toBe(200);
    const reportUrl = '/agent-settlements?method=quarterFull&month=' + today().slice(0, 7);
    const agentReportUrl = reportUrl + '&agentId=' + agentId;
    const report = await request(agentReportUrl, undefined, admin);
    expect(report.status, await report.clone().text()).toBe(200);
    const expected = {
      total: 1,
      periodMinor: 10000,
      items: [{ requestId: id, basis: 'principal' }],
    };
    expect(await report.json()).toMatchObject(expected);
    const manager = await login('manager');
    const exported = await request(agentReportUrl + '&page=2&export=true', undefined, manager);
    expect(exported.status, await exported.clone().text()).toBe(200);
    expect(await exported.json()).toMatchObject(expected);
    const empty = await request(reportUrl + '&agentId=other-agent', undefined, admin);
    expect(await empty.json()).toMatchObject({ total: 0, items: [] });
    const emptyExport = await request(
      reportUrl + '&agentId=other-agent&export=true',
      undefined,
      manager,
    );
    expect(emptyExport.status, await emptyExport.clone().text()).toBe(200);
    expect(await emptyExport.json()).toMatchObject({ total: 0, items: [] });
  }, 20000);
  it('allows administrators to manage indexation, approve their own records, issue and release guarantees and approve agent payments', async () => {
    const admin = await login('admin');
    const id = await issueForAgent(admin, admin);
    expect(
      (
        await request(
          `/guarantees/${id}/indexation`,
          {
            version: 4,
            reason: 'Administrator selected indexation',
            components: [{ weightBps: 10000, baseValueId: null }],
          },
          admin,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await request(
          `/guarantees/${id}/indexation`,
          {
            version: 5,
            reason: 'Invalid weights still rejected',
            components: [{ weightBps: 9000, baseValueId: null }],
          },
          admin,
        )
      ).status,
    ).toBe(422);
    const { id: agentId } = (await (await request('/agents', agentInput, admin)).json()) as {
      id: string;
    };
    const { id: referralId } = (await (
      await request(`/guarantees/${id}/referrals`, { ...referralInput, agentId }, admin)
    ).json()) as { id: string };
    expect(
      (
        await request(
          `/referrals/${referralId}/review`,
          { version: 1, decision: 'approved', reason: 'Administrator reviewed own referral' },
          admin,
        )
      ).status,
    ).toBe(200);
    const posted = await request(
      `/referrals/${referralId}/collections`,
      {
        collectedOn: today(),
        reference: 'ADMIN-COLLECTION',
        baseMinor: 10000,
        vatBps: 1800,
        reason: 'Collected fee',
        guaranteeFeeOnly: true,
      },
      admin,
    );
    expect(posted.status).toBe(201);
    const { id: entryId } = (await posted.json()) as { id: string };
    expect(
      (
        await request(
          `/commissions/${entryId}/payment`,
          {
            paidOn: today(),
            paymentReference: 'ADMIN-PAYMENT',
            invoiceUrl: 'https://example.test/invoice',
            taxCertificateUrl: 'https://example.test/tax',
            reason: 'Administrator payment record',
          },
          admin,
        )
      ).status,
    ).toBe(200);
    const yesterday = new Date(Date.parse(today()) - 86400000).toISOString().slice(0, 10);
    db.prepare(
      "UPDATE requests SET startsOn='2020-01-01',endsOn=?,releaseOn=?,claimDays=0 WHERE id=?",
    ).run(yesterday, yesterday, id);
    expect(
      (
        await request(
          `/guarantees/${id}/actions`,
          {
            action: 'return',
            version: 5,
            reference: 'ADMIN-RELEASE',
            reason: 'Administrator release evidence',
          },
          admin,
        )
      ).status,
    ).toBe(200);
    expect(
      db.prepare('SELECT actor FROM release_authorizations WHERE requestId=?').get(id)?.actor,
    ).toBe('admin');
    expect(
      db.prepare('SELECT COUNT(*) n FROM events WHERE actor=?').get('admin')?.n,
    ).toBeGreaterThan(0);
  });
  it('snapshots agent terms, requires independent approval and blocks duplicate receipts and payments', async () => {
    const operator = await login('operator'),
      manager = await login('manager'),
      approver = await login('approver'),
      viewer = await login('viewer');
    expect((await request('/agents', agentInput, operator)).status).toBe(403);
    const created = await request('/agents', agentInput, manager);
    expect(created.status).toBe(201);
    const agentId = ((await created.json()) as { id: string }).id;
    const id = await issueForAgent(operator, approver);
    const referral = await request(
      `/guarantees/${id}/referrals`,
      { ...referralInput, agentId },
      operator,
    );
    expect(referral.status).toBe(201);
    const referralId = ((await referral.json()) as { id: string }).id;
    expect(
      (await request(`/guarantees/${id}/referrals`, { ...referralInput, agentId }, operator))
        .status,
    ).toBe(409);
    const collection = {
      collectedOn: '2026-10-05',
      reference: 'RCPT-001',
      baseMinor: 2000000,
      vatBps: 1800,
      reason: 'Collected guarantee fee only',
      guaranteeFeeOnly: true,
    };
    expect(
      (await request(`/referrals/${referralId}/collections`, collection, operator)).status,
    ).toBe(422);
    expect(
      (
        await request(
          `/referrals/${referralId}/review`,
          { version: 1, decision: 'approved', reason: 'Verified written referral' },
          manager,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await request(
          `/agents/${agentId}`,
          { ...agentInput, initialRateBps: 900, version: 1, reason: 'New agreement terms' },
          manager,
        )
      ).status,
    ).toBe(200);
    expect((await request(`/referrals/${referralId}/collections`, collection, viewer)).status).toBe(
      403,
    );
    const posted = await request(`/referrals/${referralId}/collections`, collection, operator);
    expect(posted.status).toBe(201);
    const entryId = ((await posted.json()) as { id: string }).id;
    const entry = db.prepare('SELECT * FROM agent_commissions WHERE id=?').get(entryId)!;
    expect(entry.rateBps).toBe(700);
    expect(entry.commissionMinor).toBe(140000);
    expect(entry.totalMinor).toBe(165200);
    expect(entry.dueOn).toBe('2027-01-30');
    expect(
      (await request(`/referrals/${referralId}/collections`, collection, operator)).status,
    ).toBe(409);
    const payment = {
      paidOn: '2026-10-05',
      paymentReference: 'TRANSFER-001',
      invoiceUrl: 'https://example.test/invoice',
      taxCertificateUrl: 'https://example.test/tax',
      reason: 'Documents checked',
    };
    expect((await request(`/commissions/${entryId}/payment`, payment, operator)).status).toBe(403);
    expect((await request(`/commissions/${entryId}/payment`, payment, manager)).status).toBe(200);
    expect((await request(`/commissions/${entryId}/payment`, payment, manager)).status).toBe(409);
    const report = (await (
      await request('/commissions?quarter=2026-Q4', undefined, viewer)
    ).json()) as { summary: { unpaidMinor: number; total: number } };
    expect(report.summary).toMatchObject({ unpaidMinor: 0, total: 1 });
    expect(() =>
      db.prepare('UPDATE agent_commissions SET baseMinor=1 WHERE id=?').run(entryId),
    ).toThrow('IMMUTABLE');
    expect(() => db.prepare('DELETE FROM agent_payments WHERE entryId=?').run(entryId)).toThrow(
      'RETENTION',
    );
  }, 30000);
  it('requires another approver and refunds cumulative rounded cents without exceeding the original receipt', async () => {
    const manager = await login('manager'),
      approver = await login('approver');
    const { id: agentId } = (await (await request('/agents', agentInput, manager)).json()) as {
      id: string;
    };
    const id = await issueForAgent(manager, approver);
    const { id: referralId } = (await (
      await request(`/guarantees/${id}/referrals`, { ...referralInput, agentId }, manager)
    ).json()) as { id: string };
    const review = { version: 1, decision: 'approved', reason: 'Reviewed agreement' };
    expect((await request(`/referrals/${referralId}/review`, review, manager)).status).toBe(403);
    expect((await request(`/referrals/${referralId}/review`, review, approver)).status).toBe(200);
    const collection = {
      collectedOn: '2026-10-05',
      reference: 'SMALL-001',
      baseMinor: 17,
      vatBps: 1800,
      reason: 'Rounding test',
      guaranteeFeeOnly: true,
    };
    const { id: originalEntryId } = (await (
      await request(`/referrals/${referralId}/collections`, collection, manager)
    ).json()) as { id: string };
    const pay = {
      paidOn: '2026-10-05',
      paymentReference: 'SAME-USER',
      invoiceUrl: 'https://example.test/invoice',
      taxCertificateUrl: 'https://example.test/tax',
      reason: 'Separation check',
    };
    expect((await request(`/commissions/${originalEntryId}/payment`, pay, manager)).status).toBe(
      403,
    );
    for (const [reference, baseMinor] of [
      ['REFUND-1', 8],
      ['REFUND-2', 9],
    ] as const) {
      expect(
        (
          await request(
            `/referrals/${referralId}/collections`,
            { ...collection, reference, baseMinor, originalEntryId },
            manager,
          )
        ).status,
      ).toBe(201);
    }
    expect(
      db
        .prepare(
          'SELECT SUM(baseMinor) base,SUM(commissionMinor) commission,SUM(vatMinor) vat FROM agent_commissions',
        )
        .get(),
    ).toMatchObject({ base: 0, commission: 0, vat: 0 });
    expect(
      (
        await request(
          `/referrals/${referralId}/collections`,
          { ...collection, reference: 'TOO-MUCH', baseMinor: 1, originalEntryId },
          manager,
        )
      ).status,
    ).toBe(422);
  }, 30000);
  it('retains renewal rights after termination but enforces original client, beneficiary and two-year window', async () => {
    const manager = await login('manager'),
      operator = await login('operator'),
      approver = await login('approver');
    const { id: agentId } = (await (await request('/agents', agentInput, manager)).json()) as {
      id: string;
    };
    const first = await issueForAgent(operator, approver);
    const { id: referralId } = (await (
      await request(`/guarantees/${first}/referrals`, { ...referralInput, agentId }, operator)
    ).json()) as { id: string };
    await request(
      `/referrals/${referralId}/review`,
      { version: 1, decision: 'approved', reason: 'Approved referral' },
      manager,
    );
    await request(
      `/agents/${agentId}`,
      {
        ...agentInput,
        active: false,
        endsOn: '2026-10-04',
        renewalRateBps: 500,
        version: 1,
        reason: 'Contract terminated',
      },
      manager,
    );
    const second = await issueForAgent(operator, approver);
    expect(
      (
        await request(
          `/guarantees/${second}/referrals`,
          { ...referralInput, agentId, referredOn: '2026-10-05' },
          operator,
        )
      ).status,
    ).toBe(422);
    const renewal = await request(
      `/guarantees/${second}/referrals`,
      {
        ...referralInput,
        agentId,
        referredOn: '2026-10-05',
        kind: 'renewal',
        originalRequestId: first,
      },
      operator,
    );
    expect(renewal.status).toBe(201);
    const stored = db.prepare('SELECT * FROM agent_referrals WHERE requestId=?').get(second)!;
    expect(stored.rateBps).toBe(350);
    const third = await issueForAgent(operator, approver);
    db.exec(
      "INSERT INTO beneficiaries(id,name,kind) VALUES('b-other','Other beneficiary','private')",
    );
    db.prepare('UPDATE requests SET beneficiaryId=? WHERE id=?').run('b-other', third);
    expect(
      (
        await request(
          `/guarantees/${third}/referrals`,
          { ...referralInput, agentId, kind: 'renewal', originalRequestId: first },
          operator,
        )
      ).status,
    ).toBe(422);
  }, 30000);
  it('exports every matching commission, restricts export permissions and audits the export', async () => {
    const manager = await login('manager'),
      operator = await login('operator'),
      approver = await login('approver'),
      viewer = await login('viewer');
    const { id: agentId } = (await (await request('/agents', agentInput, manager)).json()) as {
      id: string;
    };
    const id = await issueForAgent(operator, approver);
    const { id: referralId } = (await (
      await request(`/guarantees/${id}/referrals`, { ...referralInput, agentId }, operator)
    ).json()) as { id: string };
    await request(
      `/referrals/${referralId}/review`,
      { version: 1, decision: 'approved', reason: 'Verified source' },
      manager,
    );
    for (let i = 0; i < 51; i++) {
      const response = await request(
        `/referrals/${referralId}/collections`,
        {
          collectedOn: '2026-10-05',
          reference: `EXPORT-${i}`,
          baseMinor: 10000,
          vatBps: 1800,
          reason: 'Collected guarantee fee',
          guaranteeFeeOnly: true,
        },
        operator,
      );
      expect(response.status).toBe(201);
    }
    expect((await request('/commissions?export=true', undefined, viewer)).status).toBe(403);
    const page = (await (await request('/commissions', undefined, viewer)).json()) as {
      items: unknown[];
      summary: { total: number };
    };
    expect(page.items).toHaveLength(50);
    expect(page.summary.total).toBe(51);
    const exported = (await (
      await request(
        `/commissions?export=true&quarter=2026-Q4&agentId=${agentId}&unpaid=true`,
        undefined,
        manager,
      )
    ).json()) as { items: { principalMinor: number; number: string }[] };
    expect(exported.items).toHaveLength(51);
    expect(exported.items[0]).toMatchObject({ principalMinor: 100000, number: 'BG-000001' });
    expect(
      await (await request('/commissions?export=true&quarter=2026-Q3', undefined, manager)).json(),
    ).toEqual({ items: [] });
    const quarter = '/commissions?quarter=2027-Q1&unpaid=true';
    expect(await (await request(quarter, undefined, viewer)).json()).toMatchObject({
      items: [],
      summary: { total: 0 },
    });
    const due = quarter + '&quarterField=due&agentId=' + agentId;
    expect(await (await request(due, undefined, viewer)).json()).toMatchObject({
      summary: { total: 51 },
      items: expect.arrayContaining([expect.objectContaining({ dueOn: '2027-01-30' })]),
    });
    const dueExport = await request(due + '&export=true', undefined, manager);
    expect(dueExport.status).toBe(200);
    expect(((await dueExport.json()) as { items: unknown[] }).items).toHaveLength(51);
    expect(
      db.prepare("SELECT COUNT(*) n FROM events WHERE action='ייצוא התחשבנות סוכנים'").get()?.n,
    ).toBe(3);
  }, 30000);
  it('rejects a renewal on the expiry date of the original contractual window', async () => {
    const manager = await login('manager'),
      operator = await login('operator'),
      approver = await login('approver');
    const { id: agentId } = (await (await request('/agents', agentInput, manager)).json()) as {
      id: string;
    };
    db.exec(
      "INSERT INTO requests(id,facilityId,companyId,beneficiaryId,type,status,principalMinor,indexedMinor,startsOn,endsOn,releaseOn,pricing,createdBy) VALUES('historic','f','c','b','performance','active',1,1,'2024-10-01','2027-10-01','2027-10-01','{}','operator');INSERT INTO guarantees(requestId,issuedAt) VALUES('historic','2024-10-01T00:00:00.000Z');",
    );
    const { id: referralId } = (await (
      await request(
        '/guarantees/historic/referrals',
        { ...referralInput, referredOn: '2024-09-30', agentId },
        operator,
      )
    ).json()) as { id: string };
    expect(
      (
        await request(
          `/referrals/${referralId}/review`,
          { version: 1, decision: 'approved', reason: 'Verified historic source' },
          manager,
        )
      ).status,
    ).toBe(200);
    const id = await issueForAgent(operator, approver);
    const referral = { ...referralInput, agentId, kind: 'renewal', originalRequestId: 'historic' };
    expect(
      (
        await request(
          `/guarantees/${id}/referrals`,
          { ...referral, referredOn: '2026-10-01' },
          operator,
        )
      ).status,
    ).toBe(422);
    const accepted = await request(
      `/guarantees/${id}/referrals`,
      { ...referral, referredOn: '2026-09-30' },
      operator,
    );
    expect(accepted.status).toBe(201);
    const { id: renewalId } = (await accepted.json()) as { id: string };
    await request(
      `/referrals/${renewalId}/review`,
      { version: 1, decision: 'approved', reason: 'Verified referral' },
      manager,
    );
    expect(
      (
        await request(
          `/referrals/${renewalId}/collections`,
          {
            collectedOn: '2026-10-05',
            reference: 'LATE-ISSUE',
            baseMinor: 10000,
            vatBps: 1800,
            reason: 'Issued after expiry',
            guaranteeFeeOnly: true,
          },
          operator,
        )
      ).status,
    ).toBe(422);
  }, 30000);
  it('paginates audit history beyond 200 records and restricts the global log', async () => {
    const viewer = await login('viewer'),
      manager = await login('manager');
    for (let i = 0; i < 205; i++)
      db.prepare(
        'INSERT INTO events(id,entityType,entityId,actor,action,reason) VALUES(?,?,?,?,?,?)',
      ).run(
        `history-${String(i).padStart(3, '0')}`,
        'facility',
        'f',
        'manager',
        'History check',
        'Auditable change',
      );
    expect((await request('/history', undefined, viewer)).status).toBe(403);
    const first = (await (
      await request('/history?entityType=facility&entityId=f&page=1', undefined, viewer)
    ).json()) as { items: { id: string }[]; total: number };
    const last = (await (
      await request('/history?entityType=facility&entityId=f&page=5', undefined, viewer)
    ).json()) as { items: { id: string }[]; total: number };
    expect(first.total).toBe(205);
    expect(first.items).toHaveLength(50);
    expect(last.items).toHaveLength(5);
    expect(first.items.map((x) => x.id)).not.toContain(last.items[0].id);
    expect((await request('/history?search=History', undefined, manager)).status).toBe(200);
  }, 20000);
  it('retains weighted indexation atomically when the principal changes and rejects stale amendments', async () => {
    const operator = await login('operator'),
      manager = await login('manager'),
      approver = await login('approver');
    const { id } = (await (await request('/guarantees', input, operator)).json()) as { id: string };
    for (const [valueId, period, value] of [
      ['base', '2026-07', 100],
      ['current', '2026-08', 110],
    ]) {
      db.prepare(
        "INSERT INTO index_values(id,seriesCode,period,base,value,fetchedAt,sourceUrl) VALUES(?,'120010',?,'2024',?,'2026-10-05','https://api.cbs.gov.il/')",
      ).run(valueId, period, value);
    }
    expect(
      (
        await request(
          `/guarantees/${id}/indexation`,
          {
            version: 1,
            reason: 'contract indexation',
            components: [{ weightBps: 10000, baseValueId: 'base' }],
          },
          manager,
        )
      ).status,
    ).toBe(200);
    for (const [action, version, cookie] of [
      ['approve', 2, approver],
      ['payment', 3, operator],
      ['issue', 4, operator],
    ] as const) {
      if (action === 'issue') await prepareExternalIssuance(id, operator, approver);
      expect(
        (
          await request(
            `/guarantees/${id}/actions`,
            { action, version, reason: 'approved workflow', reference: 'payment-123' },
            cookie,
          )
        ).status,
      ).toBe(200);
    }
    const originalPricing = db.prepare('SELECT pricing FROM requests WHERE id=?').get(id)?.pricing;
    const change = {
      version: 5,
      action: 'amend',
      principalMinor: 200000,
      reason: 'increased contract amount',
    };
    const amendment = await startAmendment(id, operator);
    const unchangedVersion = db.prepare('SELECT version FROM requests WHERE id=?').get(id)?.version;
    await revalue(env.DB, id, 'system-index', 'Unchanged scheduled index check');
    expect(db.prepare('SELECT version FROM requests WHERE id=?').get(id)?.version).toBe(
      unchangedVersion,
    );
    await amendmentApprovalDocuments(amendment.id, operator);
    expect((await amendmentAction(amendment.id, 'submit', operator)).status).toBe(200);
    const originalTerms = JSON.parse(String(originalPricing));
    expect(
      (
        await amendmentAction(amendment.id, 'approve', manager, {
          feeMinor: originalTerms.feeMinor,
          additionalDocumentFeeMinor: 0,
          minimumFeeMinor: 100,
          paidBeforeMinor: originalTerms.totalMinor,
        })
      ).status,
    ).toBe(200);
    await amendmentFinalDocuments(amendment.id, operator);
    expect((await amendmentAction(amendment.id, 'apply', operator)).status).toBe(200);
    expect(
      db.prepare('SELECT principalMinor,indexedMinor,pricing FROM requests WHERE id=?').get(id),
    ).toMatchObject({ principalMinor: 200000, indexedMinor: 220000 });
    expect(
      JSON.parse(String(db.prepare('SELECT pricing FROM requests WHERE id=?').get(id)?.pricing))
        .feeMinor,
    ).toBe(originalTerms.feeMinor);
    expect(
      JSON.parse(
        String(
          db.prepare('SELECT beforeJson FROM guarantee_amendments WHERE id=?').get(amendment.id)
            ?.beforeJson,
        ),
      ).pricing,
    ).toEqual(originalTerms);
    expect(
      db.prepare('SELECT activeMinor FROM facility_balances WHERE id=?').get('f')?.activeMinor,
    ).toBe(200000);
    expect(
      db
        .prepare(
          'SELECT COUNT(*) n FROM index_calculations WHERE requestId=? AND principalMinor=200000',
        )
        .get(id)?.n,
    ).toBe(1);
    expect((await request(`/guarantees/${id}/actions`, change, manager)).status).toBe(409);
    expect(
      db.prepare('SELECT COUNT(*) n FROM index_calculations WHERE requestId=?').get(id)?.n,
    ).toBe(2);
    const audit = db
      .prepare("SELECT afterJson FROM events WHERE entityId=? AND action='אישור הבקשה'")
      .get(id);
    expect(JSON.parse(String(audit?.afterJson)).approvedBy).toBe('approver');
  }, 20000);

  it('stores document notes and uploader names for both entity types without overwriting versions', async () => {
    const cookie = await login('operator');
    const { id } = (await (await request('/guarantees', input, cookie)).json()) as { id: string };
    for (const [entityType, entityId, path] of [
      ['facility', 'f', '/facilities/f'],
      ['guarantee', id, `/guarantees/${id}`],
    ]) {
      const document = {
        entityType,
        entityId,
        name: 'Approved wording',
        kind: 'טיוטת ערבות',
        url: 'https://example.test/file',
        version: 1,
        notes: 'Reviewed source',
      };
      const createdDocument = await request('/documents', document, cookie);
      expect(createdDocument.status).toBe(201);
      const { id: documentId } = (await createdDocument.json()) as { id: string };
      const response = (await (await request(path, undefined, cookie)).json()) as {
        documents: { id: string; notes: string; actor: string }[];
      };
      expect(response.documents.find((d) => d.id === documentId)).toMatchObject({
        notes: 'Reviewed source',
        actor: 'operator',
      });
      expect(
        (await request('/documents', { ...document, notes: 'Overwrite' }, cookie)).status,
      ).toBe(409);
    }
    expect(() => db.exec("UPDATE documents SET notes='changed'")).toThrow(
      'IMMUTABLE_DOCUMENT_VERSION',
    );
  });

  it('requires a real open alert and a reason, saves its snapshot and resolves it once', async () => {
    const cookie = await login('operator');
    const { id } = (await (await request('/guarantees', input, cookie)).json()) as { id: string };
    const alertId = `approval:${id}:1`;
    expect(
      (await request('/alerts/resolve', { id: 'nonexistent', reason: 'handled' }, cookie)).status,
    ).toBe(409);
    expect((await request('/alerts/resolve', { id: alertId, reason: '   ' }, cookie)).status).toBe(
      422,
    );
    expect(
      (await request('/alerts/resolve', { id: alertId, reason: 'Reviewed by operations' }, cookie))
        .status,
    ).toBe(200);
    expect(
      (await request('/alerts/resolve', { id: alertId, reason: 'duplicate' }, cookie)).status,
    ).toBe(409);
    const archived = (await (await request('/alerts/resolved', undefined, cookie)).json()) as {
      items: { reason: string; snapshotJson: string }[];
    };
    expect(archived.items[0].reason).toBe('Reviewed by operations');
    expect(JSON.parse(archived.items[0].snapshotJson).entityId).toBe(id);
    expect(db.prepare("SELECT COUNT(*) n FROM events WHERE entityType='alert'").get()?.n).toBe(1);
    expect(() => db.exec('DELETE FROM alert_resolutions')).toThrow('IMMUTABLE_AUDIT');
  });

  it('does not revoke a user session when an administrator submits a stale edit', async () => {
    const admin = await login('admin'),
      operator = await login('operator');
    db.exec("UPDATE users SET version=2 WHERE id='operator'");
    expect(
      (
        await request(
          '/users/operator',
          { name: 'Stale', role: 'viewer', active: true, version: 1, reason: 'stale edit' },
          admin,
        )
      ).status,
    ).toBe(409);
    expect((await request('/bootstrap', undefined, operator)).status).toBe(200);
    expect(db.prepare("SELECT COUNT(*) n FROM events WHERE entityId='operator'").get()?.n).toBe(0);
  });

  it('provides complete facility analytics even when the preview list is capped at 50 rows', async () => {
    const manager = await login('manager');
    const base = (
      (await (await request('/bootstrap', undefined, manager)).json()) as {
        facilities: Record<string, unknown>[];
      }
    ).facilities[0];
    expect(
      (await request('/facilities', { ...base, name: 'Second facility' }, manager)).status,
    ).toBe(201);
    const insert = db.prepare(
      "INSERT INTO requests(id,facilityId,companyId,beneficiaryId,type,status,principalMinor,indexedMinor,startsOn,endsOn,releaseOn,pricing,createdBy) VALUES(?,'f','c','b','performance','active',100,110,'2026-10-04','2027-10-04','2027-10-04','{}','operator')",
    );
    for (let i = 0; i < 51; i++) insert.run(`row-${i}`);
    const detail = (await (await request('/facilities/f', undefined, manager)).json()) as {
      guarantees: unknown[];
      analytics: { activeMinor: number; durationYears: number; runoff: unknown[] };
    };
    expect(detail.guarantees).toHaveLength(50);
    expect(detail.analytics.activeMinor).toBe(5100);
    expect(detail.analytics.durationYears).toBeGreaterThan(0);
    expect(detail.analytics.runoff).toHaveLength(8);
  });

  it('requires application authentication and permissions in production password mode', async () => {
    env.ENVIRONMENT = 'production';
    env.ACCESS_MODE = 'password';
    expect((await request('/bootstrap')).status).toBe(401);
    const cookie = await login('viewer');
    const response = await request('/bootstrap', undefined, cookie);
    expect(response.status).toBe(200);
    expect(((await response.json()) as { demo: boolean }).demo).toBe(false);
    expect((await request('/users', undefined, cookie)).status).toBe(403);
    expect((await request('/auth/logout', {}, cookie, 'https://other.test')).status).toBe(403);
    expect((await request('/auth/logout', {}, cookie)).status).toBe(200);
    expect((await request('/bootstrap', undefined, cookie)).status).toBe(401);
  });
  it('binds the signed production Access identity to the application account', async () => {
    const cookie = await login('operator');
    env.ENVIRONMENT = 'production';
    expect((await request('/bootstrap', undefined, cookie)).status).toBe(503);
    env.ACCESS_TEAM_DOMAIN = 'access.example.test';
    env.ACCESS_AUD = 'bonus-test';
    const keys = await generateKeyPair('RS256'),
      jwk = await exportJWK(keys.publicKey);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ keys: [{ ...jwk, kid: 'test', alg: 'RS256' }] })),
    );
    const signed = async (email: string) =>
      new SignJWT({ email })
        .setProtectedHeader({ alg: 'RS256', kid: 'test' })
        .setIssuer('https://access.example.test')
        .setAudience('bonus-test')
        .setExpirationTime('5m')
        .sign(keys.privateKey);
    const call = async (jwt: string, body?: unknown) =>
      app.request(
        `http://localhost/api${body ? '/auth/login' : '/bootstrap'}`,
        {
          method: body ? 'POST' : 'GET',
          headers: {
            Origin: 'http://localhost',
            Cookie: cookie,
            'Content-Type': 'application/json',
            'Cf-Access-Jwt-Assertion': jwt,
          },
          body: body ? JSON.stringify(body) : undefined,
        },
        env,
      );
    expect((await call('invalid')).status).toBe(401);
    const wrong = await signed('manager@example.test');
    expect((await call(wrong)).status).toBe(403);
    expect(
      (await call(wrong, { email: 'operator@example.test', password: testPassword })).status,
    ).toBe(401);
    expect((await call(await signed('operator@example.test'))).status).toBe(200);
  }, 20000);
  it('lets viewers read operational data but denies edits and security logs', async () => {
    const cookie = await login('viewer');
    expect((await request('/bootstrap', undefined, cookie)).status).toBe(200);
    expect((await request('/facilities/f', undefined, cookie)).status).toBe(200);
    expect((await request('/security-log', undefined, cookie)).status).toBe(403);
    expect((await request('/companies/c', { name: 'Unauthorized' }, cookie)).status).toBe(403);
  });
  it('updates directory records, prevents hierarchy cycles and blocks inactive parties', async () => {
    const cookie = await login('operator');
    const company = {
      name: 'Updated company',
      registration: '123456789',
      groupName: 'Group',
      industry: 'build',
      parentId: null,
      active: false,
      version: 1,
      reason: 'suspended company',
    };
    expect((await request('/companies/c', { ...company, parentId: 'c' }, cookie)).status).toBe(422);
    expect((await request('/companies/c', company, cookie)).status).toBe(200);
    expect((await request('/companies/c', company, cookie)).status).toBe(409);
    expect((await request('/guarantees', input, cookie)).status).toBe(422);
  });
  it('keeps exports consistent with filtered lists and produces an escaped fee annex', async () => {
    const cookie = await login('operator');
    const manager = await login('manager');
    const { id } = (await (await request('/guarantees', input, cookie)).json()) as { id: string };
    expect(await (await request('/export?status=active', undefined, manager)).json()).toEqual([]);
    expect(
      (await (
        await request('/export?status=approval&amountFrom=999', undefined, manager)
      ).json()) as unknown[],
    ).toHaveLength(1);
    db.exec("UPDATE companies SET name='<script>alert(1)</script>' WHERE id='c'");
    const html = await (
      await request(`/guarantees/${id}/payment-notice`, undefined, cookie)
    ).text();
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('נספח עמלות');
    expect(html).toContain('סכום הערבות');
    expect(html).not.toContain('scope="row">מסגרת<');
    expect(html).not.toContain('תקופת בסיס');
    expect(html).toContain('חתימת הלקוח');
    expect(html).toContain('מספר חשבון להעברה רגילה');
    expect(html).toContain('מספר זה״ב (IBAN)');
    const internal = await (
      await request(`/guarantees/${id}/payment-notice?view=internal`, undefined, cookie)
    ).text();
    expect(internal).toContain('scope="row">מסגרת<');
    expect(internal).not.toContain('חתימת הלקוח');
  });
  it('allows admin numbering settings and applies them only to new immutable numbers', async () => {
    const cookie = await login('admin');
    const prefixes = Object.fromEntries(
      ['performance', 'tender', 'advance', 'quality', 'rent', 'workforce', 'tax', 'payment'].map(
        (t) => [t, t === 'performance' ? '1' : 'BG'],
      ),
    );
    expect(
      (
        await request(
          '/settings/numbering',
          { prefixes, digits: 3, version: 1, reason: 'approved numbering' },
          cookie,
        )
      ).status,
    ).toBe(200);
    db.exec(
      "INSERT INTO requests(id,facilityId,companyId,beneficiaryId,type,status,principalMinor,indexedMinor,startsOn,endsOn,releaseOn,pricing,createdBy) VALUES('num','f','c','b','performance','active',1,1,'2026-10-04','2027-10-04','2027-10-04','{}','operator');INSERT INTO guarantees(requestId) VALUES('num');",
    );
    expect(db.prepare('SELECT number FROM guarantees').get()?.number).toBe('1-001');
    expect(() => db.exec("UPDATE guarantees SET number='changed'")).toThrow(
      'IMMUTABLE_GUARANTEE_NUMBER',
    );
  });
  it('AC03-05 persists 80/20 indexation, preserves capacity and retains prior values on sync failure', async () => {
    const cookie = await login('manager');
    const created = await request('/guarantees', input, cookie),
      { id } = (await created.json()) as { id: string };
    for (const [valueId, code, period, value] of [
      ['rb', '240010', '2026-07', 100],
      ['rc', '240010', '2026-08', 110],
      ['hb', '200010', '2026-07', 100],
      ['hc', '200010', '2026-08', 105],
    ])
      db.prepare(
        "INSERT INTO index_values(id,seriesCode,period,base,value,fetchedAt,sourceUrl) VALUES(?,?,?,'2024',?,'2026-10-04','https://api.cbs.gov.il/')",
      ).run(valueId, code, period, value);
    const res = await request(
      `/guarantees/${id}/indexation`,
      {
        version: 1,
        reason: 'contractual 80/20',
        components: [
          { weightBps: 8000, baseValueId: 'rb' },
          { weightBps: 2000, baseValueId: 'hb' },
        ],
      },
      cookie,
    );
    expect(res.status, await res.clone().text()).toBe(200);
    expect(db.prepare('SELECT indexedMinor FROM requests').get()?.indexedMinor).toBe(109000);
    expect(db.prepare('SELECT reservedMinor FROM facility_balances').get()?.reservedMinor).toBe(
      100000,
    );
    expect(
      JSON.parse(
        String(db.prepare('SELECT componentsJson FROM index_calculations').get()?.componentsJson),
      ),
    ).toHaveLength(2);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect((await syncSeries(env.DB, '240010')).ok).toBe(false);
    expect(db.prepare('SELECT COUNT(*) n FROM index_values').get()?.n).toBe(4);
    expect(db.prepare('SELECT status FROM sync_runs').get()?.status).toBe('failed');
  });
  it('rejects a change of series base without overwriting the existing valuation', async () => {
    const cookie = await login('manager');
    const { id } = (await (await request('/guarantees', input, cookie)).json()) as { id: string };
    db.exec(
      "INSERT INTO index_values VALUES('old','240010','2025-01','2020',100,'2026-01-01','https://api.cbs.gov.il/');INSERT INTO index_values VALUES('new','240010','2026-08','2024',102,'2026-10-04','https://api.cbs.gov.il/');",
    );
    expect(
      (
        await request(
          `/guarantees/${id}/indexation`,
          {
            version: 1,
            reason: 'base mismatch',
            components: [{ weightBps: 10000, baseValueId: 'old' }],
          },
          cookie,
        )
      ).status,
    ).toBe(422);
    expect(db.prepare('SELECT indexedMinor FROM requests').get()?.indexedMinor).toBe(100000);
  });
  it('requires login even when LOCAL_DEMO is true and records denied requests', async () => {
    expect((await request('/bootstrap')).status).toBe(401);
    expect(
      db.prepare("SELECT status FROM access_logs WHERE path='/api/bootstrap'").get()?.status,
    ).toBe(401);
  });
  it('uses a private cookie, stores only its digest, and revokes on logout', async () => {
    const response = await request('/auth/login', {
      email: 'admin@example.test',
      password: testPassword,
    });
    const cookie = response.headers.get('set-cookie')!;
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(db.prepare('SELECT tokenHash FROM sessions').get()?.tokenHash).toBe(
      tokenHash(cookie.split(';')[0].slice(14)),
    );
    expect((await request('/bootstrap', undefined, cookie)).status).toBe(200);
    await request('/auth/logout', {}, cookie);
    expect((await request('/bootstrap', undefined, cookie)).status).toBe(401);
  });
  it('blocks cross-origin writes and viewers cannot manage users', async () => {
    const cookie = await login('viewer');
    expect((await request('/users', undefined, cookie)).status).toBe(403);
    expect((await request('/users', {}, cookie)).status).toBe(403);
    expect((await request('/auth/logout', {}, cookie, 'https://attacker.test')).status).toBe(403);
  });
  it('locks after five failed passwords, including a later correct password', async () => {
    for (let i = 0; i < 5; i++)
      expect(
        (await request('/auth/login', { email: 'operator@example.test', password: 'wrong' }))
          .status,
      ).toBe(401);
    expect(
      db.prepare("SELECT lockedAt FROM users WHERE id='operator'").get()?.lockedAt,
    ).toBeTruthy();
    expect(
      (await request('/auth/login', { email: 'operator@example.test', password: testPassword }))
        .status,
    ).toBe(401);
  }, 20000);
  it('enforces session inactivity and 90-day account inactivity', async () => {
    const cookie = await login('operator');
    db.exec(`UPDATE sessions SET lastSeenAt=0`);
    expect((await request('/bootstrap', undefined, cookie)).status).toBe(401);
    db.exec("UPDATE users SET lastSeenAt='2000-01-01' WHERE id='operator'");
    expect(
      (await request('/auth/login', { email: 'operator@example.test', password: testPassword }))
        .status,
    ).toBe(401);
  });
  it('deletes users only as admin, revokes sessions and preserves business and audit history atomically', async () => {
    const admin = await login('admin'),
      operator = await login('operator'),
      viewer = await login('viewer');
    const created = await request('/guarantees', input, operator);
    expect(created.status).toBe(201);
    const payload = { version: 1, reason: 'Employee left the company' };
    expect((await request('/users/operator/delete', payload, viewer)).status).toBe(403);
    expect((await request('/users/admin/delete', payload, admin)).status).toBe(422);
    expect((await request('/users/system-index/delete', payload, admin)).status).toBe(422);
    expect(
      (await request('/users/operator/delete', { ...payload, reason: '' }, admin)).status,
    ).toBe(422);
    expect(
      (await request('/users/operator/delete', { ...payload, version: 2 }, admin)).status,
    ).toBe(409);
    db.exec(
      "CREATE TRIGGER test_user_delete_audit BEFORE INSERT ON events WHEN NEW.action='user_deleted' BEGIN SELECT RAISE(ABORT,'test audit failure'); END",
    );
    expect((await request('/users/operator/delete', payload, admin)).status).toBe(500);
    expect(db.prepare("SELECT active,deletedAt FROM users WHERE id='operator'").get()).toEqual({
      active: 1,
      deletedAt: null,
    });
    expect((await request('/bootstrap', undefined, operator)).status).toBe(200);
    db.exec('DROP TRIGGER test_user_delete_audit');
    expect((await request('/users/operator/delete', payload, admin)).status).toBe(200);
    const deleted = db
      .prepare("SELECT active,passwordHash,deletedAt FROM users WHERE id='operator'")
      .get();
    expect(deleted?.active).toBe(0);
    expect(deleted?.passwordHash).toBeNull();
    expect(deleted?.deletedAt).toBeTruthy();
    expect((await request('/bootstrap', undefined, operator)).status).toBe(401);
    expect(
      (await request('/auth/login', { email: 'operator@example.test', password: testPassword }))
        .status,
    ).toBe(401);
    expect(
      ((await (await request('/users', undefined, admin)).json()) as { id: string }[]).some(
        (u) => u.id === 'operator',
      ),
    ).toBe(false);
    expect(db.prepare("SELECT COUNT(*) n FROM requests WHERE createdBy='operator'").get()?.n).toBe(
      1,
    );
    expect(
      db.prepare("SELECT COUNT(*) n FROM events WHERE actor='operator'").get()?.n,
    ).toBeGreaterThan(0);
    expect(
      db
        .prepare(
          "SELECT COUNT(*) n FROM events WHERE action='user_deleted' AND entityId='operator'",
        )
        .get()?.n,
    ).toBe(1);
    expect((await request('/users/operator/delete', payload, admin)).status).toBe(404);
    expect(
      (
        await request(
          '/users/operator',
          {
            name: 'Operator',
            role: 'operator',
            active: true,
            version: 2,
            reason: 'Restore account',
          },
          admin,
        )
      ).status,
    ).toBe(404);
    expect(() => db.exec("UPDATE users SET active=1 WHERE id='operator'")).toThrow(
      'DELETED_USER_CANNOT_LOGIN',
    );
    expect(() =>
      db.exec(
        "UPDATE users SET active=0,passwordHash=NULL,deletedAt='2026-10-08' WHERE id='admin'",
      ),
    ).toThrow('last_active_admin');
    expect(db.prepare('PRAGMA foreign_key_check').all()).toHaveLength(0);
  });
  it('creates users, requires password change, records reset without secrets', async () => {
    const cookie = await login('admin');
    const r = await request(
      '/users',
      {
        name: 'New User',
        email: 'new@example.test',
        role: 'viewer',
        password: testPassword,
        reason: 'test onboarding',
      },
      cookie,
    );
    expect(r.status).toBe(201);
    const loginResponse = await request('/auth/login', {
      email: 'new@example.test',
      password: testPassword,
    });
    expect(
      ((await loginResponse.json()) as { mustChangePassword: boolean }).mustChangePassword,
    ).toBe(true);
    expect(
      (await request('/bootstrap', undefined, loginResponse.headers.get('set-cookie')!)).status,
    ).toBe(403);
    expect(JSON.stringify(db.prepare('SELECT * FROM events').all())).not.toContain(testPassword);
    expect(JSON.stringify(await (await request('/users', undefined, cookie)).json())).not.toContain(
      'passwordHash',
    );
  });
  it('completes a forced password change after an admin reset and requires a fresh login', async () => {
    const admin = await login('admin');
    const oldSession = await login('operator');
    db.exec(`UPDATE users SET active=0,lockedAt='2000-01-01',failedAttempts=5,
      lastSeenAt='2000-01-01' WHERE id='operator'`);
    const temporaryPassword = 'Temporary-only-6491';
    const newPassword = 'Replacement-only-9472';
    const reset = await request(
      '/users/operator',
      {
        name: 'operator',
        active: true,
        role: 'operator',
        version: 1,
        newPassword: temporaryPassword,
        reason: 'Admin reset',
      },
      admin,
    );
    expect(reset.status).toBe(200);
    expect(
      db
        .prepare(
          "SELECT active,lockedAt,failedAttempts,mustChangePassword FROM users WHERE id='operator'",
        )
        .get(),
    ).toEqual({ active: 1, lockedAt: null, failedAttempts: 0, mustChangePassword: 1 });
    const changePassword = (currentPassword: string, cookie: string) =>
      request('/auth/password', { currentPassword, newPassword }, cookie);
    expect((await changePassword(testPassword, oldSession)).status).toBe(401);

    const temporaryLogin = await request('/auth/login', {
      email: 'operator@example.test',
      password: temporaryPassword,
    });
    expect(temporaryLogin.status).toBe(200);
    expect(await temporaryLogin.json()).toMatchObject({ mustChangePassword: true });
    const pendingSession = temporaryLogin.headers.get('set-cookie')!.split(';')[0];
    expect((await request('/bootstrap', undefined, pendingSession)).status).toBe(403);
    expect((await changePassword(testPassword, pendingSession)).status).toBe(422);
    const changed = await changePassword(temporaryPassword, pendingSession);
    expect(changed.status).toBe(200);
    expect(changed.headers.get('set-cookie')).toContain('Max-Age=0');
    expect((await request('/auth/session', undefined, pendingSession)).status).toBe(401);

    const nextLogin = await request('/auth/login', {
      email: 'operator@example.test',
      password: newPassword,
    });
    expect(nextLogin.status).toBe(200);
    expect(await nextLogin.json()).toMatchObject({ mustChangePassword: false });
    const nextSession = nextLogin.headers.get('set-cookie')!.split(';')[0];
    expect((await request('/bootstrap', undefined, nextSession)).status).toBe(200);
  }, 15000);
  it('reserves at creation, requires another approver, issues uniquely and releases atomically', async () => {
    const operator = await login('operator'),
      approver = await login('approver'),
      manager = await login('manager');
    const response = await request('/guarantees', input, operator);
    expect(response.status, await response.clone().text()).toBe(201);
    const { id } = (await response.json()) as { id: string };
    expect(db.prepare('SELECT reservedMinor FROM facility_balances').get()?.reservedMinor).toBe(
      100000,
    );
    const action = (action: string, version: number, cookie: string) =>
      request(
        `/guarantees/${id}/actions`,
        { action, version, reason: 'integration test', reference: 'PAYMENT-001' },
        cookie,
      );
    expect((await action('approve', 1, operator)).status).toBe(403);
    expect((await action('approve', 1, approver)).status).toBe(200);
    expect((await action('payment', 2, operator)).status).toBe(200);
    expect((await action('issue', 3, operator)).status).toBe(422);
    await prepareExternalIssuance(id, operator, approver);
    expect((await action('issue', 3, operator)).status).toBe(200);
    expect(db.prepare('SELECT number FROM guarantees').get()?.number).toBe('BG-000001');
    expect((await action('issue', 3, operator)).status).toBe(409);
    expect(db.prepare('SELECT activeMinor FROM facility_balances').get()?.activeMinor).toBe(100000);
    expect((await action('return', 4, manager)).status).toBe(422);
    expect(db.prepare('SELECT COUNT(*) n FROM release_authorizations').get()?.n).toBe(0);
    db.prepare(
      "UPDATE requests SET startsOn='2020-01-01',endsOn='2020-01-01',releaseOn='2020-01-31',claimDays=30 WHERE id=?",
    ).run(id);
    expect((await action('return', 4, operator)).status).toBe(403);
    expect((await action('return', 4, manager)).status).toBe(200);
    expect(db.prepare('SELECT actor,reference FROM release_authorizations').get()).toEqual({
      actor: 'manager',
      reference: 'PAYMENT-001',
    });
    expect(db.prepare('SELECT activeMinor,reservedMinor FROM facility_balances').get()).toEqual({
      activeMinor: 0,
      reservedMinor: 0,
    });
  });
  it('rejects self approval also in development', async () => {
    const cookie = await login('manager');
    const response = await request('/guarantees', input, cookie);
    const { id } = (await response.json()) as { id: string };
    expect(
      (
        await request(
          `/guarantees/${id}/actions`,
          { action: 'approve', version: 1, reason: 'self approval' },
          cookie,
        )
      ).status,
    ).toBe(403);
  });
  it('filters and paginates facility utilization on the server with a matching audited export', async () => {
    const operator = await login('operator'),
      manager = await login('manager'),
      viewer = await login('viewer');
    for (let i = 0; i < 21; i++)
      db.prepare(
        "INSERT INTO facilities(id,name,companyId,limitMinor,expiresOn,minMinor,maxMinor,maxDays,allowedTypes,annualRateBps,minFeeMinor,documentFeeMinor,vatBps) SELECT ?,? ,companyId,limitMinor,expiresOn,minMinor,maxMinor,maxDays,allowedTypes,annualRateBps,minFeeMinor,documentFeeMinor,vatBps FROM facilities WHERE id='f'",
      ).run(`page-${i}`, `Paged ${String(i).padStart(2, '0')}`);
    const rows = (await (
      await request('/facilities?search=Paged&page=2&direction=desc', undefined, operator)
    ).json()) as { items: { name: string }[]; total: number };
    expect(rows.total).toBe(21);
    expect(rows.items.map((x) => x.name)).toEqual(['Paged 00']);
    const report = (await (
      await request(
        '/facilities?search=Paged&page=2&direction=desc&export=true',
        undefined,
        manager,
      )
    ).json()) as { items: { name: string }[] };
    expect(report.items).toHaveLength(21);
    expect(report.items[0].name).toBe('Paged 20');
    expect(
      db.prepare("SELECT COUNT(*) n FROM events WHERE action='ייצוא ניצולי מסגרות'").get()?.n,
    ).toBe(1);
    expect((await request('/facilities?export=true', undefined, viewer)).status).toBe(403);
    expect((await request('/facilities?warning=95&danger=85', undefined, operator)).status).toBe(
      422,
    );
    expect((await request('/guarantees', input, operator)).status).toBe(201);
    const warned = (await (
      await request('/facilities?risk=warning&warning=5&danger=20', undefined, operator)
    ).json()) as { items: { id: string }[] };
    expect(warned.items.map((x) => x.id)).toEqual(['f']);
  });
  it('snapshots the guarantor and group, restricts group override and raises a dated alert', async () => {
    const operator = await login('operator'),
      manager = await login('manager');
    db.exec(
      "INSERT INTO companies(id,name,registration,groupName,industry) VALUES('guarantor','Guarantor Ltd','111111111','Parent group','finance')",
    );
    expect(
      (
        await request(
          '/guarantees',
          { ...input, groupOverride: 'Another group', groupOverrideReason: 'Documented override' },
          operator,
        )
      ).status,
    ).toBe(403);
    expect(
      (await request('/guarantees', { ...input, guarantorId: 'missing' }, operator)).status,
    ).toBe(422);
    const response = await request(
      '/guarantees',
      {
        ...input,
        guarantorId: 'guarantor',
        groupOverride: 'Deal group',
        groupOverrideReason: 'Documented override',
        alertOn: '2020-01-01',
      },
      manager,
    );
    expect(response.status).toBe(201);
    const { id } = (await response.json()) as { id: string };
    db.exec(
      "UPDATE companies SET groupName='New group'; UPDATE companies SET name='Renamed',registration='222222222' WHERE id='guarantor'",
    );
    const detail = (await (await request(`/guarantees/${id}`, undefined, operator)).json()) as {
      guarantee: { groupSnapshot: string; guarantorName: string; guarantorRegistration: string };
    };
    expect(detail.guarantee).toMatchObject({
      groupSnapshot: 'Deal group',
      guarantorName: 'Guarantor Ltd',
      guarantorRegistration: '111111111',
    });
    const results = (await (
      await request('/guarantees?groupName=Deal%20group', undefined, operator)
    ).json()) as { total: number };
    expect(results.total).toBe(1);
    const portfolio = (await (await request('/portfolio', undefined, operator)).json()) as {
      alerts: { id: string }[];
    };
    expect(portfolio.alerts.some((a) => a.id === `custom:${id}:2020-01-01`)).toBe(true);
  });
  it('archives fronters without breaking past guarantees and rejects stale directory edits', async () => {
    const admin = await login('admin'),
      operator = await login('operator');
    const created = await request('/fronters', { name: 'Test issuing bank' }, admin);
    const { id } = (await created.json()) as { id: string };
    expect((await request('/guarantees', { ...input, fronterId: id }, operator)).status).toBe(201);
    const edit = { name: 'Renamed bank', active: false, version: 1, reason: 'No new business' };
    expect((await request(`/fronters/${id}`, edit, operator)).status).toBe(403);
    expect((await request(`/fronters/${id}`, edit, admin)).status).toBe(200);
    expect((await request(`/fronters/${id}`, { ...edit, active: true }, admin)).status).toBe(409);
    expect((await request('/guarantees', { ...input, fronterId: id }, operator)).status).toBe(422);
    expect(db.prepare('SELECT COUNT(*) n FROM requests WHERE fronterId=?').get(id)?.n).toBe(1);
    expect(() => db.prepare('DELETE FROM fronters WHERE id=?').run(id)).toThrow(
      'BUSINESS_RECORD_RETENTION',
    );
  });
  it('enforces the latest committee decision and renewed manager review of written restrictions', async () => {
    const manager = await login('manager'),
      operator = await login('operator'),
      approver = await login('approver');
    db.exec('UPDATE facilities SET committeeRequired=1');
    expect((await request('/guarantees', input, operator)).status).toBe(422);
    const decision = {
      approver: 'Credit committee',
      approvedOn: '2026-01-01',
      limitMinor: 150000,
      expiresOn: '2099-01-01',
      restrictions: 'Verify collateral document',
      url: 'https://example.test/committee',
      reason: 'Signed decision',
    };
    const first = await request('/facilities/f/approvals', decision, manager);
    expect(first.status).toBe(201);
    const created = await request('/guarantees', input, operator);
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    expect((await request('/guarantees', input, operator)).status).toBe(422);
    const act = (action: string, version: number, cookie: string, reference = 'REVIEW-1') =>
      request(
        `/guarantees/${id}/actions`,
        { action, version, reference, reason: 'Committee requirements checked' },
        cookie,
      );
    expect((await act('approve', 1, approver)).status).toBe(403);
    expect((await act('approve', 1, manager, '')).status).toBe(422);
    expect((await act('approve', 1, manager)).status).toBe(200);
    expect((await act('payment', 2, operator)).status).toBe(200);
    // A new decision must invalidate the previous restrictions review, even with identical text.
    expect(
      (await request('/facilities/f/approvals', { ...decision, approvedOn: '2026-01-02' }, manager))
        .status,
    ).toBe(201);
    expect((await act('issue', 3, operator)).status).toBe(422);
    expect((await act('reviewCommittee', 3, manager)).status).toBe(200);
    await prepareExternalIssuance(id, operator, approver);
    expect((await act('issue', 4, operator)).status).toBe(200);
    const last = JSON.parse(
      String(
        db.prepare("SELECT afterJson FROM events WHERE entityId=? AND action='רישום הנפקה'").get(id)
          ?.afterJson,
      ),
    );
    expect(last.underwriting.checks.every((x: { pass: boolean }) => x.pass)).toBe(true);
    expect(last.committeeReviewReference).toBe('REVIEW-1');
    // A later expired decision replaces an older valid one; never silently fall back.
    expect(
      (
        await request(
          '/facilities/f/approvals',
          { ...decision, approvedOn: '2026-01-03', expiresOn: '2026-01-04', limitMinor: 1000000 },
          manager,
        )
      ).status,
    ).toBe(201);
    expect((await request('/guarantees', input, operator)).status).toBe(422);
  });
  it('keeps a claim reserved through its final claim day and requires an immutable manager authorization to release', async () => {
    const operator = await login('operator'),
      approver = await login('approver'),
      manager = await login('manager');
    const id = await issueForAgent(operator, approver);
    const action = (action: string, version: number, reference = 'CLAIM-SETTLED') =>
      request(
        `/guarantees/${id}/actions`,
        { action, version, reference, reason: 'Claim settlement evidence' },
        manager,
      );
    expect((await action('claim', 4)).status).toBe(200);
    const yesterday = new Date(Date.parse(today()) - 86400000).toISOString().slice(0, 10);
    db.prepare(
      "UPDATE requests SET startsOn='2020-01-01',endsOn=?,releaseOn=?,claimDays=1 WHERE id=?",
    ).run(yesterday, yesterday, id);
    expect((await action('settleClaim', 5)).status).toBe(422);
    expect(db.prepare('SELECT activeMinor FROM facility_balances').get()?.activeMinor).toBe(100000);
    const currentFacility = async () =>
      (await (await request('/facilities/f', undefined, manager)).json()) as {
        facility: import('../shared/domain').Facility;
      };
    expect((await currentFacility()).facility.claimHold).toBe(1);
    const frozen = await request(
      '/guarantees',
      { ...input, capacityExceptionAcknowledged: true },
      operator,
    );
    expect(frozen.status).toBe(422);
    expect(await frozen.text()).toContain('מוקפאת עקב חילוט');
    const recoveryPath = `/guarantees/${id}/claim-recovery`;
    const unpaid = {
      version: 5,
      outcome: 'unpaid',
      amountMinor: null,
      recordedOn: today(),
      reference: 'No receipt at payment date',
    };
    const received = {
      ...unpaid,
      version: 6,
      outcome: 'received',
      amountMinor: 100000,
      reference: 'Bank receipt verified',
    };
    expect((await request(recoveryPath, unpaid, operator)).status).toBe(403);
    expect((await request(recoveryPath, unpaid, manager)).status).toBe(201);
    expect(await (await request(recoveryPath, undefined, manager)).json()).toMatchObject({
      recovery: { outcome: 'unpaid', amountMinor: null },
    });
    expect((await request(recoveryPath, received, manager)).status).toBe(201);
    expect(await (await request(recoveryPath, undefined, manager)).json()).toMatchObject({
      recovery: { outcome: 'received', amountMinor: 100000 },
    });
    expect(() =>
      db
        .prepare("UPDATE requests SET status='returned',releasedAt=? WHERE id=?")
        .run(new Date().toISOString(), id),
    ).toThrow('RELEASE_AUTHORIZATION_REQUIRED');
    expect(() => db.prepare("UPDATE requests SET status='cancelled' WHERE id=?").run(id)).toThrow(
      'RELEASE_AUTHORIZATION_REQUIRED',
    );
    db.prepare('UPDATE requests SET claimDays=0 WHERE id=?').run(id);
    expect((await action('settleClaim', 7, '')).status).toBe(422);
    db.exec(
      "CREATE TRIGGER test_failed_audit BEFORE INSERT ON events WHEN NEW.action='סגירת חילוט ושחרור מסגרת' BEGIN SELECT RAISE(ABORT,'test audit failure'); END",
    );
    expect((await action('settleClaim', 7)).status).toBe(500);
    expect(db.prepare('SELECT COUNT(*) n FROM release_authorizations').get()?.n).toBe(0);
    expect(db.prepare('SELECT activeMinor FROM facility_balances').get()?.activeMinor).toBe(100000);
    db.exec('DROP TRIGGER test_failed_audit');
    expect((await action('settleClaim', 7)).status).toBe(200);
    expect(db.prepare('SELECT activeMinor FROM facility_balances').get()?.activeMinor).toBe(0);
    expect((await currentFacility()).facility).toMatchObject({
      claimHold: 0,
      availableMinor: 1000000,
    });
    expect((await request('/guarantees', input, operator)).status).toBe(201);
    expect((await action('settleClaim', 7)).status).toBe(409);
    expect(() => db.exec('DELETE FROM release_authorizations')).toThrow('IMMUTABLE_AUDIT');
    expect(() =>
      db.prepare("UPDATE requests SET releasedAt=NULL,status='active' WHERE id=?").run(id),
    ).toThrow('RELEASE_IS_FINAL');
  });
  it('edits a facility atomically and rejects stale changes without altering authorized companies', async () => {
    const cookie = await login('manager');
    const bootstrap = (await (await request('/bootstrap', undefined, cookie)).json()) as {
      facilities: Record<string, unknown>[];
    };
    const changes = {
      ...bootstrap.facilities[0],
      name: 'Updated',
      insuredMinor: 100,
      underwritingNotes: 'conditions',
      reason: 'approved change',
    };
    expect((await request('/facilities/f', changes, cookie)).status).toBe(200);
    expect((await request('/facilities/f', { ...changes, name: 'Stale' }, cookie)).status).toBe(
      409,
    );
    expect(db.prepare('SELECT name,version FROM facilities').get()).toEqual({
      name: 'Updated',
      version: 2,
    });
    expect(db.prepare('SELECT COUNT(*) n FROM facility_companies').get()?.n).toBe(1);
  });
});

describe('Development comments integration', () => {
  it('opens standalone deals without consuming or exposing a client credit facility', async () => {
    const cookie = await login('operator');
    const response = await request(
      '/guarantees',
      {
        ...input,
        facilityId: '',
        ownerId: 'c',
        standaloneTerms: {
          annualRateBps: 150,
          minFeeMinor: 0,
          documentFeeMinor: 100,
          vatBps: 1800,
        },
      },
      cookie,
    );
    expect(response.status, await response.clone().text()).toBe(201);
    const { id } = (await response.json()) as { id: string };
    const detail = (await (await request(`/guarantees/${id}`, undefined, cookie)).json()) as {
      guarantee: { facilityKind: string; pricing: { basis: number } };
    };
    expect(detail.guarantee.facilityKind).toBe('standalone');
    expect(detail.guarantee.pricing.basis).toBe(360);
    expect(
      db.prepare("SELECT reservedMinor FROM facility_balances WHERE id='f'").get()?.reservedMinor,
    ).toBe(0);
    expect(
      ((await (await request('/facilities', undefined, cookie)).json()) as { total: number }).total,
    ).toBe(1);
    expect(
      ((await (await request('/bootstrap', undefined, cookie)).json()) as { facilities: unknown[] })
        .facilities,
    ).toHaveLength(1);
  });
  it('requires explicit acknowledgment for an unrelated guaranteed company and preserves capacity ownership', async () => {
    db.exec(
      "INSERT INTO companies(id,name,registration,groupName,industry) VALUES('outsider','Other','999999999','Other','trade')",
    );
    const cookie = await login('operator');
    const deal = { ...input, ownerId: 'c', companyId: 'outsider' };
    expect((await request('/guarantees', deal, cookie)).status).toBe(422);
    const r = await request('/guarantees', { ...deal, outsideCompanyAcknowledged: true }, cookie);
    expect(r.status, await r.clone().text()).toBe(201);
    const { id } = (await r.json()) as { id: string };
    expect(
      db
        .prepare('SELECT ownerId,companyId,outsideCompanyAcknowledged FROM requests WHERE id=?')
        .get(id),
    ).toEqual({ ownerId: 'c', companyId: 'outsider', outsideCompanyAcknowledged: 1 });
    expect(
      db.prepare("SELECT reservedMinor FROM facility_balances WHERE id='f'").get()?.reservedMinor,
    ).toBe(input.principalMinor);
    expect(
      db.prepare("SELECT COUNT(*) n FROM facility_companies WHERE companyId='outsider'").get()?.n,
    ).toBe(0);
  });
  it('blocks new guarantee starts in the past and defaults the alert to one calendar month before expiry', async () => {
    const cookie = await login('operator');
    const past = new Date(Date.parse(today()) - 86400000).toISOString().slice(0, 10);
    expect((await request('/guarantees', { ...input, startsOn: past }, cookie)).status).toBe(422);
    const r = await request(
      '/guarantees',
      { ...input, endsOn: '2027-03-31', releaseOn: '2027-03-31' },
      cookie,
    );
    expect(r.status).toBe(201);
    const { id } = (await r.json()) as { id: string };
    expect(db.prepare('SELECT alertOn FROM requests WHERE id=?').get(id)?.alertOn).toBe(
      '2027-02-28',
    );
  });
  it('keeps a manually cleared alert empty and rejects acknowledgment strings', async () => {
    const operator = await login('operator');
    expect(
      (await request('/guarantees', { ...input, outsideCompanyAcknowledged: 'false' }, operator))
        .status,
    ).toBe(422);
    const r = await request('/guarantees', { ...input, alertOn: null }, operator);
    expect(r.status).toBe(201);
    const { id } = (await r.json()) as { id: string };
    expect(db.prepare('SELECT alertOn FROM requests WHERE id=?').get(id)?.alertOn).toBeNull();
  });
  it('lets operators and approvers open facilities, holds backdated starts for manager approval, and blocks viewers', async () => {
    const operator = await login('operator'),
      approver = await login('approver'),
      viewer = await login('viewer'),
      manager = await login('manager');
    const base = (await (await request('/bootstrap', undefined, operator)).json()) as {
      facilities: Record<string, unknown>[];
    };
    const old = new Date(Date.parse(today()) - 86400000).toISOString().slice(0, 10);
    expect(
      (await request('/facilities', { ...base.facilities[0], name: 'No permission' }, viewer))
        .status,
    ).toBe(403);
    expect(
      (
        await request(
          '/facilities',
          { ...base.facilities[0], name: 'Approver line', startsOn: today() },
          approver,
        )
      ).status,
    ).toBe(201);
    const r = await request(
      '/facilities',
      {
        ...base.facilities[0],
        name: 'Backdated',
        startsOn: old,
        startApprovalReason: 'Documented effective date',
      },
      operator,
    );
    expect(r.status, await r.clone().text()).toBe(201);
    const { id } = (await r.json()) as { id: string };
    expect(db.prepare('SELECT status FROM facilities WHERE id=?').get(id)?.status).toBe('draft');
    const detail = (await (await request(`/facilities/${id}`, undefined, manager)).json()) as {
      facility: Record<string, unknown>;
    };
    expect(
      (
        await request(
          `/facilities/${id}`,
          {
            ...detail.facility,
            insuredMinor: 0,
            underwritingNotes: '',
            status: 'active',
            reason: 'Manager approves documented start',
          },
          manager,
        )
      ).status,
    ).toBe(200);
    expect(db.prepare('SELECT status,startApprovedBy FROM facilities WHERE id=?').get(id)).toEqual({
      status: 'active',
      startApprovedBy: 'manager',
    });
  });
  it('limits day-basis changes to administrators and retains document tiers on older pricing payloads', async () => {
    const manager = await login('manager'),
      admin = await login('admin');
    const body = {
      version: 1,
      reason: 'pricing change',
      rules: [],
      basis: 365,
      utilizationTiming: 'after',
    };
    expect((await request('/facilities/f/pricing', body, manager)).status).toBe(403);
    expect(
      (
        await request(
          '/facilities/f/pricing',
          { ...body, documentFeeTiers: [{ upToMinor: null, rateBps: 22 }] },
          admin,
        )
      ).status,
    ).toBe(200);
    expect((await request('/facilities/f/pricing', { ...body, version: 2 }, manager)).status).toBe(
      200,
    );
    expect(
      JSON.parse(
        String(
          db.prepare("SELECT documentFeeTiers FROM facilities WHERE id='f'").get()
            ?.documentFeeTiers,
        ),
      ),
    ).toEqual([{ upToMinor: null, rateBps: 22 }]);
  });
  it('returns requests to their creator for editing and resubmission, and accepts payment without a reference number', async () => {
    const operator = await login('operator'),
      approver = await login('approver');
    const { id } = (await (await request('/guarantees', input, operator)).json()) as { id: string };
    expect(
      (
        await request(
          `/guarantees/${id}/actions`,
          { action: 'sendBack', version: 1, reason: 'Correct contract details' },
          approver,
        )
      ).status,
    ).toBe(200);
    expect(
      db.prepare("SELECT reservedMinor FROM facility_balances WHERE id='f'").get()?.reservedMinor,
    ).toBe(0);
    expect(
      (
        await request(
          `/guarantees/${id}/draft`,
          { ...input, ownerId: 'c', version: 2, contractNumber: 'Corrected contract' },
          approver,
        )
      ).status,
    ).toBe(403);
    const edit = await request(
      `/guarantees/${id}/draft`,
      { ...input, ownerId: 'c', version: 2, contractNumber: 'Corrected contract' },
      operator,
    );
    expect(edit.status, await edit.clone().text()).toBe(200);
    for (const [action, version, cookie] of [
      ['submit', 3, operator],
      ['approve', 4, approver],
      ['payment', 5, operator],
    ] as const)
      expect(
        (
          await request(
            `/guarantees/${id}/actions`,
            { action, version, reason: 'Documented review and payment' },
            cookie,
          )
        ).status,
      ).toBe(200);
    expect(
      db.prepare('SELECT status,contractNumber,paymentReference FROM requests WHERE id=?').get(id),
    ).toEqual({
      status: 'ready',
      contractNumber: 'Corrected contract',
      paymentReference: 'Documented review and payment',
    });
  });
  it('lets an approver reject a request with a reason and releases the pending reservation', async () => {
    const operator = await login('operator'),
      approver = await login('approver');
    const { id } = (await (await request('/guarantees', input, operator)).json()) as { id: string };
    expect(
      (
        await request(
          `/guarantees/${id}/actions`,
          { action: 'reject', version: 1, reason: 'Insufficient documents' },
          approver,
        )
      ).status,
    ).toBe(200);
    expect(db.prepare('SELECT status FROM requests WHERE id=?').get(id)?.status).toBe('cancelled');
    expect(
      db.prepare("SELECT reservedMinor FROM facility_balances WHERE id='f'").get()?.reservedMinor,
    ).toBe(0);
  });
  it('stores fronter terms, counts actual issuances and excludes unissued requests from the fronter list', async () => {
    const admin = await login('admin');
    const r = await request(
      '/fronters',
      { name: 'Partner bank', limitMinor: 2000000, annualRateBps: 120, documentFeeMinor: 15000 },
      admin,
    );
    expect(r.status).toBe(201);
    const { id: fronterId } = (await r.json()) as { id: string };
    const { id } = (await (
      await request('/guarantees', { ...input, fronterId }, admin)
    ).json()) as { id: string };
    expect(
      (
        (await (
          await request('/guarantees?issuedOnly=true&fronterMode=external', undefined, admin)
        ).json()) as { total: number }
      ).total,
    ).toBe(0);
    for (const [action, version] of [
      ['approve', 1],
      ['payment', 2],
    ] as const)
      expect(
        (
          await request(
            `/guarantees/${id}/actions`,
            { action, version, reason: 'Admin review' },
            admin,
          )
        ).status,
      ).toBe(200);
    await prepareExternalIssuance(id, admin, admin);
    expect(
      (
        await request(
          `/guarantees/${id}/actions`,
          { action: 'issue', version: 3, reason: 'Signed externally' },
          admin,
        )
      ).status,
    ).toBe(200);
    expect(await (await request('/analytics/fronters', undefined, admin)).json()).toEqual([
      { id: fronterId, name: 'Partner bank', value: 1 },
    ]);
    expect(
      (
        (await (
          await request('/guarantees?issuedOnly=true&fronterMode=external', undefined, admin)
        ).json()) as { total: number }
      ).total,
    ).toBe(1);
  });
  it('reports unclassified exposures explicitly and computes manual CCF classifications with audited insurance amounts', async () => {
    const admin = await login('admin'),
      operator = await login('operator');
    const report = (await (
      await request('/reports/credit-conversion', undefined, admin)
    ).json()) as { unclassifiedCount: number; convertedMinor: number };
    expect(report.unclassifiedCount).toBe(1);
    expect(report.convertedMinor).toBe(0);
    const body = { version: 1, creditClass: 'commitment_short', reason: 'Classification evidence' };
    expect((await request('/credit-conversion/facility/f', body, operator)).status).toBe(403);
    expect((await request('/credit-conversion/facility/f', body, admin)).status).toBe(200);
    expect((await request('/credit-conversion/facility/f', body, admin)).status).toBe(409);
    const after = (await (
      await request('/reports/credit-conversion', undefined, admin)
    ).json()) as { unclassifiedCount: number; convertedMinor: number };
    expect(after.unclassifiedCount).toBe(0);
    expect(after.convertedMinor).toBe(200000);
  });
});

describe('October 13 non-red comments: parallel reviews and facility lifecycle', () => {
  async function newRequest(cookie: string) {
    const r = await request('/guarantees', input, cookie);
    expect(r.status, await r.clone().text()).toBe(201);
    return ((await r.json()) as { id: string }).id;
  }
  function version(id: string) {
    return Number(db.prepare('SELECT version FROM requests WHERE id=?').get(id)?.version);
  }
  async function startReviews(
    id: string,
    cookie: string,
    tasks = [
      { scope: 'underwriting', assigneeId: 'approver' },
      { scope: 'legal', assigneeId: 'manager' },
    ],
  ) {
    const r = await request(
      `/guarantees/${id}/reviews`,
      { version: version(id), reason: 'Check terms and customer wording', tasks },
      cookie,
    );
    expect(r.status, await r.clone().text()).toBe(201);
    return (await (
      await request(`/guarantees/${id}/reviews`, undefined, cookie)
    ).json()) as import('../shared/reviews').ReviewState;
  }
  async function reviewDecision(id: string, taskId: string, cookie: string, decision = 'approved') {
    return request(
      `/guarantees/${id}/reviews/${taskId}`,
      {
        decision,
        reason:
          decision === 'returned' ? 'Customer must correct wording' : 'Terms reviewed and approved',
      },
      cookie,
    );
  }
  async function reviewDraft(id: string, cookie: string, documentVersion = 1) {
    const r = await request(
      '/documents',
      {
        entityId: id,
        entityType: 'guarantee',
        name: 'Customer wording',
        kind: 'נוסח ערבות',
        url: 'https://example.test/wording',
        version: documentVersion,
        notes: 'Customer supplied wording',
      },
      cookie,
    );
    expect(r.status, await r.clone().text()).toBe(201);
    return ((await r.json()) as { id: string }).id;
  }
  it('runs reviews in either order, gates payment atomically, and reuses legal approval for issuance', async () => {
    db.exec("UPDATE users SET canUnderwrite=1 WHERE id='approver'");
    const operator = await login('operator'),
      approver = await login('approver'),
      manager = await login('manager');
    const id = await newRequest(operator),
      state = await startReviews(id, operator);
    const legal = state.tasks.find((t) => t.scope === 'legal')!,
      underwriting = state.tasks.find((t) => t.scope === 'underwriting')!;
    expect(legal.instructions).toBe('Check terms and customer wording');
    expect((await reviewDecision(id, legal.id, manager)).status).toBe(422);
    const draftId = await reviewDraft(id, operator);
    expect((await reviewDecision(id, legal.id, manager)).status).toBe(200);
    expect((await reviewDecision(id, legal.id, manager)).status).toBe(409);
    expect(
      db.prepare('SELECT wordingApproved FROM issuance_readiness WHERE requestId=?').get(id)
        ?.wordingApproved,
    ).toBe(1);
    expect(
      db.prepare('SELECT documentId FROM wording_reviews WHERE requestId=?').get(id)?.documentId,
    ).toBe(draftId);
    expect(
      (
        await request(
          `/guarantees/${id}/actions`,
          { action: 'approve', version: version(id), reason: 'Business approval' },
          approver,
        )
      ).status,
    ).toBe(422);
    expect(() => db.prepare("UPDATE requests SET status='payment' WHERE id=?").run(id)).toThrow(
      'REVIEW_APPROVALS_REQUIRED',
    );
    const mine = (await (
      await request('/reviews?scope=mine&status=pending', undefined, approver)
    ).json()) as { items: { id: string }[]; total: number };
    expect(mine.total).toBe(1);
    expect(mine.items[0].id).toBe(underwriting.id);
    expect((await reviewDecision(id, underwriting.id, approver)).status).toBe(200);
    const ready = (await (
      await request(`/guarantees/${id}/reviews`, undefined, operator)
    ).json()) as import('../shared/reviews').ReviewState;
    expect(ready.ready).toBe(1);
    expect(ready.tasks.map((t) => t.actorName)).toEqual(['manager', 'approver']);
    expect(
      (
        await request(
          `/guarantees/${id}/actions`,
          { action: 'approve', version: version(id), reason: 'Business approval' },
          approver,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await request(
          `/guarantees/${id}/actions`,
          { action: 'payment', version: version(id), reason: 'Payment checked' },
          operator,
        )
      ).status,
    ).toBe(200);
  });
  it('returns clarifications to the operator, releases the reservation, and requires a fresh round', async () => {
    const operator = await login('operator'),
      manager = await login('manager'),
      approver = await login('approver');
    const id = await newRequest(operator),
      state = await startReviews(id, operator, [{ scope: 'legal', assigneeId: 'manager' }]);
    expect((await reviewDecision(id, state.tasks[0].id, manager, 'returned')).status).toBe(200);
    expect(db.prepare('SELECT status FROM requests WHERE id=?').get(id)?.status).toBe('draft');
    expect(
      db.prepare("SELECT reservedMinor FROM facility_balances WHERE id='f'").get()?.reservedMinor,
    ).toBe(0);
    const queue = (await (
      await request('/reviews?scope=mine&status=returned', undefined, operator)
    ).json()) as { total: number };
    expect(queue.total).toBe(1);
    expect(
      (
        await request(
          `/guarantees/${id}/draft`,
          { ...input, version: version(id), notes: 'Customer corrected the draft' },
          operator,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await request(
          `/guarantees/${id}/actions`,
          { action: 'submit', version: version(id), reason: 'Corrected request' },
          operator,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await request(
          `/guarantees/${id}/actions`,
          { action: 'approve', version: version(id), reason: 'Business approval' },
          approver,
        )
      ).status,
    ).toBe(422);
    await reviewDraft(id, operator);
    const fresh = await startReviews(id, operator, [{ scope: 'legal', assigneeId: 'manager' }]);
    expect(fresh.history[0].decision).toBe('returned');
    expect((await reviewDecision(id, fresh.tasks[0].id, manager)).status).toBe(200);
    expect((await reviewDecision(id, state.tasks[0].id, manager)).status).toBe(404);
    expect(
      (
        await request(
          `/guarantees/${id}/actions`,
          { action: 'approve', version: version(id), reason: 'Business approval' },
          approver,
        )
      ).status,
    ).toBe(200);
    expect(
      db
        .prepare("SELECT COUNT(*) n FROM events WHERE entityId=? AND action LIKE '%הוחזר להבהרות%'")
        .get(id)?.n,
    ).toBe(1);
  });
  it('preserves both approvals on signed receipts and references, and renews only legal approval for a replacement draft', async () => {
    db.exec("UPDATE users SET canUnderwrite=1 WHERE id='approver'");
    const operator = await login('operator'),
      manager = await login('manager'),
      approver = await login('approver');
    const id = await newRequest(operator);
    const draftId = await reviewDraft(id, operator);
    const initial = await startReviews(id, operator);
    const underwriting = initial.tasks.find((t) => t.scope === 'underwriting')!;
    expect((await reviewDecision(id, underwriting.id, approver)).status).toBe(200);
    expect(
      (await reviewDecision(id, initial.tasks.find((t) => t.scope === 'legal')!.id, manager))
        .status,
    ).toBe(200);
    expect(
      (
        await request(
          `/guarantees/${id}/actions`,
          { action: 'approve', version: version(id), reason: 'Business approval' },
          approver,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await request(
          `/guarantees/${id}/actions`,
          {
            action: 'payment',
            version: version(id),
            reason: 'Bank verified',
            reference: 'REAL-RECEIPT',
          },
          operator,
        )
      ).status,
    ).toBe(200);
    const detailPath = `/guarantees/${id}`;
    const confirm = async (route: string, body: object, status: number) => {
      const response = await request(detailPath + route, body, operator);
      expect(response.status, await response.clone().text()).toBe(status);
    };
    await confirm(
      '/received-signed-document',
      { version: version(id), kind: 'fees', receipt: input.application },
      201,
    );
    await confirm('/received-wording', { version: version(id), receipt: input.application }, 201);
    await confirm(
      '/document-data',
      {
        version: 0,
        requestVersion: version(id),
        data: { ...emptyDocumentData(), agreementReference: 'RECORDED-LATER' },
        reason: 'Added the agreement number',
      },
      200,
    );
    const approvedDocument = await request(
      '/documents',
      {
        entityId: id,
        entityType: 'guarantee',
        name: 'Approved copy',
        kind: 'אישור נוסח',
        url: 'https://example.test/approved-wording',
        version: 1,
      },
      operator,
    );
    expect(approvedDocument.status).toBe(201);
    expect(db.prepare('SELECT status,paymentReference FROM requests WHERE id=?').get(id)).toEqual({
      status: 'ready',
      paymentReference: 'REAL-RECEIPT',
    });
    expect(
      db
        .prepare('SELECT draftId,wordingApproved FROM issuance_readiness WHERE requestId=?')
        .get(id),
    ).toEqual({ draftId, wordingApproved: 1 });
    expect(
      db.prepare('SELECT ready FROM workflow_review_readiness WHERE requestId=?').get(id)?.ready,
    ).toBe(1);
    expect(
      db
        .prepare(
          'SELECT DISTINCT kind FROM current_customer_signatures WHERE requestId=? ORDER BY kind',
        )
        .all(id),
    ).toEqual([{ kind: 'draft' }, { kind: 'fees' }, { kind: 'request' }]);
    await reviewDraft(id, operator, 2);
    expect(
      db.prepare('SELECT ready FROM workflow_review_readiness WHERE requestId=?').get(id)?.ready,
    ).toBe(0);
    expect(
      (
        await request(
          `/guarantees/${id}/reviews`,
          {
            version: version(id),
            reason: 'New round',
            tasks: [{ scope: 'legal', assigneeId: 'manager' }],
          },
          operator,
        )
      ).status,
    ).toBe(422);
    const state = await startReviews(id, manager, [{ scope: 'legal', assigneeId: 'manager' }]);
    expect(db.prepare('SELECT status,paymentReference FROM requests WHERE id=?').get(id)).toEqual({
      status: 'ready',
      paymentReference: 'REAL-RECEIPT',
    });
    expect(state.tasks.find((t) => t.scope === 'underwriting')).toMatchObject({
      id: underwriting.id,
      decision: 'approved',
      current: 1,
    });
    expect(
      (await reviewDecision(id, state.tasks.find((t) => t.scope === 'legal')!.id, manager)).status,
    ).toBe(200);
    db.prepare('UPDATE requests SET notes=? WHERE id=?').run('New underwriting information', id);
    expect(
      db.prepare('SELECT current,ready FROM workflow_review_readiness WHERE requestId=?').get(id),
    ).toEqual({ current: 1, ready: 1 });
  }, 20000);

  it('invalidates only underwriting for each material change and keeps legal approval after a terms rollback', async () => {
    const operator = await login('operator'),
      manager = await login('manager');
    db.exec(
      "INSERT INTO companies(id,name,registration,groupName,industry) VALUES('c2','Another company','987654321','Group','build'); INSERT INTO beneficiaries(id,name,kind) VALUES('b2','Another beneficiary','private');",
    );
    const id = await newRequest(operator);
    await reviewDraft(id, operator);
    const tasks = [
      { scope: 'underwriting', assigneeId: 'manager' },
      { scope: 'legal', assigneeId: 'manager' },
    ];
    const initial = await startReviews(id, operator, tasks);
    const legal = initial.tasks.find((t) => t.scope === 'legal')!;
    expect((await reviewDecision(id, legal.id, manager)).status).toBe(200);
    let underwriting = initial.tasks.find((t) => t.scope === 'underwriting')!;
    expect((await reviewDecision(id, underwriting.id, manager)).status).toBe(200);
    const mutate = [
      ['type', 'performance', 'bid'],
      ['principalMinor', input.principalMinor, input.principalMinor - 100],
      ['startsOn', input.startsOn, '2027-01-02'],
      ['endsOn', input.endsOn, '2027-07-02'],
      ['companyId', input.companyId, 'c2'],
      ['beneficiaryId', input.beneficiaryId, 'b2'],
      ['additionalBeneficiaryIds', '[]', '["b2"]'],
    ] as const;
    const statuses = () =>
      db
        .prepare('SELECT scope,current FROM current_review_tasks WHERE requestId=? ORDER BY scope')
        .all(id);
    for (const [field, previous, revised] of mutate) {
      const update = db.prepare(`UPDATE requests SET ${field}=? WHERE id=?`);
      update.run(revised, id);
      expect(statuses(), field).toEqual([
        { scope: 'legal', current: 1 },
        { scope: 'underwriting', current: 0 },
      ]);
      update.run(previous, id);
      expect(statuses(), field).toEqual([
        { scope: 'legal', current: 1 },
        { scope: 'underwriting', current: 0 },
      ]);
      const renewed = await startReviews(id, operator, [tasks[0]]);
      expect(renewed.tasks.find((t) => t.scope === 'legal')).toMatchObject({
        id: legal.id,
        current: 1,
      });
      underwriting = renewed.tasks.find((t) => t.scope === 'underwriting')!;
      expect((await reviewDecision(id, underwriting.id, manager)).status).toBe(200);
    }
  }, 20000);
  it('enforces reviewer scopes, assignment, independent approval and active accounts', async () => {
    const operator = await login('operator'),
      approver = await login('approver'),
      manager = await login('manager'),
      admin = await login('admin'),
      viewer = await login('viewer');
    const id = await newRequest(operator);
    expect(
      (
        await request(
          `/guarantees/${id}/reviews`,
          {
            version: version(id),
            reason: 'Invalid reviewer',
            tasks: [{ scope: 'underwriting', assigneeId: 'approver' }],
          },
          operator,
        )
      ).status,
    ).toBe(422);
    db.exec("UPDATE users SET canUnderwrite=1 WHERE id='approver'");
    const state = await startReviews(id, operator, [
      { scope: 'underwriting', assigneeId: 'approver' },
    ]);
    expect((await reviewDecision(id, state.tasks[0].id, viewer)).status).toBe(403);
    db.exec("UPDATE users SET canUnderwrite=0 WHERE id='approver'");
    expect((await reviewDecision(id, state.tasks[0].id, approver)).status).toBe(403);
    expect((await reviewDecision(id, state.tasks[0].id, manager)).status).toBe(200);
    const own = await newRequest(admin),
      ownState = await startReviews(own, admin, [{ scope: 'underwriting', assigneeId: 'admin' }]);
    expect((await reviewDecision(own, ownState.tasks[0].id, admin)).status).toBe(200);
    expect(
      (
        await request(
          `/guarantees/${id}/reviews`,
          {
            version: version(id),
            reason: 'Unauthorized setup',
            tasks: [{ scope: 'legal', assigneeId: 'manager' }],
          },
          viewer,
        )
      ).status,
    ).toBe(403);
  });
  it('allows existing guarantee amendments on Run-Off, blocks new issuance and cancellation with exposure', async () => {
    const operator = await login('operator'),
      approver = await login('approver'),
      manager = await login('manager');
    const id = await issuedFixture(operator, approver);
    db.exec("UPDATE facilities SET status='runoff' WHERE id='f'");
    expect((await request('/guarantees', input, operator)).status).toBe(422);
    const amendment = await startAmendment(id, manager, 200000);
    await amendmentDocument(amendment.id, 'טופס בקשת שינוי חתום', operator);
    expect((await amendmentAction(amendment.id, 'submit', manager)).status).toBe(200);
    expect(() => db.exec("UPDATE facilities SET status='cancelled' WHERE id='f'")).toThrow(
      'FACILITY_HAS_GUARANTEES',
    );
    const f = (await (await request('/facilities/f', undefined, manager)).json()) as {
      facility: Record<string, unknown>;
    };
    expect(
      (
        await request(
          '/facilities/f',
          {
            ...f.facility,
            status: 'cancelled',
            insuredMinor: 0,
            underwritingNotes: '',
            reason: 'Close line',
          },
          manager,
        )
      ).status,
    ).toBe(422);
    expect(
      (
        (await (await request('/facilities?status=runoff', undefined, manager)).json()) as {
          total: number;
        }
      ).total,
    ).toBe(1);
  });
  it('blocks initial reserved issuance after Run-Off and reports expired facilities by business date', async () => {
    const operator = await login('operator'),
      approver = await login('approver');
    const id = await newRequest(operator);
    db.exec("UPDATE facilities SET status='runoff' WHERE id='f'");
    expect(
      (
        await request(
          `/guarantees/${id}/actions`,
          { action: 'approve', version: version(id), reason: 'Business approval' },
          approver,
        )
      ).status,
    ).toBe(422);
    expect(() => db.prepare("UPDATE requests SET status='payment' WHERE id=?").run(id)).toThrow(
      'FACILITY_CLOSED_TO_ISSUANCE',
    );
    db.exec("UPDATE facilities SET expiresOn='2000-01-01' WHERE id='f'");
    expect(
      (
        (await (await request('/facilities?status=expired', undefined, operator)).json()) as {
          total: number;
        }
      ).total,
    ).toBe(1);
    expect(
      (
        (await (await request('/facilities?status=runoff', undefined, operator)).json()) as {
          total: number;
        }
      ).total,
    ).toBe(0);
  });
  it('persists separately assigned reviewer permissions through the administrator account editor', async () => {
    const admin = await login('admin');
    const r = await request(
      '/users/approver',
      {
        name: 'Underwriter',
        role: 'approver',
        active: true,
        version: 1,
        reason: 'Assign underwriting review',
        canUnderwrite: true,
        canReviewLegal: false,
      },
      admin,
    );
    expect(r.status, await r.clone().text()).toBe(200);
    const cookie = await login('approver');
    const session = (await (await request('/auth/session', undefined, cookie)).json()) as {
      user: { canUnderwrite: number; canReviewLegal: number };
    };
    expect(session.user.canUnderwrite).toBe(1);
    expect(session.user.canReviewLegal).toBe(0);
    const account = db.prepare("SELECT version FROM users WHERE id='approver'").get()!;
    expect(
      (
        await request(
          '/users/approver',
          {
            name: 'Renamed',
            role: 'approver',
            active: true,
            version: account.version,
            reason: 'Keep reviewer flags',
          },
          admin,
        )
      ).status,
    ).toBe(200);
    expect(
      db.prepare("SELECT canUnderwrite FROM users WHERE id='approver'").get()?.canUnderwrite,
    ).toBe(1);
  });
});

describe('Manager-only Excel exports', () => {
  const endpoints = [
    '/export',
    '/tracking-export',
    '/facilities?export=true',
    '/commissions?export=true',
    '/agent-settlements?method=quarterAccrued&month=2026-10&export=true',
    '/reports/credit-conversion?export=true',
  ];
  it('rejects every bulk export for viewers, operators and approvers at the API boundary', async () => {
    for (const role of ['viewer', 'operator', 'approver']) {
      const cookie = await login(role);
      for (const path of endpoints) {
        const r = await request(path, undefined, cookie);
        expect(r.status, `${role}: ${path}`).toBe(403);
      }
      for (const path of [
        '/guarantees',
        '/facilities',
        '/commissions',
        '/reports/credit-conversion',
      ])
        expect((await request(path, undefined, cookie)).status, `${role}: ${path}`).toBe(200);
    }
    expect(db.prepare("SELECT COUNT(*) n FROM events WHERE entityType='export'").get()?.n).toBe(0);
  });
  it('allows managers and administrators to export with an audit trail', async () => {
    for (const role of ['manager', 'admin']) {
      const cookie = await login(role);
      for (const path of endpoints) {
        const r = await request(path, undefined, cookie);
        expect(r.status, `${role}: ${path} ${await r.clone().text()}`).toBe(200);
      }
    }
    expect(db.prepare("SELECT COUNT(*) n FROM events WHERE entityType='export'").get()?.n).toBe(
      endpoints.length * 2,
    );
  });
  it('keeps operational document generation and payment notices available without Excel permission', async () => {
    for (const role of ['operator', 'approver']) {
      const cookie = await login(role);
      const created = await request(
        '/guarantees',
        { ...input, contractNumber: 'DOCUMENT-TEST' },
        cookie,
      );
      expect(created.status).toBe(201);
      const { id } = (await created.json()) as { id: string };
      expect((await request(`/guarantees/${id}/payment-notice`, undefined, cookie)).status).toBe(
        200,
      );
      const generated = await request(
        `/guarantees/${id}/generate-document`,
        { kind: 'fees', version: 1, profileVersion: 0 },
        cookie,
      );
      expect(generated.status, await generated.clone().text()).toBe(201);
      expect((await request('/export', undefined, cookie)).status).toBe(403);
    }
  });
});

describe('admin role preview API', () => {
  it('allows manager preview, preserves the actual manager identity and prevents admin access', async () => {
    const cookie = await login('manager');
    const headers = { 'X-Bonuss-Preview-Role': 'viewer' };
    const previewRequest = (path: string, body?: unknown) =>
      request(path, body, cookie, 'http://localhost', headers);
    expect(
      ((await (await previewRequest('/bootstrap')).json()) as { user: { role: string } }).user.role,
    ).toBe('viewer');
    expect((await previewRequest('/audit')).status).toBe(403);
    expect((await previewRequest('/users')).status).toBe(403);
    expect((await previewRequest('/companies', { name: 'Never created' })).status).toBe(403);
    expect(
      ((await (await previewRequest('/auth/session')).json()) as { user: { role: string } }).user
        .role,
    ).toBe('manager');
    expect(
      (
        await request('/bootstrap', undefined, cookie, 'http://localhost', {
          'X-Bonuss-Preview-Role': 'admin',
        })
      ).status,
    ).toBe(400);
    expect((await request('/users', undefined, cookie)).status).toBe(403);
    expect((await request('/audit', undefined, cookie)).status).toBe(200);
    expect(db.prepare("SELECT role FROM users WHERE id='manager'").get()?.role).toBe('manager');
  });
  it('enforces simulated permissions, blocks writes and restores the real administrator', async () => {
    const cookie = await login('admin');
    const headers = { 'X-Bonuss-Preview-Role': 'viewer' };
    const previewRequest = (path: string, body?: unknown) =>
      request(path, body, cookie, 'http://localhost', headers);
    expect(
      ((await (await previewRequest('/bootstrap')).json()) as { user: { role: string } }).user.role,
    ).toBe('viewer');
    expect((await previewRequest('/users')).status).toBe(403);
    expect((await previewRequest('/export')).status).toBe(403);
    expect((await previewRequest('/companies', { name: 'Never created' })).status).toBe(403);
    expect(db.prepare('SELECT COUNT(*) n FROM companies').get()?.n).toBe(1);
    expect(
      ((await (await previewRequest('/auth/session')).json()) as { user: { role: string } }).user
        .role,
    ).toBe('admin');
    expect((await request('/users', undefined, cookie)).status).toBe(200);
    expect(db.prepare("SELECT role FROM users WHERE id='admin'").get()?.role).toBe('admin');
    expect((await previewRequest('/auth/logout', {})).status).toBe(200);
    expect((await request('/bootstrap', undefined, cookie)).status).toBe(401);
  });
  it('rejects forged preview headers from non-admin accounts', async () => {
    const cookie = await login('operator');
    const response = await request('/bootstrap', undefined, cookie, 'http://localhost', {
      'X-Bonuss-Preview-Role': 'manager',
    });
    expect(response.status).toBe(403);
    expect((await request('/bootstrap', undefined, cookie)).status).toBe(200);
  });
});

describe('document fee ceiling', () => {
  it('saves a negotiated cap, rejects caps below minimum and preserves existing pricing', async () => {
    db.exec("UPDATE facilities SET minDocumentFeeMinor=100 WHERE id='f'");
    const operator = await login('operator'),
      manager = await login('manager');
    const created = await request('/guarantees', input, operator);
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const oldPricing = String(
      db.prepare('SELECT pricing FROM requests WHERE id=?').get(id)?.pricing,
    );
    const version = Number(
      db.prepare("SELECT version FROM facilities WHERE id='f'").get()?.version,
    );
    const pricing = {
      version,
      reason: 'Agreed document fee limit',
      rules: [],
      basis: 360,
      utilizationTiming: 'after',
      documentFeeTiers: [{ upToMinor: null, rateBps: 15 }],
    };
    expect(
      (await request('/facilities/f/pricing', { ...pricing, maxDocumentFeeMinor: 50 }, manager))
        .status,
    ).toBe(422);
    expect(
      (await request('/facilities/f/pricing', { ...pricing, maxDocumentFeeMinor: 450000 }, manager))
        .status,
    ).toBe(200);
    expect(
      db.prepare("SELECT maxDocumentFeeMinor FROM facilities WHERE id='f'").get()
        ?.maxDocumentFeeMinor,
    ).toBe(450000);
    expect(String(db.prepare('SELECT pricing FROM requests WHERE id=?').get(id)?.pricing)).toBe(
      oldPricing,
    );
  });
});

describe('editable industry sectors', () => {
  it('lets managers add and disable a sector while preserving existing requests', async () => {
    const manager = await login('manager'),
      operator = await login('operator');
    const payload = { name: 'ענף בדיקה', active: true, version: null, reason: 'תנאי רשימה חדשים' };
    expect((await request('/industry-sectors', payload, operator)).status).toBe(403);
    expect((await request('/industry-sectors', payload, manager)).status).toBe(200);
    const created = await request(
      '/guarantees',
      { ...input, industrySector: payload.name },
      operator,
    );
    expect(created.status, await created.clone().text()).toBe(201);
    const { id } = (await created.json()) as { id: string };
    expect(
      (await request('/industry-sectors', { ...payload, active: false, version: 1 }, manager))
        .status,
    ).toBe(200);
    expect(
      (await request('/guarantees', { ...input, industrySector: payload.name }, operator)).status,
    ).toBe(422);
    expect(
      db.prepare('SELECT industrySector FROM requests WHERE id=?').get(id)?.industrySector,
    ).toBe(payload.name);
    const bootstrap = (await (await request('/bootstrap', undefined, operator)).json()) as {
      industrySectors: string[];
    };
    expect(bootstrap.industrySectors).not.toContain(payload.name);
  });
});

describe('network document references', () => {
  it('stores a Windows share path and rejects executable links', async () => {
    const operator = await login('operator');
    const create = await request(
      '/guarantees',
      { ...input, folderUrl: String.raw`\\server\guarantees\case` },
      operator,
    );
    expect(create.status, await create.clone().text()).toBe(201);
    const { id } = (await create.json()) as { id: string };
    expect(db.prepare('SELECT folderUrl FROM requests WHERE id=?').get(id)?.folderUrl).toBe(
      String.raw`\\server\guarantees\case`,
    );
    const doc = {
      entityType: 'guarantee',
      entityId: id,
      name: 'signed',
      kind: 'טופס בקשה חתום',
      version: 1,
      url: String.raw`\\server\guarantees\signed.pdf`,
    };
    expect((await request('/documents', doc, operator)).status).toBe(201);
    expect(
      (await request('/documents', { ...doc, name: 'bad', url: 'javascript:alert(1)' }, operator))
        .status,
    ).toBe(422);
  });
});

describe('new request parties and indexation', () => {
  it('records additional beneficiaries and an official base atomically and finds them in search', async () => {
    const operator = await login('operator');
    db.exec(`INSERT INTO beneficiaries(id,name,kind) VALUES('b2','Second beneficiary','private'),('b3','Third beneficiary','private');
      INSERT INTO index_values(id,seriesCode,period,base,value,fetchedAt,sourceUrl) VALUES('base','120010','2025-01','2024',100,'2026-01-01','https://api.cbs.gov.il/'),('latest','120010','2026-01','2024',110,'2026-02-01','https://api.cbs.gov.il/');`);
    const created = await request(
      '/guarantees',
      { ...input, additionalBeneficiaryIds: ['b2', 'b3'], initialIndexBaseId: 'base' },
      operator,
    );
    expect(created.status, await created.clone().text()).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const saved = db
      .prepare(
        'SELECT principalMinor,indexedMinor,additionalBeneficiaryIds FROM requests WHERE id=?',
      )
      .get(id);
    expect(saved?.principalMinor).toBe(100000);
    expect(saved?.indexedMinor).toBe(110000);
    expect(JSON.parse(String(saved?.additionalBeneficiaryIds))).toEqual(['b2', 'b3']);
    expect(
      db.prepare('SELECT baseValueId FROM index_components WHERE requestId=?').get(id)?.baseValueId,
    ).toBe('base');
    const found = await request('/guarantees?search=Second%20beneficiary', undefined, operator);
    expect(found.status).toBe(200);
    expect(JSON.stringify(await found.json())).toContain(id);
    expect(
      (await request('/guarantees', { ...input, additionalBeneficiaryIds: ['b', 'b2'] }, operator))
        .status,
    ).toBe(422);
    expect(
      (await request('/guarantees', { ...input, additionalBeneficiaryIds: ['missing'] }, operator))
        .status,
    ).toBe(422);
    expect(
      (await request('/guarantees', { ...input, initialIndexBaseId: 'missing' }, operator)).status,
    ).toBe(422);
  });
});

describe('received signed application', () => {
  it('records a folder link and its verified application signature in one operation', async () => {
    const operator = await login('operator');
    const created = await request('/guarantees', input, operator);
    const { id } = (await created.json()) as { id: string };
    const reference = String.raw`\\server\guarantees\signed applications`;
    const receipt = { ...input.application, reference };
    const endpoint = `/guarantees/${id}/received-application`;
    expect(
      (await request(endpoint, { version: 1, receipt: { ...receipt, verified: false } }, operator))
        .status,
    ).toBe(422);
    expect((await request(endpoint, { version: 2, receipt }, operator)).status).toBe(409);
    const saved = await request(endpoint, { version: 1, receipt }, operator);
    expect(saved.status, await saved.clone().text()).toBe(201);
    expect(
      db
        .prepare(
          "SELECT d.url FROM current_customer_signatures s JOIN documents d ON d.id=s.documentId WHERE s.requestId=? AND s.kind='request'",
        )
        .all(id),
    ).toEqual([{ url: reference }]);
    expect(
      db.prepare('SELECT count(*) n FROM documents WHERE entityId=? AND url=?').get(id, reference)
        ?.n,
    ).toBe(2);
  });
  it('verifies an uploaded or linked signed request without generating a Word template', async () => {
    const operator = await login('operator');
    const created = await request('/guarantees', input, operator);
    const { id } = (await created.json()) as { id: string };
    const document = await request(
      '/documents',
      {
        entityType: 'guarantee',
        entityId: id,
        name: 'בקשה חתומה',
        kind: 'טופס בקשה חתום',
        url: String.raw`\\server\signed.pdf`,
        version: 1,
      },
      operator,
    );
    expect(document.status).toBe(201);
    const { id: documentId } = (await document.json()) as { id: string };
    const saved = await request(
      `/guarantees/${id}/received-application`,
      {
        version: 1,
        documentId,
        signerName: 'לקוח',
        signedOn: today(),
        verified: true,
        reason: 'החתימה נבדקה',
      },
      operator,
    );
    expect(saved.status, await saved.clone().text()).toBe(201);
    expect(
      db
        .prepare(
          "SELECT count(*) n FROM current_customer_signatures WHERE requestId=? AND kind='request'",
        )
        .get(id)?.n,
    ).toBe(1);
  });
});

describe('automatic request form drafts', () => {
  it('isolates drafts per user and closes the draft atomically when the request is created', async () => {
    const operator = await login('operator'),
      manager = await login('manager');
    const draftId = crypto.randomUUID();
    expect(
      (
        await request(
          '/request-form-draft',
          { id: draftId, revision: 1, data: { form: { notes: 'partial' } } },
          operator,
        )
      ).status,
    ).toBe(200);
    const own = (await (await request('/request-form-draft', undefined, operator)).json()) as {
      draft: { id: string };
    };
    const other = (await (await request('/request-form-draft', undefined, manager)).json()) as {
      draft: unknown;
    };
    expect(own.draft.id).toBe(draftId);
    expect(other.draft).toBeNull();
    const created = await request('/guarantees', { ...input, formDraftId: draftId }, operator);
    expect(created.status, await created.clone().text()).toBe(201);
    await request(
      '/request-form-draft',
      { id: draftId, revision: 2, data: { form: { notes: 'late' } } },
      operator,
    );
    expect(
      (
        (await (await request('/request-form-draft', undefined, operator)).json()) as {
          draft: unknown;
        }
      ).draft,
    ).toBeNull();
  });
});

describe('client document verification audit', () => {
  it('requires a signed application and explicit claim days before allocating capacity', async () => {
    const operator = await login('operator');
    for (const patch of [
      { application: undefined },
      { claimDays: undefined },
      { application: { ...input.application, verified: false } },
      { application: { ...input.application, signedOn: '2099-01-01' } },
    ]) {
      expect((await request('/guarantees', { ...input, ...patch }, operator)).status).toBe(422);
    }
    expect(db.prepare('SELECT count(*) n FROM requests').get()?.n).toBe(0);
    expect(db.prepare('SELECT count(*) n FROM documents').get()?.n).toBe(0);
    expect((await request('/guarantees', input, await login('viewer'))).status).toBe(403);
  });
  it('receives an uploaded application atomically and keeps signatures and file bytes private', async () => {
    const operator = await login('operator');
    const file = {
      name: 'signed.pdf',
      mime: 'application/pdf',
      base64: Buffer.from('%PDF-1.4\nQA document\n%%EOF').toString('base64'),
    };
    const bad = await request(
      '/guarantees',
      {
        ...input,
        application: {
          ...input.application,
          reference: '',
          file: { ...file, base64: Buffer.from('not a PDF').toString('base64') },
        },
      },
      operator,
    );
    expect(bad.status).toBe(422);
    expect(db.prepare('SELECT count(*) n FROM requests').get()?.n).toBe(0);
    const response = await request(
      '/guarantees',
      { ...input, application: { ...input.application, reference: '', file } },
      operator,
    );
    expect(response.status, await response.clone().text()).toBe(201);
    const { id } = (await response.json()) as { id: string };
    const signature = db
      .prepare("SELECT * FROM current_customer_signatures WHERE requestId=? AND kind='request'")
      .get(id)!;
    expect(signature.signerName).toBe('Test customer');
    expect(
      db
        .prepare('SELECT size FROM document_files WHERE documentId=?')
        .get(signature.documentId as string)?.size,
    ).toBe(Buffer.from(file.base64, 'base64').length);
    expect((await request(`/documents/${signature.documentId}/file`)).status).toBe(401);
    expect(
      (await request(`/documents/${signature.documentId}/file`, undefined, operator)).status,
    ).toBe(200);
    expect(
      JSON.stringify(db.prepare('SELECT * FROM events WHERE entityId=?').all(id)),
    ).not.toContain(file.base64);
    const details = (await (await request(`/guarantees/${id}`, undefined, operator)).json()) as {
      workflow: { readyToIssue: boolean; items: { id: string; done: boolean }[] };
    };
    expect(details.workflow.readyToIssue).toBe(false);
    expect(details.workflow.items.find((i) => i.id === 'request')?.done).toBe(true);
    expect(details.workflow.items.find((i) => i.id === 'draft')?.done).toBe(false);
  });
  it('receives signed wording without bypassing review, rejects a stale request and exposes current blockers', async () => {
    const operator = await login('operator');
    const created = await request('/guarantees', input, operator);
    const { id } = (await created.json()) as { id: string };
    const received = await request(
      `/guarantees/${id}/received-wording`,
      { version: 1, receipt: input.application },
      operator,
    );
    expect(received.status, await received.clone().text()).toBe(201);
    expect(
      db
        .prepare(
          "SELECT count(*) n FROM current_customer_signatures WHERE requestId=? AND kind='draft'",
        )
        .get(id)?.n,
    ).toBe(1);
    expect(
      db.prepare('SELECT wordingApproved FROM issuance_readiness WHERE requestId=?').get(id)
        ?.wordingApproved,
    ).toBe(0);
    const count = db.prepare('SELECT count(*) n FROM documents').get()?.n;
    expect(
      (
        await request(
          `/guarantees/${id}/received-wording`,
          { version: 99, receipt: input.application },
          operator,
        )
      ).status,
    ).toBe(409);
    expect(db.prepare('SELECT count(*) n FROM documents').get()?.n).toBe(count);
  });
  it('detects concurrent autosave conflicts and does not claim a discarded draft was saved', async () => {
    const operator = await login('operator'),
      manager = await login('manager');
    const id = crypto.randomUUID();
    const save = (revision: number, expectedRevision: number, cookie = operator) =>
      request(
        '/request-form-draft',
        { id, revision, expectedRevision, data: { form: { notes: String(revision) } } },
        cookie,
      );
    expect((await save(1, 0)).status).toBe(200);
    expect((await save(2, 1, manager)).status).toBe(409);
    expect((await save(2, 1)).status).toBe(200);
    expect((await save(3, 1)).status).toBe(409);
    expect(
      JSON.parse(
        String(db.prepare('SELECT dataJson FROM request_form_drafts WHERE id=?').get(id)?.dataJson),
      ).form.notes,
    ).toBe('2');
    await request('/request-form-draft/discard', { id }, operator);
    expect((await save(4, 2)).status).toBe(409);
    expect(
      db.prepare('SELECT dataJson FROM request_form_drafts WHERE id=?').get(id)?.dataJson,
    ).toBe('{}');
  });
});
