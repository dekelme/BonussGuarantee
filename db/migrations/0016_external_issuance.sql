CREATE TABLE wording_reviews (
 id TEXT PRIMARY KEY, requestId TEXT NOT NULL REFERENCES requests(id), documentId TEXT NOT NULL REFERENCES documents(id),
 decision TEXT NOT NULL CHECK(decision IN ('approved','rejected')), termsJson TEXT NOT NULL CHECK(json_valid(termsJson)),
 actor TEXT NOT NULL REFERENCES users(id), reference TEXT NOT NULL CHECK(length(trim(reference))>0), reason TEXT NOT NULL,
 createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE issuance_evidence (
 id TEXT PRIMARY KEY, requestId TEXT NOT NULL REFERENCES requests(id), reviewId TEXT NOT NULL REFERENCES wording_reviews(id),
 documentId TEXT NOT NULL REFERENCES documents(id), actor TEXT NOT NULL REFERENCES users(id), reference TEXT NOT NULL CHECK(length(trim(reference))>0),
 createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX wording_request ON wording_reviews(requestId,createdAt);
CREATE INDEX issuance_request ON issuance_evidence(requestId,reviewId);
CREATE INDEX document_kind ON documents(entityType,entityId,kind);

-- Canonical SQL snapshot: changes to contract terms or indexation definitions invalidate approval.
CREATE VIEW guarantee_contract_terms AS SELECT r.id requestId, json_object(
 'companyId',r.companyId,'beneficiaryId',r.beneficiaryId,'guarantorId',r.guarantorId,'facilityId',r.facilityId,
 'type',r.type,'principalMinor',r.principalMinor,'startsOn',r.startsOn,'endsOn',r.endsOn,
 'releaseOn',r.releaseOn,'claimDays',r.claimDays,'currency',r.currency,'contractNumber',r.contractNumber,
 'fronterId',r.fronterId,'pricing',r.pricing,
 'indexation',(SELECT json_group_array(json_object('weightBps',weightBps,'baseValueId',baseValueId)) FROM
   (SELECT weightBps,baseValueId FROM index_components WHERE requestId=r.id ORDER BY COALESCE(baseValueId,''),weightBps))
) termsJson FROM requests r;

CREATE VIEW issuance_readiness AS SELECT t.requestId, d.id draftId, w.id reviewId, w.decision,
 CASE WHEN w.documentId=d.id AND w.decision='approved' AND w.termsJson=t.termsJson THEN 1 ELSE 0 END wordingApproved,
 e.id evidenceId, e.documentId signedDocumentId
 FROM guarantee_contract_terms t
 LEFT JOIN documents d ON d.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='guarantee' AND entityId=t.requestId AND kind IN ('טיוטת ערבות','נוסח ערבות'))
 LEFT JOIN wording_reviews w ON w.rowid=(SELECT MAX(rowid) FROM wording_reviews WHERE requestId=t.requestId)
 LEFT JOIN issuance_evidence e ON e.rowid=(SELECT MAX(rowid) FROM issuance_evidence WHERE requestId=t.requestId AND reviewId=w.id)
 AND e.documentId=(SELECT id FROM documents WHERE entityType='guarantee' AND entityId=t.requestId AND kind='ערבות סופית' ORDER BY rowid DESC LIMIT 1);

CREATE TRIGGER wording_review_validate BEFORE INSERT ON wording_reviews BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM requests r JOIN users u ON u.id=NEW.actor JOIN documents d ON d.id=NEW.documentId
  JOIN guarantee_contract_terms t ON t.requestId=r.id JOIN issuance_readiness i ON i.requestId=r.id
  WHERE r.id=NEW.requestId AND r.status IN ('draft','approval','payment','ready')
  AND u.active=1 AND u.role IN ('approver','manager') AND u.id!=r.createdBy AND u.id!=d.actor
  AND i.draftId=d.id AND d.entityId=r.id AND d.entityType='guarantee' AND NEW.termsJson=t.termsJson
 ) THEN RAISE(ABORT,'WORDING_REVIEW_INVALID') END;
END;
CREATE TRIGGER issuance_evidence_validate BEFORE INSERT ON issuance_evidence BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM issuance_readiness i JOIN requests r ON r.id=i.requestId JOIN documents d ON d.id=NEW.documentId
  JOIN users u ON u.id=NEW.actor
  WHERE i.requestId=NEW.requestId AND r.status='ready' AND i.wordingApproved=1 AND i.reviewId=NEW.reviewId
  AND d.entityId=r.id AND d.entityType='guarantee' AND d.kind='ערבות סופית'
  AND d.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='guarantee' AND entityId=r.id AND kind='ערבות סופית')
  AND u.active=1 AND u.role IN ('operator','approver','manager','admin')
 ) THEN RAISE(ABORT,'ISSUANCE_EVIDENCE_INVALID') END;
END;
CREATE TRIGGER issue_document_gate BEFORE UPDATE OF status ON requests
WHEN OLD.status!='active' AND NEW.status='active' AND OLD.releasedAt IS NULL
BEGIN
 SELECT CASE WHEN OLD.status!='ready' THEN RAISE(ABORT,'ISSUANCE_DOCUMENTS_REQUIRED') END;
 SELECT CASE WHEN NEW.companyId IS NOT OLD.companyId OR NEW.beneficiaryId IS NOT OLD.beneficiaryId
 OR NEW.guarantorId IS NOT OLD.guarantorId OR NEW.facilityId IS NOT OLD.facilityId
 OR NEW.type IS NOT OLD.type OR NEW.principalMinor IS NOT OLD.principalMinor
 OR NEW.startsOn IS NOT OLD.startsOn OR NEW.endsOn IS NOT OLD.endsOn
 OR NEW.releaseOn IS NOT OLD.releaseOn OR NEW.claimDays IS NOT OLD.claimDays
 OR NEW.currency IS NOT OLD.currency OR NEW.contractNumber IS NOT OLD.contractNumber
 OR NEW.fronterId IS NOT OLD.fronterId OR NEW.pricing IS NOT OLD.pricing
 THEN RAISE(ABORT,'ISSUANCE_DOCUMENTS_REQUIRED') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM issuance_readiness WHERE requestId=OLD.id AND wordingApproved=1 AND evidenceId IS NOT NULL)
 THEN RAISE(ABORT,'ISSUANCE_DOCUMENTS_REQUIRED') END;
END;
CREATE TRIGGER wording_reviews_no_update BEFORE UPDATE ON wording_reviews BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER wording_reviews_no_delete BEFORE DELETE ON wording_reviews BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER issuance_evidence_no_update BEFORE UPDATE ON issuance_evidence BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER issuance_evidence_no_delete BEFORE DELETE ON issuance_evidence BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
