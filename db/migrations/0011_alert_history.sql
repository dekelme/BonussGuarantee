ALTER TABLE alert_resolutions ADD COLUMN snapshotJson TEXT CHECK(snapshotJson IS NULL OR json_valid(snapshotJson));
CREATE TRIGGER immutable_alert_resolution_update BEFORE UPDATE ON alert_resolutions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER immutable_alert_resolution_delete BEFORE DELETE ON alert_resolutions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
