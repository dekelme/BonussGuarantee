-- Receipt aliases from older versions point to the wording that was current when they were recorded.
CREATE VIEW wording_document_versions AS
 SELECT d.id,d.entityId requestId,
 CASE WHEN d.name='טיוטת ערבות — אסמכתת מקור' AND d.notes='התקבל מהלקוח ונבדק מול פרטי הבקשה'
 THEN COALESCE(
   (SELECT prior.id FROM documents prior WHERE prior.entityType='guarantee'
    AND prior.entityId=d.entityId AND prior.kind IN ('טיוטת ערבות','נוסח ערבות')
    AND prior.rowid<d.rowid
    AND NOT (prior.name='טיוטת ערבות — אסמכתת מקור' AND prior.notes='התקבל מהלקוח ונבדק מול פרטי הבקשה')
    ORDER BY prior.rowid DESC LIMIT 1),
   (SELECT first.id FROM documents first WHERE first.entityType='guarantee'
    AND first.entityId=d.entityId AND first.kind IN ('טיוטת ערבות','נוסח ערבות')
    ORDER BY first.rowid LIMIT 1))
 ELSE d.id END versionId
 FROM documents d WHERE d.entityType='guarantee' AND d.kind IN ('טיוטת ערבות','נוסח ערבות');

DROP VIEW issuance_readiness;
CREATE VIEW issuance_readiness AS
 SELECT r.id requestId,v.versionId draftId,w.id reviewId,w.decision,
 COALESCE(w.decision='approved',0) wordingApproved,e.id evidenceId,e.documentId signedDocumentId
 FROM requests r
 LEFT JOIN wording_document_versions v ON v.id=(
   SELECT id FROM documents WHERE entityType='guarantee' AND entityId=r.id
   AND kind IN ('טיוטת ערבות','נוסח ערבות') ORDER BY rowid DESC LIMIT 1)
 LEFT JOIN wording_reviews w ON w.rowid=(
   SELECT MAX(candidate.rowid) FROM wording_reviews candidate
   JOIN wording_document_versions reviewed ON reviewed.id=candidate.documentId
   WHERE candidate.requestId=r.id AND reviewed.versionId=v.versionId)
 LEFT JOIN issuance_evidence e ON e.rowid=(
   SELECT MAX(rowid) FROM issuance_evidence WHERE requestId=r.id AND reviewId=w.id)
 AND e.documentId=(SELECT id FROM documents WHERE entityType='guarantee' AND entityId=r.id
                   AND kind='ערבות סופית' ORDER BY rowid DESC LIMIT 1);

CREATE TRIGGER approved_wording_requires_new_version BEFORE INSERT ON wording_reviews
WHEN EXISTS(SELECT 1 FROM issuance_readiness WHERE requestId=NEW.requestId
            AND draftId=NEW.documentId AND wordingApproved=1)
BEGIN SELECT RAISE(ABORT,'WORDING_REVIEW_INVALID'); END;

ALTER TABLE requests ADD COLUMN underwritingRevision INTEGER NOT NULL DEFAULT 0;
CREATE TRIGGER underwriting_terms_changed AFTER UPDATE OF type,principalMinor,startsOn,endsOn,companyId,beneficiaryId,additionalBeneficiaryIds ON requests
WHEN OLD.type IS NOT NEW.type OR OLD.principalMinor IS NOT NEW.principalMinor
 OR OLD.startsOn IS NOT NEW.startsOn OR OLD.endsOn IS NOT NEW.endsOn
 OR OLD.companyId IS NOT NEW.companyId OR OLD.beneficiaryId IS NOT NEW.beneficiaryId
 OR EXISTS(SELECT value FROM json_each(OLD.additionalBeneficiaryIds) EXCEPT SELECT value FROM json_each(NEW.additionalBeneficiaryIds))
 OR EXISTS(SELECT value FROM json_each(NEW.additionalBeneficiaryIds) EXCEPT SELECT value FROM json_each(OLD.additionalBeneficiaryIds))
BEGIN UPDATE requests SET underwritingRevision=OLD.underwritingRevision+1 WHERE id=NEW.id; END;

DROP VIEW workflow_review_readiness;
DROP VIEW normalized_review_terms;
DROP VIEW workflow_review_terms;
CREATE VIEW workflow_review_terms AS
 SELECT r.id requestId,json_object('contract',json(t.termsJson),
   'underwritingRevision',r.underwritingRevision) termsJson
 FROM requests r JOIN customer_document_terms t ON t.requestId=r.id;

