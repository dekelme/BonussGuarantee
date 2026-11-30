-- Direct issuance still requires current wording approval and applicable customer signatures.
DROP TRIGGER issue_document_gate;
CREATE TRIGGER issue_document_gate BEFORE UPDATE OF status ON requests
WHEN OLD.status!='active' AND NEW.status='active' AND OLD.releasedAt IS NULL
 AND NOT EXISTS(
   SELECT 1 FROM guarantee_amendments a
   WHERE a.requestId=OLD.id AND a.baseVersion=OLD.version AND a.kind='amend' AND a.status='applied'
     AND json_extract(a.proposedJson,'$.principalMinor')=NEW.principalMinor
     AND json_extract(a.proposedJson,'$.endsOn')=NEW.endsOn AND a.approvedPricing=NEW.pricing
 )
 AND (
   OLD.status NOT IN ('payment','ready')
   OR NEW.companyId IS NOT OLD.companyId
   OR NEW.beneficiaryId IS NOT OLD.beneficiaryId
   OR NEW.guarantorId IS NOT OLD.guarantorId
   OR NEW.facilityId IS NOT OLD.facilityId
   OR NEW.type IS NOT OLD.type
   OR NEW.principalMinor IS NOT OLD.principalMinor
   OR NEW.startsOn IS NOT OLD.startsOn
   OR NEW.endsOn IS NOT OLD.endsOn
   OR NEW.releaseOn IS NOT OLD.releaseOn
   OR NEW.claimDays IS NOT OLD.claimDays
   OR NEW.currency IS NOT OLD.currency
   OR NEW.contractNumber IS NOT OLD.contractNumber
   OR NEW.fronterId IS NOT OLD.fronterId
   OR NEW.pricing IS NOT OLD.pricing
   OR NOT EXISTS(
     SELECT 1 FROM issuance_readiness WHERE requestId=OLD.id AND wordingApproved=1
       AND (OLD.fronterId IS NULL OR evidenceId IS NOT NULL)
   )
 )
BEGIN
  SELECT RAISE(ABORT,'ISSUANCE_DOCUMENTS_REQUIRED');
END;

DROP TRIGGER customer_issue_gate;
CREATE TRIGGER customer_issue_gate BEFORE UPDATE OF status ON requests
WHEN OLD.status!='active' AND OLD.releasedAt IS NULL AND NEW.status='active' AND NEW.customerWorkflow=1
 AND NOT EXISTS(
   SELECT 1 FROM guarantee_amendments a
   WHERE a.requestId=OLD.id AND a.baseVersion=OLD.version AND a.kind='amend' AND a.status='applied'
 )
 AND EXISTS(
   SELECT 1 FROM issuance_readiness WHERE requestId=OLD.id AND wordingApproved=1
     AND (OLD.fronterId IS NULL OR evidenceId IS NOT NULL)
 )
 AND (
   (SELECT COUNT(DISTINCT kind) FROM current_customer_signatures
    WHERE requestId=NEW.id AND kind IN ('request','draft'))<2
   OR (
     COALESCE((SELECT json_extract(dataJson,'$.assignmentRequired')
               FROM document_profiles WHERE requestId=NEW.id),0)=1
     AND NOT EXISTS(
       SELECT 1 FROM current_customer_signatures WHERE requestId=NEW.id AND kind='assignment'
     )
   )
 )
BEGIN
  SELECT RAISE(ABORT,'CUSTOMER_DOCUMENTS_REQUIRED');
END;


CREATE TABLE guarantee_number_reservations (
 requestId TEXT PRIMARY KEY REFERENCES requests(id),
 sequence INTEGER NOT NULL UNIQUE,
 number TEXT NOT NULL UNIQUE
);
ALTER TABLE requests ADD COLUMN paymentDeferred INTEGER NOT NULL DEFAULT 0 CHECK(paymentDeferred IN (0,1));
INSERT INTO sqlite_sequence(name,seq)
 SELECT 'guarantees',0 WHERE NOT EXISTS(SELECT 1 FROM sqlite_sequence WHERE name='guarantees');
DROP TRIGGER issue_request;
CREATE TRIGGER issue_request AFTER UPDATE OF status ON requests
WHEN NEW.status='active' AND OLD.status IN ('payment','ready')
BEGIN
 INSERT INTO guarantees(sequence,requestId) VALUES(
   (SELECT sequence FROM guarantee_number_reservations WHERE requestId=NEW.id),NEW.id);
END;
DROP TRIGGER guarantee_number;
CREATE TRIGGER guarantee_number AFTER INSERT ON guarantees BEGIN
 UPDATE guarantees SET number=COALESCE(
  (SELECT number FROM guarantee_number_reservations WHERE requestId=NEW.requestId),
  COALESCE((SELECT json_extract(value,'$.prefixes.'||(SELECT type FROM requests WHERE id=NEW.requestId)) FROM system_settings WHERE key='numbering'),'BG')
  ||'-'||printf('%0*d',(SELECT json_extract(value,'$.digits') FROM system_settings WHERE key='numbering'),NEW.sequence)
 ) WHERE sequence=NEW.sequence;
END;
