import { today, guaranteeTypes, type Guarantee } from '../shared/domain';
import type { DocumentData } from '../shared/document-workflow';
const amount = (minor: number) =>
  new Intl.NumberFormat('he-IL', { maximumFractionDigits: 2 }).format(minor / 100);
const date = (s: string) => s.split('-').reverse().join('/');
export async function guaranteeIndexBases(db: D1Database, requestId: string) {
  const { results } = await db
    .prepare(
      'SELECT s.name,v.period,v.value,c.weightBps FROM index_components c JOIN index_values v ON v.id=c.baseValueId JOIN index_series s ON s.code=v.seriesCode WHERE c.requestId=? ORDER BY c.rowid',
    )
    .bind(requestId)
    .all<{ name: string; period: string; value: number; weightBps: number }>();
  return results;
}
export async function documentFields(
  db: D1Database,
  g: Guarantee,
  p: DocumentData,
): Promise<Record<string, string>> {
  const agreementReference = p.agreementReference || g.contractNumber;
  const owner = await db
    .prepare('SELECT name,registration FROM companies WHERE id=?')
    .bind(g.ownerId ?? g.companyId)
    .first<{ name: string; registration: string }>();
  const company = await db
    .prepare('SELECT name,registration FROM companies WHERE id=?')
    .bind(g.companyId)
    .first<{ name: string; registration: string }>();
  const b = await db
    .prepare('SELECT address FROM beneficiaries WHERE id=?')
    .bind(g.beneficiaryId)
    .first<{ address: string }>();
  const bases = await guaranteeIndexBases(db, g.id);
  const indexation = bases.length
    ? bases.map((b) => b.name + ' (' + b.weightBps / 100 + '%)').join('; ')
    : 'ללא הצמדה';
  const baseIndex = bases.length ? bases.map((b) => b.period + ': ' + b.value).join('; ') : 'לא חל';
  const fields: Record<string, string> = {
    date: date(today()),
    reference: p.wordingReference || g.externalNumber || g.number || 'בקשה ' + g.id.slice(0, 8),
    contractNumber: agreementReference || '________',
    principal: amount(g.pricing.principalMinor),
    principalCurrency: amount(g.principalMinor) + ' ' + g.currency,
    indexation,
    baseIndex,
    indexationFull: indexation + (bases.length ? ' · ' + baseIndex : ''),
    startsOn: date(g.startsOn),
    endsOn: date(g.endsOn),
    period:
      date(g.startsOn) +
      ' – ' +
      date(g.endsOn) +
      ' (' +
      g.pricing.days +
      ' ימים; בסיס ' +
      g.pricing.basis +
      ')',
    annualRate: String(g.pricing.annualRateBps / 100),
    fee: amount(g.pricing.feeMinor),
    documentFee: amount(g.pricing.documentFeeMinor),
    feeTotal: amount(g.pricing.feeMinor + g.pricing.documentFeeMinor),
    reconciliationNote: g.pricing.minDocumentFeeMinor
      ? 'מינימום לעריכת מסמכים לפי ההסכם: ' +
        amount(g.pricing.minDocumentFeeMinor) +
        ' ₪ לפני מע״מ.'
      : '',
    minFee:
      g.pricing.minFeeMinor !== undefined
        ? amount(g.pricing.minFeeMinor)
        : g.pricing.minimumApplied
          ? amount(g.pricing.feeMinor)
          : p.legacyMinimumFeeMinor !== null
            ? amount(p.legacyMinimumFeeMinor)
            : '________',
    companyName: company!.name,
    companyRegistration: company!.registration,
    companyFull: company!.name + ' · ח.פ ' + company!.registration,
    ownerName: owner!.name,
    ownerRegistration: owner!.registration,
    beneficiaryName: g.beneficiaryName,
    beneficiaryAddress: b?.address || '________',
    type: guaranteeTypes[g.type],
    purpose: p.purpose,
    contractAmount: p.contractAmountMinor === null ? '________' : amount(p.contractAmountMinor),
    contractAmountCurrency:
      p.contractAmountMinor === null
        ? '________'
        : amount(p.contractAmountMinor) + ' ' + p.contractCurrency,
    contractEndsOn: p.contractEndsOn ? date(p.contractEndsOn) : '________',
    wording: p.wording,
    existingChoice: p.wordingSource === 'existing' ? '☑' : '☐',
    attachedChoice: p.wordingSource === 'attached' ? '☑' : '☐',
    debtorName: p.debtorName,
    debtorAlias: p.debtorAlias || p.debtorName,
    contractAmountWords: p.contractAmountWords,
  };
  return fields;
}