DROP VIEW current_review_tasks;
CREATE VIEW current_review_tasks AS
 SELECT t.*,rr.requestId,rr.createdAt,d.decision,d.actor,d.reason,d.draftDocumentId,d.createdAt decidedAt,
 CASE WHEN t.scope='underwriting' THEN
  COALESCE(json_extract(rr.termsJson,'$.underwritingRevision'),0)=r.underwritingRevision
  AND json_extract(snapshot.terms,'$.type') IS r.type
  AND json_extract(snapshot.terms,'$.principalMinor') IS r.principalMinor
  AND json_extract(snapshot.terms,'$.startsOn') IS r.startsOn
  AND json_extract(snapshot.terms,'$.endsOn') IS r.endsOn
  AND json_extract(snapshot.terms,'$.companyId') IS r.companyId
  AND json_extract(snapshot.terms,'$.beneficiaryId') IS r.beneficiaryId
  AND NOT EXISTS(SELECT value FROM json_each(snapshot.terms,'$.additionalBeneficiaryIds') EXCEPT SELECT value FROM json_each(r.additionalBeneficiaryIds))
  AND NOT EXISTS(SELECT value FROM json_each(r.additionalBeneficiaryIds) EXCEPT SELECT value FROM json_each(snapshot.terms,'$.additionalBeneficiaryIds'))
 ELSE d.decision IS NOT 'approved' OR (reviewed.versionId=i.draftId AND i.wordingApproved=1) END current
 FROM review_tasks t JOIN review_rounds rr ON rr.id=t.roundId JOIN requests r ON r.id=rr.requestId
 JOIN (SELECT id,COALESCE(json_extract(termsJson,'$.contract.contract'),json_extract(termsJson,'$.contract')) terms
       FROM review_rounds) snapshot ON snapshot.id=rr.id
 LEFT JOIN review_decisions d ON d.taskId=t.id
 LEFT JOIN issuance_readiness i ON i.requestId=r.id AND t.scope='legal'
 LEFT JOIN wording_document_versions reviewed ON reviewed.id=d.draftDocumentId
 WHERE rr.rowid=(SELECT MAX(next.rowid) FROM review_rounds next
                 JOIN review_tasks task ON task.roundId=next.id AND task.scope=t.scope
                 WHERE next.requestId=r.id);

CREATE VIEW workflow_review_readiness AS
 SELECT r.id requestId,
 (SELECT id FROM review_rounds WHERE requestId=r.id ORDER BY rowid DESC LIMIT 1) roundId,
 NOT EXISTS(SELECT 1 FROM current_review_tasks t WHERE t.requestId=r.id AND t.current IS NOT 1) current,
 EXISTS(SELECT 1 FROM current_review_tasks t WHERE t.requestId=r.id AND t.decision='returned') returned,
 NOT EXISTS(SELECT 1 FROM current_review_tasks t WHERE t.requestId=r.id
            AND (t.current IS NOT 1 OR t.decision IS NOT 'approved')) ready
 FROM requests r;

DROP TRIGGER review_decision_gate;
CREATE TRIGGER review_decision_gate BEFORE INSERT ON review_decisions
WHEN NOT EXISTS(SELECT 1 FROM current_review_tasks t JOIN requests r ON r.id=t.requestId
 JOIN workflow_review_readiness w ON w.requestId=r.id JOIN users u ON u.id=NEW.actor
 WHERE t.id=NEW.taskId AND t.decision IS NULL AND w.returned=0 AND t.current=1
 AND r.status IN ('draft','approval','payment','ready') AND u.active=1 AND u.deletedAt IS NULL
 AND (u.role='admin' OR (u.id!=r.createdBy AND (u.role='manager' OR
 (u.role='approver' AND t.assigneeId=u.id AND ((t.scope='legal' AND u.canReviewLegal=1) OR (t.scope='underwriting' AND u.canUnderwrite=1))))))
 AND (NEW.decision='returned' OR t.scope!='legal' OR NEW.draftDocumentId=
 (SELECT draftId FROM issuance_readiness WHERE requestId=r.id)))
BEGIN SELECT RAISE(ABORT,'REVIEW_DECISION_INVALID'); END;

-- A reference added for filing should not make an otherwise unchanged signed document stale.
CREATE VIEW document_term_snapshots AS
 SELECT requestId,'current' source,requestId sourceId,termsJson FROM customer_document_terms
 UNION ALL SELECT requestId,'signature',id,termsJson FROM customer_signatures
 UNION ALL SELECT d.entityId,'generated',d.id,json_extract(f.snapshotJson,'$.termsJson')
 FROM documents d JOIN document_files f ON f.documentId=d.id
 WHERE d.entityType='guarantee' AND f.templateKind IS NOT NULL;

