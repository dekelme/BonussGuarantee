PRAGMA foreign_keys=ON;
CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('viewer','operator','approver','manager','admin')), active INTEGER NOT NULL DEFAULT 1, lastSeenAt TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TABLE companies (id TEXT PRIMARY KEY, name TEXT NOT NULL, registration TEXT NOT NULL UNIQUE, groupName TEXT NOT NULL, parentId TEXT REFERENCES companies(id), industry TEXT NOT NULL);
CREATE TABLE beneficiaries (id TEXT PRIMARY KEY,name TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('private','government','other')),registration TEXT NOT NULL DEFAULT '',address TEXT NOT NULL DEFAULT '');
CREATE TABLE fronters (id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE);
CREATE TABLE facilities (
 id TEXT PRIMARY KEY,name TEXT NOT NULL,companyId TEXT NOT NULL REFERENCES companies(id),limitMinor INTEGER NOT NULL CHECK(limitMinor>0),currency TEXT NOT NULL DEFAULT 'ILS' CHECK(currency='ILS'),expiresOn TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'active',
 minMinor INTEGER NOT NULL CHECK(minMinor>0),maxMinor INTEGER NOT NULL,maxDays INTEGER NOT NULL,allowedTypes TEXT NOT NULL CHECK(json_valid(allowedTypes)),annualRateBps INTEGER NOT NULL,minFeeMinor INTEGER NOT NULL,documentFeeMinor INTEGER NOT NULL,vatBps INTEGER NOT NULL,version INTEGER NOT NULL DEFAULT 1,
 CHECK(maxMinor>=minMinor AND maxMinor<=limitMinor)
);
CREATE TABLE facility_companies (facilityId TEXT NOT NULL REFERENCES facilities(id),companyId TEXT NOT NULL REFERENCES companies(id),PRIMARY KEY(facilityId,companyId));
CREATE TABLE requests (
 id TEXT PRIMARY KEY,facilityId TEXT NOT NULL REFERENCES facilities(id),companyId TEXT NOT NULL REFERENCES companies(id),beneficiaryId TEXT NOT NULL REFERENCES beneficiaries(id),fronterId TEXT REFERENCES fronters(id),type TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approval','payment','ready','active','expired','returned','claimed','cancelled')),
 principalMinor INTEGER NOT NULL CHECK(principalMinor>0),indexedMinor INTEGER NOT NULL CHECK(indexedMinor>=principalMinor),currency TEXT NOT NULL DEFAULT 'ILS' CHECK(currency='ILS'),startsOn TEXT NOT NULL,endsOn TEXT NOT NULL,releaseOn TEXT NOT NULL,claimDays INTEGER NOT NULL DEFAULT 0,
 contractNumber TEXT NOT NULL DEFAULT '',folderUrl TEXT NOT NULL DEFAULT '',crmReference TEXT NOT NULL DEFAULT '',notes TEXT NOT NULL DEFAULT '',pricing TEXT NOT NULL CHECK(json_valid(pricing)),externalNumber TEXT NOT NULL DEFAULT '',
 createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),createdBy TEXT NOT NULL REFERENCES users(id),approvedBy TEXT REFERENCES users(id),paymentReference TEXT NOT NULL DEFAULT '',releasedAt TEXT,version INTEGER NOT NULL DEFAULT 1,
 CHECK(endsOn>=startsOn),CHECK(releaseOn>=endsOn)
);
-- Issued guarantees have their own durable, never-recycled sequence.
CREATE TABLE guarantees (sequence INTEGER PRIMARY KEY AUTOINCREMENT,requestId TEXT NOT NULL UNIQUE REFERENCES requests(id),number TEXT UNIQUE,issuedAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TRIGGER guarantee_number AFTER INSERT ON guarantees BEGIN UPDATE guarantees SET number='BG-' || printf('%06d',NEW.sequence) WHERE sequence=NEW.sequence; END;
CREATE TABLE events (id TEXT PRIMARY KEY,entityType TEXT NOT NULL,entityId TEXT NOT NULL,actor TEXT NOT NULL REFERENCES users(id),action TEXT NOT NULL,beforeJson TEXT,afterJson TEXT,reason TEXT NOT NULL,createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TABLE access_logs (id TEXT PRIMARY KEY,actor TEXT NOT NULL,method TEXT NOT NULL,path TEXT NOT NULL,status INTEGER NOT NULL,createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TABLE documents (id TEXT PRIMARY KEY,entityType TEXT NOT NULL,entityId TEXT NOT NULL,name TEXT NOT NULL,kind TEXT NOT NULL,url TEXT NOT NULL,version INTEGER NOT NULL,actor TEXT NOT NULL REFERENCES users(id),createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),UNIQUE(entityType,entityId,name,version));
CREATE TABLE alert_resolutions (id TEXT PRIMARY KEY,actor TEXT NOT NULL REFERENCES users(id),reason TEXT NOT NULL,createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE INDEX requests_facility ON requests(facilityId,status,releasedAt);
CREATE INDEX requests_dates ON requests(endsOn,releaseOn);
CREATE INDEX requests_company ON requests(companyId);
CREATE INDEX events_entity ON events(entityId,createdAt);
CREATE INDEX documents_entity ON documents(entityType,entityId);
CREATE VIEW facility_balances AS SELECT f.*,
 COALESCE(SUM(CASE WHEN r.status IN ('active','expired','claimed') AND r.releasedAt IS NULL THEN r.principalMinor ELSE 0 END),0) activeMinor,
 COALESCE(SUM(CASE WHEN r.status IN ('approval','payment','ready') THEN r.principalMinor ELSE 0 END),0) reservedMinor,
 COALESCE(SUM(CASE WHEN r.status IN ('active','expired','claimed') AND r.releasedAt IS NULL THEN r.indexedMinor ELSE 0 END),0) exposureMinor
 FROM facilities f LEFT JOIN requests r ON r.facilityId=f.id GROUP BY f.id;
-- These run inside the same SQLite write transaction as the request mutation.
CREATE TRIGGER capacity_insert BEFORE INSERT ON requests WHEN NEW.status IN ('approval','payment','ready','active','expired','claimed') AND NEW.releasedAt IS NULL BEGIN
 SELECT CASE WHEN NEW.principalMinor>(SELECT limitMinor-activeMinor-reservedMinor FROM facility_balances WHERE id=NEW.facilityId) THEN RAISE(ABORT,'CAPACITY_EXCEEDED') END;
END;
CREATE TRIGGER capacity_update BEFORE UPDATE ON requests WHEN NEW.status IN ('approval','payment','ready','active','expired','claimed') AND NEW.releasedAt IS NULL BEGIN
 SELECT CASE WHEN NEW.principalMinor>(SELECT f.limitMinor-COALESCE((SELECT SUM(r.principalMinor) FROM requests r WHERE r.facilityId=NEW.facilityId AND r.id<>NEW.id AND r.releasedAt IS NULL AND r.status IN ('approval','payment','ready','active','expired','claimed')),0) FROM facilities f WHERE f.id=NEW.facilityId) THEN RAISE(ABORT,'CAPACITY_EXCEEDED') END;
END;
CREATE TRIGGER facility_limit_update BEFORE UPDATE OF limitMinor ON facilities BEGIN SELECT CASE WHEN NEW.limitMinor<(SELECT activeMinor+reservedMinor FROM facility_balances WHERE id=NEW.id) THEN RAISE(ABORT,'CAPACITY_EXCEEDED') END; END;
CREATE TRIGGER issue_request AFTER UPDATE OF status ON requests WHEN NEW.status='active' AND OLD.status='ready' BEGIN INSERT INTO guarantees(requestId) VALUES(NEW.id); END;
CREATE TRIGGER immutable_events_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER immutable_events_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER immutable_access_update BEFORE UPDATE ON access_logs BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER immutable_access_delete BEFORE DELETE ON access_logs BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER no_delete_requests BEFORE DELETE ON requests BEGIN SELECT RAISE(ABORT,'BUSINESS_RECORD_RETENTION'); END;
CREATE TRIGGER no_delete_guarantees BEFORE DELETE ON guarantees BEGIN SELECT RAISE(ABORT,'BUSINESS_RECORD_RETENTION'); END;
CREATE TRIGGER no_delete_documents BEFORE DELETE ON documents BEGIN SELECT RAISE(ABORT,'BUSINESS_RECORD_RETENTION'); END;
