CREATE TABLE guarantee_amendments (
 id TEXT PRIMARY KEY,requestId TEXT NOT NULL REFERENCES requests(id),
 kind TEXT NOT NULL CHECK(kind IN ('amend','earlyReturn')),
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approval','payment','ready','applied','rejected','cancelled')),
 version INTEGER NOT NULL DEFAULT 1,baseVersion INTEGER NOT NULL,
 beforeJson TEXT NOT NULL CHECK(json_valid(beforeJson)),proposedJson TEXT NOT NULL CHECK(json_valid(proposedJson)),
 suggestedPricing TEXT NOT NULL CHECK(json_valid(suggestedPricing)),approvedPricing TEXT CHECK(approvedPricing IS NULL OR json_valid(approvedPricing)),
 paidBeforeMinor INTEGER,deltaMinor INTEGER,
 createdBy TEXT NOT NULL REFERENCES users(id),approvedBy TEXT REFERENCES users(id),
 requestDocumentId TEXT REFERENCES documents(id),draftDocumentId TEXT REFERENCES documents(id),draftSourceId TEXT REFERENCES documents(id),
 approvalReason TEXT,approvalReference TEXT,settlementReference TEXT,
 underwritingJson TEXT CHECK(underwritingJson IS NULL OR json_valid(underwritingJson)),
 finalDocumentId TEXT REFERENCES documents(id),feesDocumentId TEXT REFERENCES documents(id),
 createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 updatedAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX amendment_one_open ON guarantee_amendments(requestId) WHERE status IN ('draft','approval','payment','ready');
CREATE INDEX amendments_request ON guarantee_amendments(requestId,createdAt);
CREATE VIEW amendment_reservations AS SELECT a.id,a.requestId,r.facilityId,MAX(0,json_extract(a.proposedJson,'$.principalMinor')-r.principalMinor) reservedMinor
 FROM guarantee_amendments a JOIN requests r ON r.id=a.requestId
 WHERE a.kind='amend' AND a.status IN ('approval','payment','ready') AND r.releasedAt IS NULL;
DROP VIEW facility_balances;
CREATE VIEW facility_balances AS SELECT f.*,
 COALESCE((SELECT SUM(r.principalMinor) FROM requests r WHERE r.facilityId=f.id AND r.status IN ('active','expired','claimed') AND r.releasedAt IS NULL),0) activeMinor,
 COALESCE((SELECT SUM(r.principalMinor) FROM requests r WHERE r.facilityId=f.id AND r.status IN ('approval','payment','ready')),0)+COALESCE((SELECT SUM(a.reservedMinor) FROM amendment_reservations a WHERE a.facilityId=f.id),0) reservedMinor,
 COALESCE((SELECT SUM(r.indexedMinor) FROM requests r WHERE r.facilityId=f.id AND r.status IN ('active','expired','claimed') AND r.releasedAt IS NULL),0) exposureMinor FROM facilities f;
DROP TRIGGER capacity_update;
CREATE TRIGGER capacity_update BEFORE UPDATE ON requests WHEN NEW.status IN ('approval','payment','ready','active','expired','claimed') AND NEW.releasedAt IS NULL
 AND NEW.principalMinor>(SELECT f.limitMinor-COALESCE((SELECT SUM(r.principalMinor) FROM requests r WHERE r.facilityId=NEW.facilityId AND r.id<>NEW.id AND r.releasedAt IS NULL AND r.status IN ('approval','payment','ready','active','expired','claimed')),0)-COALESCE((SELECT SUM(a.reservedMinor) FROM amendment_reservations a WHERE a.facilityId=NEW.facilityId),0) FROM facilities f WHERE f.id=NEW.facilityId)
 BEGIN SELECT RAISE(ABORT,'CAPACITY_EXCEEDED'); END;
CREATE TRIGGER amendment_capacity BEFORE UPDATE OF status ON guarantee_amendments WHEN NEW.kind='amend' AND NEW.status IN ('approval','payment','ready') AND OLD.status NOT IN ('approval','payment','ready')
 AND MAX(0,json_extract(NEW.proposedJson,'$.principalMinor')-json_extract(NEW.beforeJson,'$.principalMinor'))>(SELECT f.limitMinor-f.activeMinor-f.reservedMinor FROM facility_balances f JOIN requests r ON r.facilityId=f.id WHERE r.id=NEW.requestId)
 BEGIN SELECT RAISE(ABORT,'CAPACITY_EXCEEDED'); END;
CREATE TRIGGER amendment_no_delete BEFORE DELETE ON guarantee_amendments BEGIN SELECT RAISE(ABORT,'BUSINESS_RECORD_RETENTION'); END;
CREATE TRIGGER amendment_terminal_immutable BEFORE UPDATE ON guarantee_amendments WHEN OLD.status IN ('applied','rejected','cancelled') BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER amendment_documents_closed BEFORE INSERT ON documents WHEN NEW.entityType='amendment' AND EXISTS(SELECT 1 FROM guarantee_amendments a WHERE a.id=NEW.entityId AND a.status IN ('applied','rejected','cancelled')) BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER amendment_terms_immutable BEFORE UPDATE ON guarantee_amendments WHEN NEW.beforeJson IS NOT OLD.beforeJson OR NEW.proposedJson IS NOT OLD.proposedJson OR NEW.baseVersion!=OLD.baseVersion OR NEW.createdBy!=OLD.createdBy OR NEW.requestId!=OLD.requestId OR NEW.kind!=OLD.kind BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER amendment_apply_validate BEFORE UPDATE OF status ON guarantee_amendments WHEN NEW.status='applied' AND NOT EXISTS(
 SELECT 1 FROM requests r JOIN users u ON u.id=NEW.approvedBy JOIN documents req ON req.id=NEW.requestDocumentId JOIN documents final ON final.id=NEW.finalDocumentId
 WHERE r.id=NEW.requestId AND r.version=NEW.baseVersion AND r.status IN ('active','expired') AND r.releasedAt IS NULL AND OLD.status='ready'
 AND u.active=1 AND u.role IN ('manager','admin') AND (u.role='admin' OR u.id!=NEW.createdBy)
 AND NEW.approvedPricing IS NOT NULL AND NEW.paidBeforeMinor>=0 AND NEW.deltaMinor=json_extract(NEW.approvedPricing,'$.totalMinor')-NEW.paidBeforeMinor
 AND length(trim(NEW.approvalReason))>=3 AND length(trim(NEW.approvalReference))>0
 AND (NEW.deltaMinor=0 OR length(trim(NEW.settlementReference))>0)
 AND req.entityType='amendment' AND req.entityId=NEW.id AND req.kind='טופס בקשת שינוי חתום'
 AND req.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='amendment' AND entityId=NEW.id AND kind='טופס בקשת שינוי חתום')
 AND final.entityType='amendment' AND final.entityId=NEW.id AND final.kind=CASE NEW.kind WHEN 'amend' THEN 'שינוי סופי' ELSE 'מסמך ביטול ממוטב / מנפיק' END
 AND final.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='amendment' AND entityId=NEW.id AND kind=final.kind)
 AND (NEW.kind!='earlyReturn' OR final.id=NEW.draftDocumentId)
 AND (NEW.kind='earlyReturn' OR EXISTS(SELECT 1 FROM documents draft JOIN documents source ON source.id=NEW.draftSourceId JOIN documents fees ON fees.id=NEW.feesDocumentId
 WHERE draft.id=NEW.draftDocumentId AND draft.entityType='amendment' AND draft.entityId=NEW.id AND draft.kind='אישור נוסח שינוי חתום'
 AND source.entityType='amendment' AND source.entityId=NEW.id AND source.kind='טיוטת שינוי'
 AND fees.entityType='amendment' AND fees.entityId=NEW.id AND fees.kind='נספח עמלות שינוי חתום'
 AND source.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='amendment' AND entityId=NEW.id AND kind='טיוטת שינוי')
 AND draft.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='amendment' AND entityId=NEW.id AND kind='אישור נוסח שינוי חתום')
 AND fees.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='amendment' AND entityId=NEW.id AND kind='נספח עמלות שינוי חתום')))
) BEGIN SELECT RAISE(ABORT,'AMENDMENT_DOCUMENTS_REQUIRED'); END;
-- Explicit, documented early return is distinct from the existing expiry/claim-day policy.
DROP TRIGGER request_release_authorization;
CREATE TRIGGER request_release_authorization BEFORE UPDATE OF releasedAt,status ON requests
 WHEN OLD.status IN ('active','expired','claimed') AND OLD.releasedAt IS NULL AND (NEW.releasedAt IS NOT NULL OR NEW.status NOT IN ('active','expired','claimed'))
 AND (NEW.status!='returned' OR NEW.releasedAt IS NULL OR (NOT EXISTS(SELECT 1 FROM release_authorizations a WHERE a.requestId=OLD.id AND a.requestVersion=OLD.version AND a.releasedAt=NEW.releasedAt)
 AND NOT EXISTS(SELECT 1 FROM guarantee_amendments a WHERE a.requestId=OLD.id AND a.baseVersion=OLD.version AND a.kind='earlyReturn' AND a.status='applied' AND OLD.status IN ('active','expired'))))
 BEGIN SELECT RAISE(ABORT,'RELEASE_AUTHORIZATION_REQUIRED'); END;