CREATE VIEW filing_neutral_document_terms AS
 SELECT requestId,source,sourceId,json_object(
 'contract',json(json_remove(COALESCE(json_extract(termsJson,'$.contract'),termsJson),'$.contractNumber')),
 'legacyMinimumFeeMinor',json_extract(termsJson,'$.documentData.legacyMinimumFeeMinor'),
 'purpose',COALESCE(json_extract(termsJson,'$.documentData.purpose'),''),
 'contractAmountMinor',json_extract(termsJson,'$.documentData.contractAmountMinor'),
 'contractCurrency',COALESCE(json_extract(termsJson,'$.documentData.contractCurrency'),'ILS'),
 'contractEndsOn',json_extract(termsJson,'$.documentData.contractEndsOn'),
 'wordingSource',COALESCE(json_extract(termsJson,'$.documentData.wordingSource'),'attached'),
 'wording',COALESCE(json_extract(termsJson,'$.documentData.wording'),''),
 'wordingReference',COALESCE(json_extract(termsJson,'$.documentData.wordingReference'),''),
 'assignmentRequired',COALESCE(json_extract(termsJson,'$.documentData.assignmentRequired'),0),
 'debtorName',COALESCE(json_extract(termsJson,'$.documentData.debtorName'),''),
 'debtorAlias',COALESCE(json_extract(termsJson,'$.documentData.debtorAlias'),''),
 'contractAmountWords',COALESCE(json_extract(termsJson,'$.documentData.contractAmountWords'),'')
 ) termsJson FROM document_term_snapshots;

CREATE VIEW customer_document_sources AS
 SELECT r.id requestId,'draft' kind,i.draftId sourceId FROM requests r
 JOIN issuance_readiness i ON i.requestId=r.id WHERE i.draftId IS NOT NULL
 UNION ALL
 SELECT r.id,k.kind,(SELECT id FROM documents WHERE entityType='guarantee' AND entityId=r.id
                     AND kind=k.label ORDER BY rowid DESC LIMIT 1)
 FROM requests r CROSS JOIN (SELECT 'request' kind,'טופס בקשה' label
   UNION ALL SELECT 'fees','נספח עמלות' UNION ALL SELECT 'assignment','המחאת זכות') k;

DROP VIEW current_customer_signatures;
CREATE VIEW current_customer_signatures AS
 SELECT s.* FROM customer_signatures s JOIN customer_document_terms t ON t.requestId=s.requestId
 JOIN customer_document_sources src ON src.requestId=s.requestId AND src.kind=s.kind
 LEFT JOIN wording_document_versions w ON w.id=s.sourceId AND s.kind='draft'
 WHERE COALESCE(w.versionId,s.sourceId)=src.sourceId AND (
   s.termsJson=t.termsJson
   OR (s.kind='request' AND json_remove(COALESCE(json_extract(s.termsJson,'$.contract'),s.termsJson),'$.contractNumber')=json_remove(t.baseTermsJson,'$.contractNumber'))
   OR (s.kind IN ('draft','fees') AND EXISTS(SELECT 1 FROM filing_neutral_document_terms before
        JOIN filing_neutral_document_terms now ON now.requestId=before.requestId AND now.source='current'
        WHERE before.requestId=s.requestId AND before.source='signature' AND before.sourceId=s.id
        AND before.termsJson=now.termsJson)));

DROP TRIGGER customer_signature_validate;
CREATE TRIGGER customer_signature_validate BEFORE INSERT ON customer_signatures
WHEN NOT EXISTS(SELECT 1 FROM customer_document_terms t JOIN documents src ON src.id=NEW.sourceId
 JOIN documents signed ON signed.id=NEW.documentId
 JOIN customer_document_sources current ON current.requestId=t.requestId AND current.kind=NEW.kind AND current.sourceId=src.id
 WHERE t.requestId=NEW.requestId AND NEW.termsJson=t.termsJson AND src.entityType='guarantee' AND signed.entityType='guarantee'
 AND src.entityId=t.requestId AND signed.entityId=t.requestId
 AND signed.kind=CASE NEW.kind WHEN 'request' THEN 'טופס בקשה חתום' WHEN 'draft' THEN 'אישור נוסח חתום'
  WHEN 'fees' THEN 'נספח עמלות חתום' WHEN 'assignment' THEN 'המחאת זכות חתומה' END
 AND NOT EXISTS(SELECT 1 FROM document_files f WHERE f.documentId=src.id AND f.templateKind IS NOT NULL
   AND json_extract(f.snapshotJson,'$.termsJson') IS NOT t.termsJson
   AND NOT (NEW.kind IN ('request','draft','fees') AND EXISTS(SELECT 1 FROM filing_neutral_document_terms before
       JOIN filing_neutral_document_terms now ON now.requestId=before.requestId AND now.source='current'
       WHERE before.requestId=NEW.requestId AND before.source='generated' AND before.sourceId=src.id
       AND before.termsJson=now.termsJson))))
BEGIN SELECT RAISE(ABORT,'CUSTOMER_SIGNATURE_INVALID'); END;
