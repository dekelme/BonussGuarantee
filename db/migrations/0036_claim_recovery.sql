CREATE TABLE claim_recovery (
 id TEXT PRIMARY KEY,
 requestId TEXT NOT NULL REFERENCES requests(id),
 outcome TEXT NOT NULL CHECK(outcome IN ('received','unpaid')),
 amountMinor INTEGER CHECK(amountMinor>=0),
 recordedOn TEXT NOT NULL,
 reference TEXT NOT NULL,
 actor TEXT NOT NULL REFERENCES users(id)
);
CREATE INDEX claim_recovery_request ON claim_recovery(requestId);
CREATE TRIGGER facility_claim_hold_insert BEFORE INSERT ON requests
WHEN NEW.status IN ('approval','payment','ready','active') AND EXISTS(
 SELECT 1 FROM requests r WHERE r.facilityId=NEW.facilityId AND r.status='claimed' AND r.releasedAt IS NULL
) BEGIN SELECT RAISE(ABORT,'FACILITY_CLAIM_HOLD'); END;
CREATE TRIGGER facility_claim_hold_update BEFORE UPDATE ON requests
WHEN NEW.status IN ('approval','payment','ready','active')
 AND (NEW.status!=OLD.status OR NEW.principalMinor>OLD.principalMinor OR NEW.facilityId!=OLD.facilityId)
 AND EXISTS(SELECT 1 FROM requests r WHERE r.facilityId=NEW.facilityId AND r.id!=NEW.id AND r.status='claimed' AND r.releasedAt IS NULL)
BEGIN SELECT RAISE(ABORT,'FACILITY_CLAIM_HOLD'); END;
