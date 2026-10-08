import { writeFileSync } from 'node:fs';
import { commissionAmount as round } from '../shared/money.ts';

// Explicit local fixtures; never part of migrations or production bootstrap.
// Stable IDs and conditional inserts preserve existing referrals and user edits.
const q = (value) => `'${String(value).replaceAll("'", "''")}'`;
let sql = `-- LOCAL DEMO ONLY. Fictional agents, receipts and payments; no money is moved.
PRAGMA foreign_keys=ON;
INSERT OR IGNORE INTO users(id,email,name,role,active) VALUES('demo-agent-operator','demo-agent-operator@example.invalid','מפעיל הדגמה — ללא כניסה','operator',0);
INSERT OR IGNORE INTO users(id,email,name,role,active) VALUES('demo-agent-approver','demo-agent-approver@example.invalid','מאשר הדגמה — ללא כניסה','approver',0);
`;
const agents = [
  ['demo-agent-1', 'שקד קשרי עסקים — הדגמה', 700, 350, 24],
  ['demo-agent-2', 'אורן ליווי פיננסי — הדגמה', 500, 250, 18],
  ['demo-agent-3', 'תמר שיתופי פעולה — הדגמה', 1000, 500, 12],
];
for (const [id, name, initial, renewal, months] of agents) {
  sql += `INSERT OR IGNORE INTO agents(id,name,registration,email,phone,agreementUrl,startsOn,initialRateBps,renewalRateBps,renewalMonths,notes) VALUES(${q(id)},${q(name)},${q(id.toUpperCase())},'','','','2026-01-01',${initial},${renewal},${months},'נתונים פיקטיביים להצגה ולבדיקה בלבד; לא הסכם או חוב אמיתי');\n`;
}
const referrals = [
  ['demo-001', 0, 'approved'],
  ['demo-002', 1, 'approved'],
  ['demo-003', 2, 'approved'],
  ['demo-004', 0, 'approved'],
  ['demo-005', 1, 'approved'],
  ['demo-006', 2, 'approved'],
  ['demo-009', 0, 'pending'],
  ['demo-012', 2, 'rejected'],
];
for (const [request, agentIndex, status] of referrals) {
  const agentId = agents[agentIndex][0],
    id = `demo-ref-${request}`;
  sql += `INSERT OR IGNORE INTO agent_referrals(id,requestId,agentId,kind,referredOn,termsJson,rateBps,consentReference,recognitionReference,status,createdBy,approvedBy)
SELECT ${q(id)},r.id,a.id,'initial','2026-10-04',json_object('name',a.name,'registration',a.registration,'agreementUrl',a.agreementUrl,'initialRateBps',a.initialRateBps,'renewalRateBps',a.renewalRateBps,'renewalMonths',a.renewalMonths,'version',a.version),a.initialRateBps,'הסכמה לדוגמה בלבד','הכרה בדוגמה בלבד',${q(status)},'demo-agent-operator',${status === 'pending' ? 'NULL' : "'demo-agent-approver'"}
FROM requests r JOIN agents a ON a.id=${q(agentId)} WHERE r.id=${q(request)} AND r.notes='נתוני הדגמה בלבד'
AND NOT EXISTS(SELECT 1 FROM agent_referrals WHERE requestId=r.id AND status!='rejected');\n`;
  sql += `INSERT OR IGNORE INTO events(id,entityType,entityId,actor,action,afterJson,reason) SELECT ${q('evt-' + id)},'guarantee',requestId,'demo-agent-operator','שיוך סוכן — נתוני הדגמה',json_object('referralId',id,'status',status),'נתונים פיקטיביים לבדיקת הממשק' FROM agent_referrals WHERE id=${q(id)};\n`;
}
// Guarantee fee collections only, excluding VAT and document fees.
for (const [i, base] of [2000000, 1500000, 1200000, 900000, 200000, 150000].entries()) {
  const request = referrals[i][0],
    ref = `demo-ref-${request}`,
    id = `demo-commission-${i + 1}`;
  const rate = agents[referrals[i][1]][2],
    commission = round(base, rate),
    vat = round(commission, 1800);
  sql += `INSERT OR IGNORE INTO agent_commissions(id,referralId,collectedOn,reference,kind,baseMinor,rateBps,commissionMinor,vatBps,vatMinor,totalMinor,dueOn,reason,createdBy)
SELECT ${q(id)},id,'2026-10-05',${q('DEMO-RECEIPT-' + (i + 1))},'collection',${base},${rate},${commission},1800,${vat},${commission + vat},'2027-01-30','גביית עמלת ערבות פיקטיבית לצורך הדגמה','demo-agent-operator' FROM agent_referrals WHERE id=${q(ref)} AND status='approved' AND rateBps=${rate};\n`;
}
sql += `INSERT OR IGNORE INTO agent_commissions(id,referralId,collectedOn,reference,kind,originalEntryId,baseMinor,rateBps,commissionMinor,vatBps,vatMinor,totalMinor,dueOn,reason,createdBy)
SELECT 'demo-commission-refund',referralId,'2026-10-06','DEMO-REFUND-1','refund',id,-200000,700,-14000,1800,-2520,-16520,'2027-01-30','זיכוי חלקי פיקטיבי לבדיקת התחשבנות','demo-agent-operator' FROM agent_commissions WHERE id='demo-commission-1' AND NOT EXISTS(SELECT 1 FROM agent_commissions WHERE id='demo-commission-refund');\n`;
for (const i of [2, 3]) {
  sql += `INSERT OR IGNORE INTO agent_payments(id,entryId,paidOn,paymentReference,invoiceUrl,taxCertificateUrl,reason,actor)
SELECT 'demo-payment-${i}',id,'2026-10-06','DEMO-PAYMENT-${i}','/demo/agent-document.html','/demo/agent-document.html','תשלום פיקטיבי להצגה בלבד — לא בוצעה העברה','demo-agent-approver' FROM agent_commissions WHERE id='demo-commission-${i}';\n`;
}
sql += `INSERT OR IGNORE INTO events(id,entityType,entityId,actor,action,afterJson,reason) VALUES('evt-demo-agents','agent','demo-agent-1','demo-agent-operator','טעינת נתוני הדגמה לסוכנים ועמלות','{"demo":true}','נתונים פיקטיביים בלבד; קבלות, תשלומים ואסמכתאות אינם אמיתיים');\n`;
writeFileSync('db/agent-demo.sql', sql);
console.log('Generated db/agent-demo.sql for local use only.');
