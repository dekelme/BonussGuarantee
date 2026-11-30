INSERT OR IGNORE INTO index_series(code,name) VALUES('800010','מדד מחירי תשומה בבנייה למסחר ולמשרדים - כללי');

DROP TRIGGER customer_credit_validate;
CREATE TRIGGER customer_credit_validate BEFORE INSERT ON customer_credit_movements
WHEN NOT EXISTS(SELECT 1 FROM requests r WHERE r.id=NEW.requestId AND r.companyId=NEW.companyId AND (
 (NEW.amountMinor>0 AND NEW.reversalOf IS NULL AND EXISTS(SELECT 1 FROM guarantee_amendments a WHERE a.id=NEW.amendmentId
   AND a.requestId=r.id AND a.status='applied' AND a.settlementKind='credit' AND a.deltaMinor=-NEW.amountMinor))
 OR (NEW.amountMinor>0 AND NEW.amendmentId IS NULL AND r.status='cancelled'
   AND EXISTS(SELECT 1 FROM customer_credit_movements original WHERE original.id=NEW.reversalOf
    AND original.requestId=r.id AND original.companyId=r.companyId AND original.amountMinor=-NEW.amountMinor))
 OR (NEW.amountMinor<0 AND NEW.amendmentId IS NULL AND NEW.reversalOf IS NULL AND r.status='payment'
   AND EXISTS(SELECT 1 FROM users WHERE id=NEW.actor AND active=1 AND role IN ('manager','admin'))
   AND -NEW.amountMinor<=COALESCE((SELECT SUM(amountMinor) FROM customer_credit_movements m JOIN requests prior ON prior.id=m.requestId WHERE prior.facilityId=r.facilityId),0)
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
 JOIN documents fees ON fees.id=NEW.feesDocumentId
 WHERE req.id=NEW.requestDocumentId AND req.entityType='amendment' AND req.entityId=NEW.id AND req.kind='טופס בקשת שינוי חתום'
 AND final.entityType='amendment' AND final.entityId=NEW.id AND final.kind='שינוי סופי'
 AND fees.entityType='amendment' AND fees.entityId=NEW.id AND fees.kind='נספח עמלות שינוי חתום'
 AND req.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='amendment' AND entityId=NEW.id AND kind=req.kind)
 AND final.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='amendment' AND entityId=NEW.id AND kind=final.kind)
 AND fees.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='amendment' AND entityId=NEW.id AND kind=fees.kind)
 )))
) BEGIN SELECT RAISE(ABORT,'AMENDMENT_DOCUMENTS_REQUIRED'); END;

DROP TRIGGER amendment_refund_gate;

DROP VIEW workflow_review_readiness;
CREATE VIEW normalized_review_terms AS
 SELECT requestId,roundId,json_object(
 'contract',json(json_remove(COALESCE(json_extract(termsJson,'$.contract.contract'),
                                        json_extract(termsJson,'$.contract')),'$.contractNumber')),
 'documentData',json_object(
   'legacyMinimumFeeMinor',json_extract(termsJson,'$.contract.documentData.legacyMinimumFeeMinor'),
  'purpose',COALESCE(json_extract(termsJson,'$.contract.documentData.purpose'),''),
  'contractAmountMinor',json_extract(termsJson,'$.contract.documentData.contractAmountMinor'),
  'contractCurrency',COALESCE(json_extract(termsJson,'$.contract.documentData.contractCurrency'),'ILS'),
  'contractEndsOn',json_extract(termsJson,'$.contract.documentData.contractEndsOn'),
  'wordingSource',COALESCE(json_extract(termsJson,'$.contract.documentData.wordingSource'),'attached'),
  'wording',COALESCE(json_extract(termsJson,'$.contract.documentData.wording'),''),
  'wordingReference',COALESCE(json_extract(termsJson,'$.contract.documentData.wordingReference'),''),
  'assignmentRequired',COALESCE(json_extract(termsJson,'$.contract.documentData.assignmentRequired'),0),
  'debtorName',COALESCE(json_extract(termsJson,'$.contract.documentData.debtorName'),''),
  'debtorAlias',COALESCE(json_extract(termsJson,'$.contract.documentData.debtorAlias'),''),
  'contractAmountWords',COALESCE(json_extract(termsJson,'$.contract.documentData.contractAmountWords'),'')),
 'notes',json_extract(termsJson,'$.notes'),
 'industrySector',json_extract(termsJson,'$.industrySector'),
 'industryOther',json_extract(termsJson,'$.industryOther'),
 'creditClass',json_extract(termsJson,'$.creditClass')) terms
 FROM (
  SELECT requestId,NULL roundId,termsJson FROM workflow_review_terms
  UNION ALL
  SELECT requestId,id roundId,termsJson FROM review_rounds
 );
CREATE VIEW workflow_review_readiness AS SELECT r.id requestId, rr.id roundId,
 CASE WHEN prior.terms=w.terms THEN 1 ELSE 0 END current,
 EXISTS(SELECT 1 FROM current_review_tasks WHERE requestId=r.id AND decision='returned') returned,
 CASE WHEN rr.id IS NULL THEN 1 WHEN prior.terms=w.terms
 AND EXISTS(SELECT 1 FROM current_review_tasks WHERE requestId=r.id)
 AND NOT EXISTS(SELECT 1 FROM current_review_tasks t WHERE t.requestId=r.id AND
 (t.decision IS NULL OR t.decision!='approved' OR (t.scope='legal' AND t.draftDocumentId IS NOT
 (SELECT id FROM documents WHERE entityType='guarantee' AND entityId=r.id AND kind IN ('טיוטת ערבות','נוסח ערבות') ORDER BY rowid DESC LIMIT 1)) OR
 (t.scope='legal' AND NOT EXISTS(SELECT 1 FROM issuance_readiness i WHERE i.requestId=r.id AND i.wordingApproved=1))))
 THEN 1 ELSE 0 END ready
 FROM requests r JOIN normalized_review_terms w ON w.requestId=r.id AND w.roundId IS NULL
 LEFT JOIN review_rounds rr ON rr.rowid=(SELECT MAX(rowid) FROM review_rounds WHERE requestId=r.id)
 LEFT JOIN normalized_review_terms prior ON prior.roundId=rr.id;


DROP VIEW current_customer_signatures;
CREATE VIEW current_customer_signatures AS
 SELECT s.* FROM customer_signatures s JOIN customer_document_terms t ON t.requestId=s.requestId
 WHERE (s.termsJson=t.termsJson OR (s.kind='request' AND json_remove(COALESCE(json_extract(s.termsJson,'$.contract'),s.termsJson),'$.contractNumber')=json_remove(t.baseTermsJson,'$.contractNumber'))) AND s.sourceId=(SELECT d.id FROM documents d
 WHERE d.entityType='guarantee' AND d.entityId=s.requestId AND
 ((s.kind='draft' AND d.kind IN ('טיוטת ערבות','נוסח ערבות')) OR (s.kind='request' AND d.kind='טופס בקשה')
 OR (s.kind='fees' AND d.kind='נספח עמלות') OR (s.kind='assignment' AND d.kind='המחאת זכות'))
 ORDER BY d.rowid DESC LIMIT 1);
