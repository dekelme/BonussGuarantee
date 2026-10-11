ALTER TABLE facilities ADD COLUMN startsOn TEXT;
ALTER TABLE facilities ADD COLUMN kind TEXT NOT NULL DEFAULT 'credit' CHECK(kind IN ('credit','standalone'));
ALTER TABLE facilities ADD COLUMN dayBasis INTEGER NOT NULL DEFAULT 360 CHECK(dayBasis IN (360,365,366));
ALTER TABLE facilities ADD COLUMN documentFeeTiers TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(documentFeeTiers));
ALTER TABLE facilities ADD COLUMN startApprovedBy TEXT REFERENCES users(id);
ALTER TABLE facilities ADD COLUMN startApprovalReason TEXT NOT NULL DEFAULT '';
ALTER TABLE requests ADD COLUMN ownerId TEXT REFERENCES companies(id);
ALTER TABLE requests ADD COLUMN outsideCompanyAcknowledged INTEGER NOT NULL DEFAULT 0 CHECK(outsideCompanyAcknowledged IN (0,1));
ALTER TABLE requests ADD COLUMN industrySector TEXT NOT NULL DEFAULT '';
ALTER TABLE requests ADD COLUMN industryOther TEXT NOT NULL DEFAULT '';
ALTER TABLE requests ADD COLUMN creditClass TEXT NOT NULL DEFAULT '';
ALTER TABLE fronters ADD COLUMN limitMinor INTEGER NOT NULL DEFAULT 0 CHECK(limitMinor>=0);
ALTER TABLE fronters ADD COLUMN annualRateBps INTEGER NOT NULL DEFAULT 0 CHECK(annualRateBps BETWEEN 0 AND 10000);
ALTER TABLE fronters ADD COLUMN documentFeeMinor INTEGER NOT NULL DEFAULT 0 CHECK(documentFeeMinor>=0);
CREATE TRIGGER facility_backdated_start BEFORE INSERT ON facilities
WHEN NEW.status='active' AND NEW.startsOn IS NOT NULL AND NEW.startsOn < date('now') AND NOT EXISTS(
 SELECT 1 FROM users WHERE id=NEW.startApprovedBy AND active=1 AND role IN ('manager','admin')
) BEGIN SELECT RAISE(ABORT,'FACILITY_START_REQUIRES_APPROVAL'); END;
CREATE TRIGGER facility_backdated_start_update BEFORE UPDATE OF startsOn ON facilities
WHEN NEW.status='active' AND NEW.startsOn IS NOT OLD.startsOn AND NEW.startsOn < date('now') AND NOT EXISTS(
 SELECT 1 FROM users WHERE id=NEW.startApprovedBy AND active=1 AND role IN ('manager','admin')
) BEGIN SELECT RAISE(ABORT,'FACILITY_START_REQUIRES_APPROVAL'); END;
CREATE TRIGGER standalone_one_request BEFORE INSERT ON requests
WHEN (SELECT kind FROM facilities WHERE id=NEW.facilityId)='standalone' AND EXISTS(SELECT 1 FROM requests WHERE facilityId=NEW.facilityId)
BEGIN SELECT RAISE(ABORT,'STANDALONE_TRANSACTION_ALREADY_USED'); END;

ALTER TABLE facilities ADD COLUMN creditClass TEXT NOT NULL DEFAULT '';
ALTER TABLE requests ADD COLUMN ccfInsuredMinor INTEGER NOT NULL DEFAULT 0 CHECK(ccfInsuredMinor>=0);
CREATE INDEX requests_fronter_issued ON requests(fronterId,status);
INSERT INTO fronters(id,name,active) SELECT 'bank-leumi','בנק לאומי',1 WHERE NOT EXISTS(SELECT 1 FROM fronters WHERE name LIKE '%לאומי%');
INSERT INTO fronters(id,name,active) SELECT 'bank-discount','בנק דיסקונט',1 WHERE NOT EXISTS(SELECT 1 FROM fronters WHERE name LIKE '%דיסקונט%');
