import { facilityStatuses, effectiveFacilityStatus } from '../../shared/facility-status';
import ExcelJS from 'exceljs';
import { guaranteeTypes, statuses, type Guarantee, type Facility } from '../../shared/domain';
import { actualUtilization, committedUtilization } from '../../shared/facility-view';
import { releaseEligibleOn } from '../../shared/release';
import type { CommissionEntry } from '../../shared/agents';
import type { AgentSettlement } from '../../shared/agent-settlements';
import {
  creditClasses,
  isSelectableCreditClass,
  type CreditClass,
  type CreditReport,
} from '../../shared/credit-conversion';
import trackingTemplate from '../../shared/tracking-template.json';
export async function exportTracking(data: { rows: (string | number | null)[][]; asOf: string }) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('גיליון1', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = trackingTemplate.headers.map((header, i) => ({
    header,
    key: String(i),
    width: [3, 10, 20, 24].includes(i) ? 32 : 23,
  }));
  for (const row of data.rows)
    sheet.addRow(
      row.map((value, i) =>
        [11, 12, 13].includes(i) && typeof value === 'string'
          ? new Date(value + 'T00:00:00Z')
          : value,
      ),
    );
  for (const i of [11, 12, 13]) sheet.getColumn(i + 1).numFmt = 'dd/mm/yyyy';
  for (const i of [22, 25, 26, 28]) sheet.getColumn(i + 1).numFmt = '0.00%';
  sheet.getRow(1).height = 60;
  sheet.eachRow((row) =>
    row.eachCell((cell) => {
      cell.alignment = { wrapText: true, vertical: 'middle', readingOrder: 'rtl' };
    }),
  );
  const aux = workbook.addWorksheet('תאי עזר', { views: [{ rightToLeft: true }] });
  for (const row of trackingTemplate.aux) aux.addRow(row);
  aux.getColumn(2).width = 35;
  aux.getColumn(4).width = 24;
  aux.getColumn(5).width = 20;
  aux.getColumn(7).width = 42;
  aux.getColumn(8).width = 95;
  aux.eachRow((row) => {
    row.height = Math.max(48, 16 * Math.ceil(String(row.getCell(8).value || '').length / 85));
    row.eachCell((cell) => {
      cell.alignment = { wrapText: true, vertical: 'middle', readingOrder: 'rtl' };
    });
  });
  aux.addRow([]);
  aux.addRow(['', 'מועד ייצוא', data.asOf]);
  const note = aux.addRow([
    '',
    'נתונים חסרים נשארים ריקים. עמלת תיווך היא סכום העמלות המתועדות לפני מע״מ; יתרה ומשקל מחושבים על פני כל התיק.',
  ]);
  aux.mergeCells(note.number, 2, note.number, 8);
  note.getCell(2).alignment = { wrapText: true, readingOrder: 'rtl' };
  note.height = 32;
  await downloadWorkbook(workbook, sheet, 'guarantee-tracking', [
    '15',
    '16',
    '18',
    '19',
    '27',
    '29',
  ]);
}
export async function exportCreditConversion(data: CreditReport) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('המרה לאשראי', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = [
    { header: 'מועד הדוח', key: 'asOf', width: 18 },
    { header: 'רשומה', key: 'name', width: 28 },
    { header: 'סוג חשיפה', key: 'kind', width: 22 },
    { header: 'חברה', key: 'companyName', width: 30 },
    { header: 'סיווג', key: 'classification', width: 55 },
    { header: 'מקדם %', key: 'rate', width: 15 },
    { header: 'חשיפה בש״ח', key: 'exposure', width: 22 },
    { header: 'כיסוי ביטוחי מדווח בש״ח', key: 'insured', width: 30 },
    { header: 'לאחר המרה בש״ח', key: 'converted', width: 22 },
    { header: 'מצב סיווג', key: 'status', width: 22 },
    { header: 'מקור', key: 'source', width: 60 },
  ];
  for (const r of data.rows)
    sheet.addRow({
      ...r,
      asOf: data.asOf,
      kind: r.kind === 'facility' ? 'יתרת מסגרת לא מנוצלת' : 'ערבות',
      classification: creditClasses[r.creditClass as CreditClass]?.name ?? 'לא סווג',
      rate: isSelectableCreditClass(r.creditClass)
        ? creditClasses[r.creditClass as CreditClass].bps / 100
        : null,
      exposure: r.exposureMinor / 100,
      insured: r.insuredMinor / 100,
      converted: r.convertedMinor === null ? null : r.convertedMinor / 100,
      status: r.convertedMinor === null ? (r.missingReason ?? 'דורש סיווג / תיקון') : 'המרה חלקית',
      source: 'עמוד 9 שסופק; חישוב חלקי בלבד. נוסחת הון, ריכוזיות וביטוח ממתינים לכספים',
    });
  sheet.addRow({
    name: 'סך חשיפה מסווגת',
    converted: data.convertedMinor / 100,
    exposure: (data.exposureMinor - data.unclassifiedMinor) / 100,
    status: 'המרה חלקית בלבד',
  });
  sheet.addRow({
    name: 'חשיפה שלא חושבה',
    exposure: data.unclassifiedMinor / 100,
    status: `${data.unclassifiedCount} רשומות`,
  });
  await downloadWorkbook(workbook, sheet, 'credit-conversion', [
    'exposure',
    'insured',
    'converted',
  ]);
}
export async function exportGuarantees(rows: Guarantee[]) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('ערבויות', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = [
    { header: 'מספר ערבות', key: 'number', width: 20 },
    { header: 'חברה', key: 'company', width: 30 },
    { header: 'לקוח / בעל מסגרת', key: 'owner', width: 30 },
    { header: 'ענף משק עיקרי', key: 'industry', width: 30 },
    { header: 'מוטב', key: 'beneficiary', width: 30 },
    { header: 'סוג', key: 'type', width: 18 },
    { header: 'סטטוס', key: 'status', width: 22 },
    { header: 'קרן בש״ח', key: 'principal', width: 20 },
    { header: 'סכום משוערך בש״ח', key: 'indexed', width: 22 },
    { header: 'תוקף עד', key: 'end', width: 18 },
    { header: 'שחרור צפוי', key: 'release', width: 18 },
    { header: 'מסגרת', key: 'facility', width: 30 },
    { header: 'חברה ערבה', key: 'guarantorName', width: 30 },
    { header: 'ח.פ. ערבה', key: 'guarantorRegistration', width: 18 },
    { header: 'קבוצה בעסקה', key: 'groupSnapshot', width: 25 },
    { header: 'מועד התראה', key: 'alertOn', width: 18 },
    { header: 'שחרור אפשרי החל מ־', key: 'eligibleOn', width: 22 },
  ];
  rows.forEach((g) =>
    sheet.addRow({
      number: g.number ?? 'בקשה',
      company: g.companyName,
      owner: g.ownerName ?? '',
      industry: g.industrySector === 'אחר' ? (g.industryOther ?? 'אחר') : (g.industrySector ?? ''),
      beneficiary: g.beneficiaryName,
      type: guaranteeTypes[g.type],
      status: statuses[g.status],
      principal: g.principalMinor / 100,
      indexed: g.indexedMinor / 100,
      end: g.endsOn,
      release: g.releaseOn,
      facility: g.facilityName,
      guarantorName: g.guarantorName ?? '',
      guarantorRegistration: g.guarantorRegistration ?? '',
      groupSnapshot: g.groupSnapshot ?? '',
      alertOn: g.alertOn ?? '',
      eligibleOn: releaseEligibleOn(g),
    }),
  );
  await downloadWorkbook(workbook, sheet, 'guarantees', ['principal', 'indexed']);
}

