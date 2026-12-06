-- Intake stays verified while the signed request describes the same guarantee.
CREATE VIEW application_intake_terms AS
 SELECT requestId,source,sourceId,json_object(
  'type',json_extract(terms,'$.type'),
  'principalMinor',json_extract(terms,'$.principalMinor'),
  'startsOn',json_extract(terms,'$.startsOn'),
  'endsOn',json_extract(terms,'$.endsOn'),
  'companyId',json_extract(terms,'$.companyId'),
  'beneficiaryId',json_extract(terms,'$.beneficiaryId'),
  'additionalBeneficiaries',(SELECT json_group_array(value) FROM
    (SELECT DISTINCT value FROM json_each(terms,'$.additionalBeneficiaryIds') ORDER BY value))
 ) termsJson
 FROM (SELECT requestId,source,sourceId,COALESCE(json_extract(termsJson,'$.contract'),termsJson) terms
       FROM document_term_snapshots WHERE source IN ('current','signature'));

DROP VIEW current_customer_signatures;
CREATE VIEW current_customer_signatures AS
 SELECT s.* FROM customer_signatures s JOIN customer_document_terms t ON t.requestId=s.requestId
 JOIN customer_document_sources src ON src.requestId=s.requestId AND src.kind=s.kind
 LEFT JOIN wording_document_versions w ON w.id=s.sourceId AND s.kind='draft'
 WHERE (s.kind='request'
   AND s.rowid=(SELECT MAX(rowid) FROM customer_signatures WHERE requestId=s.requestId AND kind='request')
   AND EXISTS(SELECT 1 FROM application_intake_terms signed
       JOIN application_intake_terms current ON current.requestId=signed.requestId AND current.source='current'
       WHERE signed.requestId=s.requestId AND signed.source='signature' AND signed.sourceId=s.id
         AND signed.termsJson=current.termsJson))
 OR (s.kind!='request' AND COALESCE(w.versionId,s.sourceId)=src.sourceId AND (
   s.termsJson=t.termsJson
   OR (s.kind IN ('draft','fees') AND EXISTS(SELECT 1 FROM filing_neutral_document_terms before
        JOIN filing_neutral_document_terms now ON now.requestId=before.requestId AND now.source='current'
        WHERE before.requestId=s.requestId AND before.source='signature' AND before.sourceId=s.id
        AND before.termsJson=now.termsJson))));

DROP TRIGGER issuance_evidence_validate;
CREATE TRIGGER issuance_evidence_validate BEFORE INSERT ON issuance_evidence BEGIN
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM issuance_readiness i JOIN requests r ON r.id=i.requestId JOIN documents d ON d.id=NEW.documentId
  JOIN users u ON u.id=NEW.actor
  WHERE i.requestId=NEW.requestId AND r.status IN ('payment','ready') AND i.wordingApproved=1 AND i.reviewId=NEW.reviewId
  AND d.entityId=r.id AND d.entityType='guarantee' AND d.kind='ערבות סופית'
  AND d.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='guarantee' AND entityId=r.id AND kind='ערבות סופית')
  AND u.active=1 AND u.role IN ('operator','approver','manager','admin')
 ) THEN RAISE(ABORT,'ISSUANCE_EVIDENCE_INVALID') END;
END;
