import { writeFileSync } from 'node:fs';
// Fictional fixtures only. This SQL is intentionally outside the production migrations.
const q = (value) => `'${String(value).replaceAll("'", "''")}'`;
const date = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const companies = [
  ['c1', 'קבוצת אופק בנייה', '510000001', 'קבוצת אופק', null, 'בנייה ותשתיות'],
  ['c2', 'אופק תשתיות בע״מ', '510000002', 'קבוצת אופק', 'c1', 'תשתיות'],
  ['c3', 'אביב יזמות בע״מ', '510000003', 'קבוצת אביב', null, 'נדל״ן'],
  ['c4', 'אביב מגורים בע״מ', '510000004', 'קבוצת אביב', 'c3', 'בנייה למגורים'],
  ['c5', 'אלון הנדסה בע״מ', '510000005', 'קבוצת אלון', null, 'הנדסה'],
  ['c6', 'אלון פרויקטים בע״מ', '510000006', 'קבוצת אלון', 'c5', 'תשתיות'],
];
const beneficiaries = [
  ['b1', 'עיריית נאות הדר', 'government'],
  ['b2', 'חברת נתיבי הצפון', 'government'],
  ['b3', 'מרכזים מסחריים כרמל', 'private'],
  ['b4', 'רשות הפיתוח האזורית', 'government'],
];
let sql = `-- LOCAL DEMO ONLY: Fictional companies, amounts and events.\nPRAGMA foreign_keys=ON;\nINSERT OR IGNORE INTO users(id,email,name,role) VALUES('demo-manager','demo@example.invalid','סביבת הדגמה','manager');\n`;
for (const [id, name, registration, groupName, parentId, industry] of companies)
  sql += `INSERT OR IGNORE INTO companies(id,name,registration,groupName,parentId,industry) VALUES(${[id, name, registration, groupName].map(q)},${parentId ? q(parentId) : 'NULL'},${q(industry)});\n`;
for (const [id, name, kind] of beneficiaries)
  sql += `INSERT OR IGNORE INTO beneficiaries(id,name,kind) VALUES(${[id, name, kind].map(q)});\n`;
sql += "INSERT OR IGNORE INTO fronters(id,name) VALUES('fr1','פרונטר לדוגמה');\n";
for (const [id, name, companyId, limit] of [
  ['f1', 'מסגרת אופק · תשתיות ובנייה', 'c1', 18000000],
  ['f2', 'מסגרת אביב · יזמות ומגורים', 'c3', 12000000],
  ['f3', 'מסגרת אלון · הנדסה', 'c5', 9000000],
])
  sql += `INSERT OR IGNORE INTO facilities(id,name,companyId,limitMinor,expiresOn,minMinor,maxMinor,maxDays,allowedTypes,annualRateBps,minFeeMinor,documentFeeMinor,vatBps) VALUES(${[id, name, companyId].map(q)},${limit * 100},${q(date(730))},1000000,900000000,1095,'["performance","tender","advance","quality","rent","workforce","tax","payment"]',150,50000,15000,1800);\n`;
[
  ['f1', 'c1'],
  ['f1', 'c2'],
  ['f2', 'c3'],
  ['f2', 'c4'],
  ['f3', 'c5'],
  ['f3', 'c6'],
].forEach(
  (pair) =>
    (sql += `INSERT OR IGNORE INTO facility_companies(facilityId,companyId) VALUES(${pair.map(q)});\n`),
);
const samples = [
  ['c1', 'f1', 'b1', 'performance', 2400000, 260, 'active'],
  ['c3', 'f2', 'b3', 'rent', 1800000, 530, 'active'],
  ['c5', 'f3', 'b2', 'performance', 1500000, 150, 'active'],
  ['c2', 'f1', 'b2', 'advance', 1200000, 375, 'active'],
  ['c4', 'f2', 'b4', 'tender', 800000, 60, 'active'],
  ['c6', 'f3', 'b1', 'quality', 680000, 16, 'active'],
  ['c1', 'f1', 'b4', 'performance', 2200000, 650, 'active'],
  ['c3', 'f2', 'b1', 'advance', 950000, 21, 'active'],
  ['c2', 'f1', 'b2', 'performance', 1250000, 365, 'approval'],
  ['c4', 'f2', 'b3', 'rent', 650000, 730, 'payment'],
  ['c6', 'f3', 'b4', 'tender', 450000, 90, 'ready'],
  ['c1', 'f1', 'b1', 'performance', 1700000, 365, 'approval'],
  ['c5', 'f3', 'b2', 'quality', 350000, 270, 'payment'],
  ['c3', 'f2', 'b4', 'tender', 520000, 120, 'draft'],
  ['c2', 'f1', 'b1', 'advance', 890000, 365, 'draft'],
];
samples.forEach(([companyId, facilityId, beneficiaryId, type, amount, days, status], i) => {
  const id = `demo-${String(i + 1).padStart(3, '0')}`;
  const start = date(status === 'active' ? -60 : 0);
  const end = date(days);
  const principal = amount * 100;
  const n = days + (status === 'active' ? 60 : 0) + 1;
  const fee = Math.round((principal * 0.015 * n) / 365);
  const vat = Math.round((fee + 15000) * 0.18);
  const pricing = {
    principalMinor: principal,
    days: n,
    annualRateBps: 150,
    basis: 365,
    calculatedMinor: fee,
    minimumApplied: fee < 50000,
    feeMinor: Math.max(fee, 50000),
    documentFeeMinor: 15000,
    vatBps: 1800,
    vatMinor: vat,
    totalMinor: Math.max(fee, 50000) + 15000 + vat,
  };
  sql += `INSERT OR IGNORE INTO requests(id,facilityId,companyId,beneficiaryId,type,status,principalMinor,indexedMinor,startsOn,endsOn,releaseOn,claimDays,pricing,createdBy,notes,createdAt) VALUES(${[id, facilityId, companyId, beneficiaryId, type, status].map(q)},${principal},${principal},${[start, end, date(days + 14)].map(q)},14,${q(JSON.stringify(pricing))},'demo-manager','נתוני הדגמה בלבד',${q(new Date(Date.now() - (samples.length - i) * 86400000).toISOString())});\n`;
  if (status === 'active')
    sql += `INSERT OR IGNORE INTO guarantees(requestId) SELECT id FROM requests WHERE id=${q(id)} AND status='active';\n`;
  sql += `INSERT OR IGNORE INTO events(id,entityType,entityId,actor,action,afterJson,reason,createdAt) VALUES(${q('evt-' + id)},'guarantee',${q(id)},'demo-manager','נתוני פתיחה לדוגמה',${q(JSON.stringify({ status, principalMinor: principal }))},'רשומה פיקטיבית לבדיקת הממשק',${q(new Date(Date.now() - (samples.length - i) * 86400000).toISOString())});\n`;
});
writeFileSync('db/seed.sql', sql);
console.log('Generated local-only sample data.');
