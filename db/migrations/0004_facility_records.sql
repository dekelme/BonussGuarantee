ALTER TABLE facilities ADD COLUMN insuredMinor INTEGER NOT NULL DEFAULT 0 CHECK(insuredMinor>=0);
ALTER TABLE facilities ADD COLUMN underwritingNotes TEXT NOT NULL DEFAULT '';
CREATE TABLE facility_collateral (
 id TEXT PRIMARY KEY, facilityId TEXT NOT NULL REFERENCES facilities(id), kind TEXT NOT NULL,
 description TEXT NOT NULL, amountMinor INTEGER NOT NULL CHECK(amountMinor>=0), percentageBps INTEGER NOT NULL CHECK(percentageBps BETWEEN 0 AND 10000),
 expiresOn TEXT NOT NULL, url TEXT NOT NULL, notes TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
 actor TEXT NOT NULL REFERENCES users(id), createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE facility_approvals (
 id TEXT PRIMARY KEY, facilityId TEXT NOT NULL REFERENCES facilities(id), approver TEXT NOT NULL,
 approvedOn TEXT NOT NULL, limitMinor INTEGER NOT NULL CHECK(limitMinor>0), expiresOn TEXT NOT NULL,
 restrictions TEXT NOT NULL, url TEXT NOT NULL, actor TEXT NOT NULL REFERENCES users(id),
 createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TRIGGER approval_no_update BEFORE UPDATE ON facility_approvals BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER approval_no_delete BEFORE DELETE ON facility_approvals BEGIN SELECT RAISE(ABORT,'BUSINESS_RECORD_RETENTION'); END;
CREATE TRIGGER collateral_no_delete BEFORE DELETE ON facility_collateral BEGIN SELECT RAISE(ABORT,'BUSINESS_RECORD_RETENTION'); END;
CREATE TABLE transaction_guards(id TEXT PRIMARY KEY,valid INTEGER NOT NULL CONSTRAINT STALE_VERSION CHECK(valid=1));
