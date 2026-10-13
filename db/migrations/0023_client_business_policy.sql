ALTER TABLE facilities ADD COLUMN minDocumentFeeMinor INTEGER NOT NULL DEFAULT 0 CHECK(minDocumentFeeMinor>=0);
ALTER TABLE guarantee_amendments ADD COLUMN physicalReturnedOn TEXT;
ALTER TABLE guarantee_amendments ADD COLUMN physicalReturnReference TEXT;
ALTER TABLE guarantee_amendments ADD COLUMN beneficiaryCancellationDocumentId TEXT REFERENCES documents(id);
ALTER TABLE guarantee_amendments ADD COLUMN refundVerifiedBy TEXT REFERENCES users(id);
INSERT INTO users(id,email,name,role,active) VALUES('system-expiry','system-expiry@internal.invalid','שחרור אוטומטי בתום התוקף','manager',0);
CREATE TRIGGER expiry_actor_no_login BEFORE UPDATE ON users WHEN OLD.id='system-expiry' AND (NEW.active!=0 OR NEW.passwordHash IS NOT NULL OR NEW.role!='manager' OR NEW.id IS NOT OLD.id) BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
DROP TRIGGER release_authorization_validate;
CREATE TRIGGER release_authorization_validate BEFORE INSERT ON release_authorizations WHEN NOT EXISTS(
 SELECT 1 FROM requests r JOIN users u ON u.id=NEW.actor
 WHERE r.id=NEW.requestId AND r.version=NEW.requestVersion AND r.releasedAt IS NULL
 AND ((NEW.action='return' AND r.status IN ('active','expired') AND NEW.businessDate>r.endsOn AND ((u.active=1 AND u.role IN ('manager','admin')) OR u.id='system-expiry'))
 OR (NEW.action='settleClaim' AND r.status='claimed' AND u.active=1 AND u.role IN ('manager','admin') AND NEW.businessDate>=MAX(r.releaseOn,date(r.endsOn,'+'||(r.claimDays+1)||' days'))))
) BEGIN SELECT RAISE(ABORT,'RELEASE_POLICY_NOT_MET'); END;
CREATE TRIGGER amendment_refund_gate BEFORE UPDATE ON guarantee_amendments
WHEN NEW.deltaMinor<0 AND (NEW.status='applied' OR NEW.status='ready' OR (OLD.status='approval' AND NEW.status='payment')) AND NOT EXISTS(
 SELECT 1 FROM documents d JOIN users u ON u.id=NEW.refundVerifiedBy
 WHERE d.id=NEW.beneficiaryCancellationDocumentId AND d.entityType='amendment' AND d.entityId=NEW.id AND d.kind='מכתב ביטול מהמוטב'
 AND u.active=1 AND u.role IN ('manager','admin') AND (u.role='admin' OR u.id!=NEW.createdBy)
 AND length(trim(NEW.physicalReturnReference))>0 AND NEW.physicalReturnedOn IS NOT NULL
 AND date(NEW.physicalReturnedOn)=NEW.physicalReturnedOn AND NEW.physicalReturnedOn<=date('now','+3 hours')
 AND (NEW.status!='applied' OR d.rowid=(SELECT MAX(rowid) FROM documents WHERE entityType='amendment' AND entityId=NEW.id AND kind='מכתב ביטול מהמוטב'))
) BEGIN SELECT RAISE(ABORT,'REFUND_EVIDENCE_REQUIRED'); END;
