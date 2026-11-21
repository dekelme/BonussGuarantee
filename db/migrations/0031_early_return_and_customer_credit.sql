ALTER TABLE guarantee_amendments ADD COLUMN returnOn TEXT;
ALTER TABLE guarantee_amendments ADD COLUMN settlementKind TEXT CHECK(settlementKind IN ('cash','credit'));

CREATE TABLE customer_credit_movements (
  id TEXT PRIMARY KEY,
  companyId TEXT NOT NULL REFERENCES companies(id),
  requestId TEXT NOT NULL REFERENCES requests(id),
  amendmentId TEXT UNIQUE REFERENCES guarantee_amendments(id),
  reversalOf TEXT UNIQUE REFERENCES customer_credit_movements(id),
  amountMinor INTEGER NOT NULL CHECK(amountMinor!=0),
  reference TEXT NOT NULL CHECK(length(trim(reference))>0),
  actor TEXT NOT NULL REFERENCES users(id),
  createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX customer_credit_company ON customer_credit_movements(companyId,createdAt);
CREATE INDEX customer_credit_request ON customer_credit_movements(requestId,amountMinor);
CREATE TRIGGER customer_credit_no_update BEFORE UPDATE ON customer_credit_movements
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER customer_credit_no_delete BEFORE DELETE ON customer_credit_movements
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER customer_credit_validate BEFORE INSERT ON customer_credit_movements
WHEN NOT EXISTS(SELECT 1 FROM requests r WHERE r.id=NEW.requestId AND r.companyId=NEW.companyId AND (
 (NEW.amountMinor>0 AND NEW.reversalOf IS NULL AND EXISTS(SELECT 1 FROM guarantee_amendments a WHERE a.id=NEW.amendmentId
   AND a.requestId=r.id AND a.status='applied' AND a.settlementKind='credit' AND a.deltaMinor=-NEW.amountMinor))
 OR (NEW.amountMinor>0 AND NEW.amendmentId IS NULL AND r.status='cancelled'
   AND EXISTS(SELECT 1 FROM customer_credit_movements original WHERE original.id=NEW.reversalOf
    AND original.requestId=r.id AND original.companyId=r.companyId AND original.amountMinor=-NEW.amountMinor))
 OR (NEW.amountMinor<0 AND NEW.amendmentId IS NULL AND NEW.reversalOf IS NULL AND r.status='payment'
   AND EXISTS(SELECT 1 FROM users WHERE id=NEW.actor AND active=1 AND role IN ('manager','admin'))
   AND -NEW.amountMinor<=COALESCE((SELECT SUM(amountMinor) FROM customer_credit_movements WHERE companyId=NEW.companyId),0)
   AND -NEW.amountMinor<=json_extract(r.pricing,'$.totalMinor')+COALESCE(
     (SELECT SUM(amountMinor) FROM customer_credit_movements WHERE requestId=r.id AND amountMinor<0),0))
))
BEGIN SELECT RAISE(ABORT,'CUSTOMER_CREDIT_INVALID'); END;

DROP TRIGGER amendment_apply_validate;
CREATE TRIGGER amendment_apply_validate BEFORE UPDATE OF status ON guarantee_amendments WHEN NEW.status='applied' AND NOT EXISTS(
 SELECT 1 FROM requests r JOIN users u ON u.id=NEW.approvedBy
 WHERE r.id=NEW.requestId AND r.version=NEW.baseVersion AND r.status IN ('active','expired') AND r.releasedAt IS NULL AND OLD.status='ready'
 AND u.active=1 AND u.role IN ('manager','admin') AND (u.role='admin' OR u.id!=NEW.createdBy)
 AND NEW.approvedPricing IS NOT NULL AND NEW.paidBeforeMinor>=0 AND NEW.deltaMinor=json_extract(NEW.approvedPricing,'$.totalMinor')-NEW.paidBeforeMinor
 AND length(trim(NEW.approvalReason))>=3 AND length(trim(NEW.approvalReference))>0
 AND (NEW.deltaMinor=0 OR length(trim(NEW.settlementReference))>0)
 AND ((NEW.kind='earlyReturn' AND (
   (NEW.physicalReturnedOn IS NOT NULL AND date(NEW.physicalReturnedOn)=NEW.physicalReturnedOn
      AND NEW.physicalReturnedOn<=date('now','+3 hours') AND length(trim(NEW.physicalReturnReference))>0)
   OR EXISTS(SELECT 1 FROM documents d WHERE d.id=NEW.finalDocumentId AND d.id=NEW.draftDocumentId
    AND d.entityType='amendment' AND d.entityId=NEW.id AND d.kind IN ('מכתב ביטול מהמוטב','מסמך ביטול ממוטב / מנפיק')
    AND d.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='amendment' AND entityId=NEW.id AND kind=d.kind))
 )) OR (NEW.kind='amend' AND EXISTS(
 SELECT 1 FROM documents req JOIN documents final ON final.id=NEW.finalDocumentId
 JOIN documents draft ON draft.id=NEW.draftDocumentId JOIN documents source ON source.id=NEW.draftSourceId
 JOIN documents fees ON fees.id=NEW.feesDocumentId
 WHERE req.id=NEW.requestDocumentId AND req.entityType='amendment' AND req.entityId=NEW.id AND req.kind='טופס בקשת שינוי חתום'
 AND final.entityType='amendment' AND final.entityId=NEW.id AND final.kind='שינוי סופי'
 AND draft.entityType='amendment' AND draft.entityId=NEW.id AND draft.kind='אישור נוסח שינוי חתום'
 AND source.entityType='amendment' AND source.entityId=NEW.id AND source.kind='טיוטת שינוי'
 AND fees.entityType='amendment' AND fees.entityId=NEW.id AND fees.kind='נספח עמלות שינוי חתום'
 AND req.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='amendment' AND entityId=NEW.id AND kind=req.kind)
 AND final.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='amendment' AND entityId=NEW.id AND kind=final.kind)
 AND source.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='amendment' AND entityId=NEW.id AND kind=source.kind)
 AND draft.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='amendment' AND entityId=NEW.id AND kind=draft.kind)
 AND fees.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='amendment' AND entityId=NEW.id AND kind=fees.kind)
 )))
) BEGIN SELECT RAISE(ABORT,'AMENDMENT_DOCUMENTS_REQUIRED'); END;

DROP TRIGGER amendment_refund_gate;
CREATE TRIGGER amendment_refund_gate BEFORE UPDATE ON guarantee_amendments
WHEN NEW.kind='amend' AND NEW.deltaMinor<0 AND (NEW.status IN ('applied','ready') OR (OLD.status='approval' AND NEW.status='payment')) AND NOT EXISTS(
 SELECT 1 FROM documents d JOIN users u ON u.id=NEW.refundVerifiedBy
 WHERE d.id=NEW.beneficiaryCancellationDocumentId AND d.entityType='amendment' AND d.entityId=NEW.id AND d.kind='מכתב ביטול מהמוטב'
 AND u.active=1 AND u.role IN ('manager','admin') AND (u.role='admin' OR u.id!=NEW.createdBy)
 AND length(trim(NEW.physicalReturnReference))>0 AND NEW.physicalReturnedOn IS NOT NULL
 AND date(NEW.physicalReturnedOn)=NEW.physicalReturnedOn AND NEW.physicalReturnedOn<=date('now','+3 hours')
 AND (NEW.status!='applied' OR d.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='amendment' AND entityId=NEW.id AND kind='מכתב ביטול מהמוטב'))
) BEGIN SELECT RAISE(ABORT,'REFUND_EVIDENCE_REQUIRED'); END;
