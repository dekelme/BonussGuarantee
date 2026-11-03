import { describe, it, expect } from 'vitest';
import {
  price,
  indexedAmount,
  nextStatus,
  validateFacility,
  requestSchema,
  availableActions,
  safeUrl,
  type Guarantee,
  type Facility,
  type RequestInput,
} from '../shared/domain';
import { summarize } from '../server/portfolio';
const facility: Facility = {
  id: 'f1',
  name: 'test',
  companyId: 'parent',
  companyName: 'test',
  companyIds: ['parent', 'child'],
  limitMinor: 10000000,
  currency: 'ILS',
  expiresOn: '2099-12-31',
  status: 'active',
  minMinor: 100,
  maxMinor: 10000000,
  maxDays: 1095,
  allowedTypes: ['performance'],
  annualRateBps: 150,
  minFeeMinor: 1000,
  documentFeeMinor: 100,
  vatBps: 1800,
  activeMinor: 7000000,
  reservedMinor: 2000000,
  availableMinor: 1000000,
  exposureMinor: 7500000,
  version: 1,
};
const request: RequestInput = {
  outsideCompanyAcknowledged: false,
  industrySector: '',
  industryOther: '',
  creditClass: '',
  facilityId: 'f1',
  companyId: 'child',
  beneficiaryId: 'b',
  type: 'performance',
  principalMinor: 500000,
  startsOn: '2098-01-01',
  endsOn: '2098-12-31',
  releaseOn: '2098-12-31',
  claimDays: 0,
  contractNumber: '',
  folderUrl: '',
  crmReference: '',
  notes: '',
  fronterId: null,
};
describe('Business rules', () => {
  it('accepts secure links and full network paths but rejects executable or insecure URLs', () => {
    for (const path of [
      '',
      'https://example.test/folder',
      String.raw`\\server\share\folder`,
      String.raw`Z:\folder\file.pdf`,
    ])
      expect(safeUrl.safeParse(path).success).toBe(true);
    for (const path of ['javascript:alert(1)', 'http://example.test/file', 'not a full path'])
      expect(safeUrl.safeParse(path).success).toBe(false);
  });
  it('allows amendments on Run-Off lines but never initial issuance, even with an existing reservation', () => {
    const f = { ...facility, status: 'runoff' };
    expect(validateFacility(request, f, request.principalMinor).some((c) => !c.pass)).toBe(true);
    expect(
      validateFacility(request, f, request.principalMinor, { existingGuarantee: true }).every(
        (c) => c.pass,
      ),
    ).toBe(true);
    expect(
      validateFacility(request, { ...f, expiresOn: '2000-01-01' }, request.principalMinor, {
        existingGuarantee: true,
      }).some((c) => !c.pass),
    ).toBe(true);
  });
  it('enforces document minimum above both fixed and tiered fees', () => {
    const p = price(100000, '2026-01-01', '2026-01-02', {
      ...facility,
      minFeeMinor: 5000,
      documentFeeMinor: 100,
      minDocumentFeeMinor: 10000,
      documentFeeTiers: [{ upToMinor: null, rateBps: 20 }],
    });
    expect(p.feeMinor).toBe(5000);
    expect(p.documentFeeMinor).toBe(10000);
    expect(p.minDocumentFeeMinor).toBe(10000);
    expect(p.totalMinor).toBe(17700);
  });
  it('caps document fees at the agreed maximum, without changing uncapped agreements', () => {
    const terms = {
      ...facility,
      minDocumentFeeMinor: 10000,
      documentFeeTiers: [{ upToMinor: null, rateBps: 15 }],
    };
    const uncapped = price(500000000, '2026-01-01', '2026-07-01', terms);
    const capped = price(500000000, '2026-01-01', '2026-07-01', {
      ...terms,
      maxDocumentFeeMinor: 450000,
    });
    expect(uncapped.documentFeeMinor).toBe(750000);
    expect(capped.documentFeeMinor).toBe(450000);
    expect(capped.maxDocumentFeeMinor).toBe(450000);
    expect(capped.vatMinor).toBe(Math.round((capped.feeMinor + 450000) * 0.18));
    expect(
      price(100000, '2026-01-01', '2026-07-01', { ...terms, maxDocumentFeeMinor: 450000 })
        .documentFeeMinor,
    ).toBe(10000);
  });
  it('exposes external-number updates to operators without granting sensitive actions', () => {
    expect(availableActions('active', 'operator')).toEqual(['external']);
    expect(availableActions('active', 'viewer')).toEqual([]);
    expect(availableActions('active', 'manager')).toContain('amend');
  });
  it('counts active guarantees separately from retained exposure and excludes unavailable lines from capacity', () => {
    const g = (status: Guarantee['status'], principalMinor: number) =>
      ({
        ...request,
        id: status,
        number: status,
        status,
        principalMinor,
        indexedMinor: principalMinor,
        releasedAt: null,
        pricing: price(principalMinor, request.startsOn, request.endsOn, facility),
        createdAt: '2026-10-11',
        companyName: 'company',
        externalNumber: '',
        facilityName: 'test',
        beneficiaryName: 'test',
        currency: 'ILS',
        createdBy: 'operator',
        approvedBy: null,
        paymentReference: '',
        outsideCompanyAcknowledged: 0,
        version: 1,
      }) as Guarantee;
    const result = summarize(
      [g('active', 100), g('expired', 200), g('claimed', 300)],
      [
        facility,
        { ...facility, id: 'closed', status: 'cancelled' },
        { ...facility, id: 'lapsed', expiresOn: '2026-01-01' },
      ],
      '2026-10-05',
    );
    expect(result.activeCount).toBe(1);
    expect(result.activeMinor).toBe(600);
    expect(result.activeFacilityCount).toBe(1);
    expect(result.totalFacilitiesMinor).toBe(facility.limitMinor);
    expect(result.availableMinor).toBe(facility.availableMinor);
  });
  it('AC01 permits a child only when linked to the facility', () => {
    expect(validateFacility(request, facility).every((c) => c.pass)).toBe(true);
    expect(validateFacility({ ...request, companyId: 'unrelated' }, facility)[0].pass).toBe(false);
  });
  it('rejects over-capacity but excludes the current reservation when revalidating', () => {
    expect(
      validateFacility({ ...request, principalMinor: 2000000 }, facility).some((c) => !c.pass),
    ).toBe(true);
    expect(
      validateFacility({ ...request, principalMinor: 2000000 }, facility, 2000000).every(
        (c) => c.pass,
      ),
    ).toBe(true);
  });
  it('AC04/05 weighted indexation has a principal floor', () => {
    expect(
      indexedAmount(100000, [
        { weight: 80, base: 100, current: 110 },
        { weight: 20, base: 100, current: 120 },
      ]),
    ).toBe(112000);
    expect(indexedAmount(100000, [{ weight: 100, base: 100, current: 90 }])).toBe(100000);
  });
  it('rejects missing, negative and incorrectly weighted indices', () => {
    expect(() => indexedAmount(100, [])).toThrow();
    expect(() => indexedAmount(100, [{ weight: 80, base: 100, current: 100 }])).toThrow();
    expect(() => indexedAmount(100, [{ weight: 100, base: 0, current: 100 }])).toThrow();
  });
  it('AC07 prices a 365-day period in integer minor currency units', () => {
    const p = price(1000000, '2027-01-01', '2027-12-31', { ...facility, pricingBasis: 365 });
    expect(p.days).toBe(365);
    expect(p.feeMinor).toBe(15000);
    expect(p.totalMinor).toBe(17818);
    expect(p.vatMinor).toBe(2718);
  });
  it('minimum fee and document fee are distinct', () => {
    const p = price(1000, '2027-01-01', '2027-01-01', facility);
    expect(p.minimumApplied).toBe(true);
    expect(p.feeMinor).toBe(1000);
    expect(p.totalMinor).toBe(1298);
  });
  it('rejects invalid dates and insecure document links', () => {
    expect(requestSchema.safeParse({ ...request, releaseOn: '2097-01-01' }).success).toBe(false);
    expect(requestSchema.safeParse({ ...request, folderUrl: 'javascript:alert(1)' }).success).toBe(
      false,
    );
  });
  it('cannot issue without payment and readiness', () => {
    expect(() => nextStatus('approval', 'issue', 'manager')).toThrow();
    expect(nextStatus('ready', 'issue', 'operator')).toBe('active');
  });
  it('viewer and administrator cannot approve business requests', () => {
    expect(() => nextStatus('approval', 'approve', 'viewer')).toThrow();
    expect(nextStatus('approval', 'approve', 'admin')).toBe('payment');
    expect(nextStatus('approval', 'approve', 'approver')).toBe('payment');
  });
  it('only a manager may release capacity', () => {
    expect(() => nextStatus('active', 'return', 'operator')).toThrow();
    expect(nextStatus('active', 'return', 'manager')).toBe('returned');
  });
  it('does not mix reserved and actual utilization', () => {
    const p = summarize([], [], '2026-10-04');
    expect(p.activeMinor).toBe(0);
    expect(p.durationYears).toBe(0);
    expect(p.runoff).toHaveLength(8);
  });
});