export async function exportCommissions(rows: CommissionEntry[]) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('התחשבנות סוכנים', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = [
    { header: 'סוכן', key: 'agentName', width: 28 },
    { header: 'חברה', key: 'companyName', width: 28 },
    { header: 'מספר ערבות', key: 'number', width: 20 },
    { header: 'מזהה עסקה', key: 'requestId', width: 38 },
    { header: 'תאריך הנפקה', key: 'issuedOn', width: 18 },
    { header: 'קרן ערבות ₪', key: 'principal', width: 22 },
    { header: 'סוג תנועה', key: 'kindLabel', width: 18 },
    { header: 'תאריך גבייה / החזר', key: 'collectedOn', width: 22 },
    { header: 'אסמכתה', key: 'reference', width: 28 },
    { header: 'עמלת ערבות שנגבתה לפני מע״מ ₪', key: 'base', width: 32 },
    { header: 'שיעור עמלת סוכן', key: 'rate', width: 20 },
    { header: 'עמלת סוכן לפני מע״מ ₪', key: 'commission', width: 26 },
    { header: 'שיעור מע״מ', key: 'vatRate', width: 18 },
    { header: 'מע״מ על עמלה ₪', key: 'vat', width: 22 },
    { header: 'עמלה כולל מע״מ ₪', key: 'total', width: 24 },
    { header: 'מועד צפוי להתחשבנות', key: 'dueOn', width: 24 },
    { header: 'תאריך תשלום / קיזוז', key: 'paidAt', width: 22 },
    { header: 'אסמכתת תשלום / קיזוז', key: 'paymentReference', width: 28 },
    { header: 'סיבת התנועה', key: 'reason', width: 40 },
    { header: 'מזהה תנועה', key: 'id', width: 38 },
    { header: 'מזהה גבייה מקורית להחזר', key: 'originalEntryId', width: 38 },
  ];
  rows.forEach((e) =>
    sheet.addRow({
      ...e,
      issuedOn: e.issuedAt?.slice(0, 10) ?? '',
      principal: e.principalMinor / 100,
      kindLabel: e.kind === 'refund' ? 'החזר / התאמה' : 'גבייה',
      base: e.baseMinor / 100,
      rate: e.rateBps / 10000,
      commission: e.commissionMinor / 100,
      vatRate: e.vatBps / 10000,
      vat: e.vatMinor / 100,
      total: e.totalMinor / 100,
    }),
  );
  sheet.getColumn('rate').numFmt = '0.00%';
  sheet.getColumn('vatRate').numFmt = '0.00%';
  await downloadWorkbook(workbook, sheet, 'commissions', [
    'principal',
    'base',
    'commission',
    'vat',
    'total',
  ]);
}

