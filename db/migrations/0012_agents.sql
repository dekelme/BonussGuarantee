CREATE TABLE agents (
 id TEXT PRIMARY KEY,name TEXT NOT NULL,registration TEXT NOT NULL UNIQUE,email TEXT NOT NULL,phone TEXT NOT NULL,
 agreementUrl TEXT NOT NULL,startsOn TEXT NOT NULL,endsOn TEXT NOT NULL DEFAULT '',initialRateBps INTEGER NOT NULL CHECK(initialRateBps BETWEEN 0 AND 10000),
 renewalRateBps INTEGER NOT NULL CHECK(renewalRateBps BETWEEN 0 AND 10000),renewalMonths INTEGER NOT NULL CHECK(renewalMonths BETWEEN 0 AND 120),
 notes TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),version INTEGER NOT NULL DEFAULT 1,
 createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE agent_referrals (
 id TEXT PRIMARY KEY,requestId TEXT NOT NULL REFERENCES requests(id),agentId TEXT NOT NULL REFERENCES agents(id),
 kind TEXT NOT NULL CHECK(kind IN ('initial','renewal')),originalReferralId TEXT REFERENCES agent_referrals(id),
 referredOn TEXT NOT NULL,termsJson TEXT NOT NULL CHECK(json_valid(termsJson)),rateBps INTEGER NOT NULL CHECK(rateBps BETWEEN 0 AND 10000),renewalUntil TEXT,
 consentReference TEXT NOT NULL,recognitionReference TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 createdBy TEXT NOT NULL REFERENCES users(id),approvedBy TEXT REFERENCES users(id),version INTEGER NOT NULL DEFAULT 1,
 createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 CHECK((kind='initial' AND originalReferralId IS NULL) OR (kind='renewal' AND originalReferralId IS NOT NULL AND renewalUntil IS NOT NULL)),
 CHECK(status!='approved' OR (approvedBy IS NOT NULL AND approvedBy!=createdBy))
);
CREATE UNIQUE INDEX one_agent_per_deal ON agent_referrals(requestId) WHERE status!='rejected';
CREATE TABLE agent_commissions (
 id TEXT PRIMARY KEY,referralId TEXT NOT NULL REFERENCES agent_referrals(id),collectedOn TEXT NOT NULL,reference TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('collection','refund')),originalEntryId TEXT REFERENCES agent_commissions(id),
 baseMinor INTEGER NOT NULL,rateBps INTEGER NOT NULL CHECK(rateBps BETWEEN 0 AND 10000),commissionMinor INTEGER NOT NULL,
 vatBps INTEGER NOT NULL CHECK(vatBps BETWEEN 0 AND 10000),vatMinor INTEGER NOT NULL,totalMinor INTEGER NOT NULL,dueOn TEXT NOT NULL,
 reason TEXT NOT NULL,createdBy TEXT NOT NULL REFERENCES users(id),createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 UNIQUE(referralId,reference), CHECK((kind='collection' AND baseMinor>0 AND originalEntryId IS NULL) OR (kind='refund' AND baseMinor<0 AND originalEntryId IS NOT NULL)),
 CHECK(totalMinor=commissionMinor+vatMinor)
);
CREATE TABLE agent_payments (
 id TEXT PRIMARY KEY,entryId TEXT NOT NULL UNIQUE REFERENCES agent_commissions(id),paidOn TEXT NOT NULL,paymentReference TEXT NOT NULL,
 invoiceUrl TEXT NOT NULL,taxCertificateUrl TEXT NOT NULL,reason TEXT NOT NULL,actor TEXT NOT NULL REFERENCES users(id),
 createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX agent_referrals_agent ON agent_referrals(agentId,createdAt);
CREATE INDEX agent_commissions_referral ON agent_commissions(referralId,collectedOn);
CREATE INDEX agent_commissions_due ON agent_commissions(dueOn);
CREATE TRIGGER no_delete_agents BEFORE DELETE ON agents BEGIN SELECT RAISE(ABORT,'BUSINESS_RECORD_RETENTION'); END;
CREATE TRIGGER no_delete_referrals BEFORE DELETE ON agent_referrals BEGIN SELECT RAISE(ABORT,'BUSINESS_RECORD_RETENTION'); END;
CREATE TRIGGER referral_terms_immutable BEFORE UPDATE ON agent_referrals WHEN OLD.status!='pending' OR NEW.requestId!=OLD.requestId OR NEW.agentId!=OLD.agentId OR NEW.termsJson!=OLD.termsJson OR NEW.rateBps!=OLD.rateBps OR NEW.kind!=OLD.kind OR NEW.referredOn!=OLD.referredOn OR NEW.createdBy!=OLD.createdBy OR NEW.originalReferralId IS NOT OLD.originalReferralId OR NEW.renewalUntil IS NOT OLD.renewalUntil OR NEW.consentReference!=OLD.consentReference OR NEW.recognitionReference!=OLD.recognitionReference BEGIN SELECT RAISE(ABORT,'IMMUTABLE_REFERRAL'); END;
CREATE TRIGGER commissions_no_update BEFORE UPDATE ON agent_commissions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_COMMISSION'); END;
CREATE TRIGGER commissions_no_delete BEFORE DELETE ON agent_commissions BEGIN SELECT RAISE(ABORT,'BUSINESS_RECORD_RETENTION'); END;
CREATE TRIGGER payments_no_update BEFORE UPDATE ON agent_payments BEGIN SELECT RAISE(ABORT,'IMMUTABLE_PAYMENT'); END;
CREATE TRIGGER payments_no_delete BEFORE DELETE ON agent_payments BEGIN SELECT RAISE(ABORT,'BUSINESS_RECORD_RETENTION'); END;
CREATE TRIGGER commission_refund_limit BEFORE INSERT ON agent_commissions WHEN NEW.kind='refund' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM agent_commissions o WHERE o.id=NEW.originalEntryId AND o.referralId=NEW.referralId AND o.kind='collection' AND o.baseMinor+COALESCE((SELECT SUM(r.baseMinor) FROM agent_commissions r WHERE r.originalEntryId=o.id),0)+NEW.baseMinor>=0) THEN RAISE(ABORT,'REFUND_EXCEEDED') END;
END;
CREATE TRIGGER payment_separation BEFORE INSERT ON agent_payments BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM agent_commissions WHERE id=NEW.entryId AND createdBy=NEW.actor) THEN RAISE(ABORT,'PAYMENT_SEPARATION') END;
END;
