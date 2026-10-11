-- Activating a backdated draft requires the same approval as creating one.
DROP TRIGGER facility_backdated_start_update;
CREATE TRIGGER facility_backdated_start_update BEFORE UPDATE OF startsOn,status,startApprovedBy ON facilities
WHEN NEW.status='active' AND NEW.startsOn IS NOT NULL AND NEW.startsOn < date('now') AND NOT EXISTS(
 SELECT 1 FROM users WHERE id=NEW.startApprovedBy AND active=1 AND role IN ('manager','admin')
) BEGIN SELECT RAISE(ABORT,'FACILITY_START_REQUIRES_APPROVAL'); END;
-- Preserve explicit leap-year terms from before the 360-day default was introduced.
UPDATE facilities SET dayBasis=366 WHERE pricingBasis=366 AND dayBasis=360;