export async function exportSettlements(
  entries: AgentSettlement[],
  endsOn: string,
  projected: boolean,
) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('תחשיב התחשבנות', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = [
    { header: 'סוכן', key: 'agentName', width: 25 },
    { header: 'ערבות', key: 'number', width: 20 },
    { header: 'חברה', key: 'companyName', width: 25 },
    { header: 'הנפקה', key: 'issuedOn', width: 18 },
    { header: 'בסיס הסכם', key: 'basisLabel', width: 26 },
    { header: 'סכום בסיס בש״ח', key: 'base', width: 22 },
    { header: 'שיעור עמלה', key: 'rate', width: 18 },
    { header: 'עמלה מלאה בש״ח', key: 'full', width: 25 },
    { header: 'עמלה עד סוף התקופה בש״ח', key: 'cumulative', width: 30 },
    { header: 'עמלה מתקופות קודמות בש״ח', key: 'before', width: 31 },
    {
      header: projected ? 'אומדן עמלה לתקופה לפני מע״מ בש״ח' : 'עמלה לתקופה לפני מע״מ בש״ח',
      key: 'total',
      width: 38,
    },
  ];
  for (const e of entries) {
    sheet.addRow({
      ...e,
      issuedOn: e.input.issuedOn,
      basisLabel: e.basis === 'principal' ? 'קרן הערבות בהנפקה' : 'גבייה בפועל',
      base: e.input.baseAtEndMinor / 100,
      rate: e.input.rateBps / 10000,
      full: e.calculation.fullMinor / 100,
      cumulative: e.calculation.toDateMinor / 100,
      before: e.calculation.beforeMinor / 100,
      total: e.calculation.periodMinor / 100,
    });
  }
  sheet.getColumn('rate').numFmt = '0.00%';
  await downloadWorkbook(workbook, sheet, 'agent-settlement-' + endsOn, [
    'base',
    'full',
    'cumulative',
    'before',
    'total',
  ]);
}

export async function exportFacilities(rows: Facility[]) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('ניצולי מסגרות', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = [
    { header: 'מסגרת', key: 'name', width: 30 },
    { header: 'חברה', key: 'companyName', width: 30 },
    { header: 'קבוצה', key: 'companyGroup', width: 25 },
    { header: 'מצב מסגרת', key: 'facilityStatus', width: 34 },
    { header: 'מאושר ₪', key: 'approved', width: 22 },
    { header: 'קרן בניצול ₪', key: 'active', width: 22 },
    { header: 'בתהליך ₪', key: 'reserved', width: 22 },
    { header: 'קפסיטי פנוי ₪', key: 'available', width: 22 },
    { header: 'ניצול בפועל', key: 'actualRatio', width: 20 },
    { header: 'ניצול מחויב', key: 'committedRatio', width: 20 },
    { header: 'חשיפה משוערכת ₪', key: 'exposure', width: 24 },
    { header: 'תוקף', key: 'expiresOn', width: 18 },
  ];
  rows.forEach((f) =>
    sheet.addRow({
      ...f,
      facilityStatus: facilityStatuses[effectiveFacilityStatus(f)],
      approved: f.limitMinor / 100,
      active: f.activeMinor / 100,
      reserved: f.reservedMinor / 100,
      available: f.availableMinor / 100,
      exposure: f.exposureMinor / 100,
      actualRatio: actualUtilization(f),
      committedRatio: committedUtilization(f),
    }),
  );
  sheet.getColumn('actualRatio').numFmt = '0.00%';
  sheet.getColumn('committedRatio').numFmt = '0.00%';
  await downloadWorkbook(workbook, sheet, 'facilities', [
    'approved',
    'active',
    'reserved',
    'available',
    'exposure',
  ]);
}

async function downloadWorkbook(
  workbook: ExcelJS.Workbook,
  sheet: ExcelJS.Worksheet,
  name: string,
  moneyColumns: string[],
) {
  sheet.getRow(1).font = { bold: true, color: { argb: 'FF173A4A' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDFF4F8' } };
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sheet.columnCount } };
  moneyColumns.forEach((column) => {
    sheet.getColumn(column).numFmt = '#,##0.00';
  });
  const buffer = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(
    new Blob([new Uint8Array(buffer)], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
  );
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `bonuss-${name}-${new Date().toISOString().slice(0, 10)}.xlsx`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