-- Reactivating an expired guarantee is allowed only through a verified amendment.
DROP TRIGGER issue_document_gate;
CREATE TRIGGER issue_document_gate BEFORE UPDATE OF status ON requests WHEN OLD.status!='active' AND NEW.status='active' AND OLD.releasedAt IS NULL
 AND NOT EXISTS(SELECT 1 FROM guarantee_amendments a WHERE a.requestId=OLD.id AND a.baseVersion=OLD.version AND a.kind='amend' AND a.status='applied' AND json_extract(a.proposedJson,'$.principalMinor')=NEW.principalMinor AND json_extract(a.proposedJson,'$.endsOn')=NEW.endsOn AND a.approvedPricing=NEW.pricing)
 AND (OLD.status!='ready' OR NEW.companyId IS NOT OLD.companyId OR NEW.beneficiaryId IS NOT OLD.beneficiaryId OR NEW.guarantorId IS NOT OLD.guarantorId OR NEW.facilityId IS NOT OLD.facilityId OR NEW.type IS NOT OLD.type OR NEW.principalMinor IS NOT OLD.principalMinor OR NEW.startsOn IS NOT OLD.startsOn OR NEW.endsOn IS NOT OLD.endsOn OR NEW.releaseOn IS NOT OLD.releaseOn OR NEW.claimDays IS NOT OLD.claimDays OR NEW.currency IS NOT OLD.currency OR NEW.contractNumber IS NOT OLD.contractNumber OR NEW.fronterId IS NOT OLD.fronterId OR NEW.pricing IS NOT OLD.pricing OR NOT EXISTS(SELECT 1 FROM issuance_readiness WHERE requestId=OLD.id AND wordingApproved=1 AND evidenceId IS NOT NULL))
 BEGIN SELECT RAISE(ABORT,'ISSUANCE_DOCUMENTS_REQUIRED'); END;
DROP TRIGGER customer_issue_gate;
CREATE TRIGGER customer_issue_gate BEFORE UPDATE OF status ON requests WHEN OLD.status!='active' AND OLD.releasedAt IS NULL AND NEW.status='active' AND NEW.customerWorkflow=1
 AND NOT EXISTS(SELECT 1 FROM guarantee_amendments a WHERE a.requestId=OLD.id AND a.baseVersion=OLD.version AND a.kind='amend' AND a.status='applied')
 AND EXISTS(SELECT 1 FROM issuance_readiness WHERE requestId=OLD.id AND wordingApproved=1 AND evidenceId IS NOT NULL)
 AND ((SELECT COUNT(DISTINCT kind) FROM current_customer_signatures WHERE requestId=NEW.id AND kind IN ('request','draft','fees'))<3 OR (COALESCE((SELECT json_extract(dataJson,'$.assignmentRequired') FROM document_profiles WHERE requestId=NEW.id),0)=1 AND NOT EXISTS(SELECT 1 FROM current_customer_signatures WHERE requestId=NEW.id AND kind='assignment')))
 BEGIN SELECT RAISE(ABORT,'CUSTOMER_DOCUMENTS_REQUIRED'); END;
