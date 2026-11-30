ALTER TABLE requests ADD COLUMN capacityException TEXT NOT NULL DEFAULT 'none' CHECK(capacityException IN ('none','requested','approved'));
DROP VIEW facility_balances;
CREATE VIEW facility_balances AS SELECT f.*,
 COALESCE((SELECT SUM(r.principalMinor) FROM requests r WHERE r.facilityId=f.id AND r.status IN ('active','expired','claimed') AND r.releasedAt IS NULL),0) activeMinor,
 COALESCE((SELECT SUM(r.principalMinor) FROM requests r WHERE r.facilityId=f.id AND r.status IN ('approval','payment','ready') AND r.capacityException!='requested'),0)+COALESCE((SELECT SUM(a.reservedMinor) FROM amendment_reservations a WHERE a.facilityId=f.id),0) reservedMinor,
 COALESCE((SELECT SUM(r.indexedMinor) FROM requests r WHERE r.facilityId=f.id AND r.status IN ('active','expired','claimed') AND r.releasedAt IS NULL),0) exposureMinor FROM facilities f;
DROP TRIGGER capacity_update;
CREATE TRIGGER capacity_update BEFORE UPDATE ON requests WHEN NEW.status IN ('approval','payment','ready','active','expired','claimed') AND NEW.releasedAt IS NULL
 AND NOT (NEW.status='approval' AND NEW.capacityException='requested')
 AND NOT (NEW.capacityException='approved' AND NEW.principalMinor=OLD.principalMinor
  AND NEW.facilityId=OLD.facilityId)
 AND (NEW.principalMinor>OLD.principalMinor OR NEW.facilityId!=OLD.facilityId
  OR OLD.status NOT IN ('approval','payment','ready','active','expired','claimed'))
 AND NEW.principalMinor>(SELECT f.limitMinor-COALESCE((SELECT SUM(r.principalMinor) FROM requests r WHERE r.facilityId=NEW.facilityId AND r.id<>NEW.id AND r.capacityException!='requested' AND r.releasedAt IS NULL AND r.status IN ('approval','payment','ready','active','expired','claimed')),0)-COALESCE((SELECT SUM(a.reservedMinor) FROM amendment_reservations a WHERE a.facilityId=NEW.facilityId),0) FROM facilities f WHERE f.id=NEW.facilityId)
 BEGIN SELECT RAISE(ABORT,'CAPACITY_EXCEEDED'); END;
DROP TRIGGER capacity_insert;
CREATE TRIGGER capacity_insert BEFORE INSERT ON requests WHEN NEW.status IN ('approval','payment','ready','active','expired','claimed') AND NEW.releasedAt IS NULL
 AND NOT (NEW.status='approval' AND NEW.capacityException='requested') BEGIN
 SELECT CASE WHEN NEW.principalMinor>(SELECT limitMinor-activeMinor-reservedMinor FROM facility_balances WHERE id=NEW.facilityId) THEN RAISE(ABORT,'CAPACITY_EXCEEDED') END;
END;
