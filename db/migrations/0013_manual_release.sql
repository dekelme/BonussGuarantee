-- A release is a business decision, separate from expiry and from a claim notification.
-- businessDate is supplied by the server in Asia/Jerusalem, never by the client.
CREATE TABLE release_authorizations (
  id TEXT PRIMARY KEY,
  requestId TEXT NOT NULL UNIQUE REFERENCES requests(id),
  requestVersion INTEGER NOT NULL,
  actor TEXT NOT NULL REFERENCES users(id),
  businessDate TEXT NOT NULL,
  releasedAt TEXT NOT NULL,
  reference TEXT NOT NULL CHECK(length(trim(reference)) > 0),
  reason TEXT NOT NULL CHECK(length(trim(reason)) >= 3),
  action TEXT NOT NULL CHECK(action IN ('return','settleClaim'))
);
CREATE TRIGGER release_authorization_validate BEFORE INSERT ON release_authorizations
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM requests r JOIN users u ON u.id=NEW.actor
    WHERE r.id=NEW.requestId AND r.version=NEW.requestVersion AND r.releasedAt IS NULL
      AND u.role='manager' AND u.active=1
      AND ((NEW.action='return' AND r.status IN ('active','expired')) OR (NEW.action='settleClaim' AND r.status='claimed'))
      AND NEW.businessDate >= MAX(r.releaseOn, date(r.endsOn, '+' || (r.claimDays+1) || ' days'))
  ) THEN RAISE(ABORT,'RELEASE_POLICY_NOT_MET') END;
END;
CREATE TRIGGER request_release_authorization BEFORE UPDATE OF releasedAt,status ON requests
WHEN OLD.status IN ('active','expired','claimed') AND OLD.releasedAt IS NULL
  AND (NEW.releasedAt IS NOT NULL OR NEW.status NOT IN ('active','expired','claimed'))
BEGIN
  SELECT CASE WHEN NEW.status!='returned' OR NEW.releasedAt IS NULL OR NOT EXISTS (
    SELECT 1 FROM release_authorizations a WHERE a.requestId=OLD.id
      AND a.requestVersion=OLD.version AND a.releasedAt=NEW.releasedAt
  ) THEN RAISE(ABORT,'RELEASE_AUTHORIZATION_REQUIRED') END;
END;
CREATE TRIGGER release_no_reopen BEFORE UPDATE ON requests
WHEN OLD.releasedAt IS NOT NULL AND (NEW.releasedAt IS NOT OLD.releasedAt OR NEW.status IS NOT OLD.status)
BEGIN SELECT RAISE(ABORT,'RELEASE_IS_FINAL'); END;
CREATE TRIGGER release_authorization_no_update BEFORE UPDATE ON release_authorizations
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER release_authorization_no_delete BEFORE DELETE ON release_authorizations
BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
