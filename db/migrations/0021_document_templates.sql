ALTER TABLE requests ADD COLUMN customerWorkflow INTEGER NOT NULL DEFAULT 0 CHECK(customerWorkflow IN (0,1));
CREATE TABLE document_profiles (
 requestId TEXT PRIMARY KEY REFERENCES requests(id), dataJson TEXT NOT NULL CHECK(json_valid(dataJson)),
 version INTEGER NOT NULL DEFAULT 1, updatedBy TEXT NOT NULL REFERENCES users(id),
 updatedAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Small private files only. Larger signed scans remain HTTPS links until R2 is enabled.
CREATE TABLE document_files (
 documentId TEXT PRIMARY KEY REFERENCES documents(id), contentBase64 TEXT NOT NULL,
 mime TEXT NOT NULL, size INTEGER NOT NULL CHECK(size>0 AND size<=1048576), sha256 TEXT NOT NULL,
 templateKind TEXT CHECK(templateKind IN ('request','draft','fees','assignment')), templateHash TEXT,
 snapshotJson TEXT CHECK(snapshotJson IS NULL OR json_valid(snapshotJson))
);
CREATE TABLE customer_signatures (
 id TEXT PRIMARY KEY, requestId TEXT NOT NULL REFERENCES requests(id), kind TEXT NOT NULL CHECK(kind IN ('request','draft','fees','assignment')),
 sourceId TEXT NOT NULL REFERENCES documents(id), documentId TEXT NOT NULL REFERENCES documents(id),
 signerName TEXT NOT NULL, signedOn TEXT NOT NULL, termsJson TEXT NOT NULL CHECK(json_valid(termsJson)),
 actor TEXT NOT NULL REFERENCES users(id), reason TEXT NOT NULL,
 createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')), CHECK(sourceId!=documentId)
);
CREATE INDEX signatures_request ON customer_signatures(requestId,kind);
CREATE UNIQUE INDEX signature_copy_once ON customer_signatures(documentId);
CREATE TRIGGER document_files_no_update BEFORE UPDATE ON document_files BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER document_files_no_delete BEFORE DELETE ON document_files BEGIN SELECT RAISE(ABORT,'BUSINESS_RECORD_RETENTION'); END;
CREATE TRIGGER customer_signatures_no_update BEFORE UPDATE ON customer_signatures BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER customer_signatures_no_delete BEFORE DELETE ON customer_signatures BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
ALTER TABLE wording_reviews ADD COLUMN baseTermsJson TEXT;
-- Legacy snapshots stay compatible when no document profile has been saved.
CREATE VIEW customer_document_terms AS
 SELECT t.requestId,t.termsJson baseTermsJson,
 CASE WHEN p.requestId IS NULL THEN t.termsJson ELSE json_object('contract',json(t.termsJson),'documentData',json_object(
 'agreementReference',json_extract(p.dataJson,'$.agreementReference'),'legacyMinimumFeeMinor',json_extract(p.dataJson,'$.legacyMinimumFeeMinor'),
 'purpose',json_extract(p.dataJson,'$.purpose'),'contractAmountMinor',json_extract(p.dataJson,'$.contractAmountMinor'),
 'contractCurrency',json_extract(p.dataJson,'$.contractCurrency'),'contractEndsOn',json_extract(p.dataJson,'$.contractEndsOn'),
 'wordingSource',json_extract(p.dataJson,'$.wordingSource'),'wording',json_extract(p.dataJson,'$.wording'),
 'wordingReference',json_extract(p.dataJson,'$.wordingReference'),'assignmentRequired',json_extract(p.dataJson,'$.assignmentRequired'),
 'debtorName',json_extract(p.dataJson,'$.debtorName'),'debtorAlias',json_extract(p.dataJson,'$.debtorAlias'),'contractAmountWords',json_extract(p.dataJson,'$.contractAmountWords'))) END termsJson
 FROM guarantee_contract_terms t LEFT JOIN document_profiles p ON p.requestId=t.requestId;
CREATE VIEW current_customer_signatures AS
 SELECT s.* FROM customer_signatures s JOIN customer_document_terms t ON t.requestId=s.requestId
 WHERE s.termsJson=t.termsJson AND s.sourceId=(SELECT d.id FROM documents d
 WHERE d.entityType='guarantee' AND d.entityId=s.requestId AND
 ((s.kind='draft' AND d.kind IN ('טיוטת ערבות','נוסח ערבות')) OR (s.kind='request' AND d.kind='טופס בקשה')
 OR (s.kind='fees' AND d.kind='נספח עמלות') OR (s.kind='assignment' AND d.kind='המחאת זכות'))
 ORDER BY d.rowid DESC LIMIT 1);
CREATE TRIGGER customer_signature_validate BEFORE INSERT ON customer_signatures
WHEN NOT EXISTS (SELECT 1 FROM customer_document_terms t JOIN documents src ON src.id=NEW.sourceId JOIN documents signed ON signed.id=NEW.documentId
 WHERE t.requestId=NEW.requestId AND NEW.termsJson=t.termsJson AND src.entityType='guarantee' AND signed.entityType='guarantee'
 AND NOT EXISTS(SELECT 1 FROM document_files f WHERE f.documentId=src.id AND f.templateKind IS NOT NULL AND json_extract(f.snapshotJson,'$.termsJson') IS NOT t.termsJson)
 AND src.entityId=t.requestId AND signed.entityId=t.requestId AND signed.kind=CASE NEW.kind WHEN 'request' THEN 'טופס בקשה חתום' WHEN 'draft' THEN 'אישור נוסח חתום' WHEN 'fees' THEN 'נספח עמלות חתום' WHEN 'assignment' THEN 'המחאת זכות חתומה' END
 AND src.id=(SELECT id FROM documents WHERE entityType='guarantee' AND entityId=t.requestId AND kind IN
 (CASE NEW.kind WHEN 'request' THEN 'טופס בקשה' WHEN 'draft' THEN 'טיוטת ערבות' WHEN 'fees' THEN 'נספח עמלות' WHEN 'assignment' THEN 'המחאת זכות' END,CASE WHEN NEW.kind='draft' THEN 'נוסח ערבות' ELSE '' END) ORDER BY rowid DESC LIMIT 1))
BEGIN SELECT RAISE(ABORT,'CUSTOMER_SIGNATURE_INVALID'); END;
CREATE TRIGGER customer_issue_gate BEFORE UPDATE OF status ON requests WHEN OLD.status!='active' AND OLD.releasedAt IS NULL AND NEW.status='active' AND NEW.customerWorkflow=1 AND EXISTS(SELECT 1 FROM issuance_readiness WHERE requestId=OLD.id AND wordingApproved=1 AND evidenceId IS NOT NULL)
AND ((SELECT COUNT(DISTINCT kind) FROM current_customer_signatures WHERE requestId=NEW.id AND kind IN ('request','draft','fees'))<3
 OR (COALESCE((SELECT json_extract(dataJson,'$.assignmentRequired') FROM document_profiles WHERE requestId=NEW.id),0)=1 AND NOT EXISTS(SELECT 1 FROM current_customer_signatures WHERE requestId=NEW.id AND kind='assignment'))
)
BEGIN SELECT RAISE(ABORT,'CUSTOMER_DOCUMENTS_REQUIRED'); END;
CREATE TRIGGER document_profile_no_delete BEFORE DELETE ON document_profiles BEGIN SELECT RAISE(ABORT,'BUSINESS_RECORD_RETENTION'); END;
DROP VIEW issuance_readiness;
CREATE VIEW issuance_readiness AS SELECT t.requestId,d.id draftId,w.id reviewId,w.decision,
 CASE WHEN w.documentId=d.id AND w.decision='approved' AND COALESCE(w.baseTermsJson,w.termsJson)=t.baseTermsJson AND w.termsJson=t.termsJson THEN 1 ELSE 0 END wordingApproved,
 e.id evidenceId,e.documentId signedDocumentId
 FROM customer_document_terms t
 LEFT JOIN documents d ON d.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='guarantee' AND entityId=t.requestId AND kind IN ('טיוטת ערבות','נוסח ערבות'))
 LEFT JOIN wording_reviews w ON w.rowid=(SELECT MAX(rowid) FROM wording_reviews WHERE requestId=t.requestId)
 LEFT JOIN issuance_evidence e ON e.rowid=(SELECT MAX(rowid) FROM issuance_evidence WHERE requestId=t.requestId AND reviewId=w.id)
 AND e.documentId=(SELECT id FROM documents WHERE entityType='guarantee' AND entityId=t.requestId AND kind='ערבות סופית' ORDER BY rowid DESC LIMIT 1);
DROP TRIGGER wording_review_validate;
CREATE TRIGGER wording_review_validate BEFORE INSERT ON wording_reviews
WHEN NOT EXISTS(SELECT 1 FROM requests r JOIN users u ON u.id=NEW.actor JOIN documents d ON d.id=NEW.documentId JOIN customer_document_terms t ON t.requestId=r.id JOIN issuance_readiness i ON i.requestId=r.id
 WHERE r.id=NEW.requestId AND r.status IN ('draft','approval','payment','ready') AND u.active=1
 AND (u.role='admin' OR (u.role IN ('approver','manager') AND u.id!=r.createdBy AND u.id!=d.actor))
 AND i.draftId=d.id AND d.entityId=r.id AND d.entityType='guarantee' AND NEW.termsJson=t.termsJson AND COALESCE(NEW.baseTermsJson,NEW.termsJson)=t.baseTermsJson)
BEGIN SELECT RAISE(ABORT,'WORDING_REVIEW_INVALID'); END;
