CREATE TABLE vat_rates (
  effectiveOn TEXT PRIMARY KEY,
  rateBps INTEGER NOT NULL CHECK(rateBps>0 AND rateBps<=10000),
  recordedAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT INTO vat_rates(effectiveOn,rateBps) VALUES('2015-10-01',1700),('2025-01-01',1800);
CREATE TABLE vat_sync_status (
  id INTEGER PRIMARY KEY CHECK(id=1),
  checkedAt TEXT NOT NULL,
  succeeded INTEGER NOT NULL CHECK(succeeded IN (0,1))
);
