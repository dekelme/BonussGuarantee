ALTER TABLE agents ADD COLUMN settlementMethod TEXT NOT NULL DEFAULT 'legacy'
 CHECK(settlementMethod IN ('legacy','monthly','bimonthly','quarterAccrued','quarterFull'));
ALTER TABLE agents ADD COLUMN settlementBasis TEXT NOT NULL DEFAULT 'collected'
 CHECK(settlementBasis IN ('collected','principal'));

CREATE TABLE agent_issuance_terms (
 requestId TEXT PRIMARY KEY REFERENCES guarantees(requestId),
 principalMinor INTEGER NOT NULL, endsOn TEXT NOT NULL
);
INSERT INTO agent_issuance_terms(requestId,principalMinor,endsOn)
 SELECT g.requestId,
  COALESCE(json_extract(a.beforeJson,'$.principalMinor'),r.principalMinor),
  COALESCE(json_extract(a.beforeJson,'$.endsOn'),r.endsOn)
 FROM guarantees g JOIN requests r ON r.id=g.requestId
 LEFT JOIN guarantee_amendments a ON a.rowid=(
   SELECT MIN(first.rowid) FROM guarantee_amendments first WHERE first.requestId=r.id AND first.status='applied'
 );
CREATE TRIGGER agent_issuance_capture AFTER INSERT ON guarantees
BEGIN
 INSERT INTO agent_issuance_terms(requestId,principalMinor,endsOn)
 SELECT NEW.requestId,principalMinor,endsOn FROM requests WHERE id=NEW.requestId;
END;
