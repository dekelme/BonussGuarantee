-- User-authorized administrator permission expansion. Business evidence and audit guards remain in force.
DROP TRIGGER release_authorization_validate;
CREATE TRIGGER release_authorization_validate BEFORE INSERT ON release_authorizations
WHEN NOT EXISTS (
    SELECT 1 FROM requests r JOIN users u ON u.id=NEW.actor
    WHERE r.id=NEW.requestId AND r.version=NEW.requestVersion AND r.releasedAt IS NULL
      AND u.role IN ('manager','admin') AND u.active=1
      AND ((NEW.action='return' AND r.status IN ('active','expired')) OR (NEW.action='settleClaim' AND r.status='claimed'))
      AND NEW.businessDate >= MAX(r.releaseOn, date(r.endsOn, '+' || (r.claimDays+1) || ' days'))
  )
BEGIN SELECT RAISE(ABORT,'RELEASE_POLICY_NOT_MET'); END;
DROP TRIGGER wording_review_validate;
CREATE TRIGGER wording_review_validate BEFORE INSERT ON wording_reviews
WHEN NOT EXISTS(
  SELECT 1 FROM requests r JOIN users u ON u.id=NEW.actor JOIN documents d ON d.id=NEW.documentId
  JOIN guarantee_contract_terms t ON t.requestId=r.id JOIN issuance_readiness i ON i.requestId=r.id
  WHERE r.id=NEW.requestId AND r.status IN ('draft','approval','payment','ready')
  AND u.active=1 AND u.role IN ('approver','manager','admin') AND (u.role='admin' OR (u.id!=r.createdBy AND u.id!=d.actor))
  AND i.draftId=d.id AND d.entityId=r.id AND d.entityType='guarantee' AND NEW.termsJson=t.termsJson
 )
BEGIN SELECT RAISE(ABORT,'WORDING_REVIEW_INVALID'); END;
DROP TRIGGER payment_separation;
CREATE TRIGGER payment_separation BEFORE INSERT ON agent_payments
WHEN EXISTS(SELECT 1 FROM agent_commissions WHERE id=NEW.entryId AND createdBy=NEW.actor AND NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.actor AND role='admin' AND active=1))
BEGIN SELECT RAISE(ABORT,'PAYMENT_SEPARATION'); END;

-- Replace the original self-approval CHECK with a role-aware guard while retaining all rows and foreign-key identities.
PRAGMA defer_foreign_keys=ON;
CREATE TABLE agent_referrals_updated (
 id TEXT PRIMARY KEY,requestId TEXT NOT NULL REFERENCES requests(id),agentId TEXT NOT NULL REFERENCES agents(id),
 kind TEXT NOT NULL CHECK(kind IN ('initial','renewal')),originalReferralId TEXT REFERENCES agent_referrals(id),
 referredOn TEXT NOT NULL,termsJson TEXT NOT NULL CHECK(json_valid(termsJson)),rateBps INTEGER NOT NULL CHECK(rateBps BETWEEN 0 AND 10000),renewalUntil TEXT,
 consentReference TEXT NOT NULL,recognitionReference TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 createdBy TEXT NOT NULL REFERENCES users(id),approvedBy TEXT REFERENCES users(id),version INTEGER NOT NULL DEFAULT 1,
 createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 CHECK((kind='initial' AND originalReferralId IS NULL) OR (kind='renewal' AND originalReferralId IS NOT NULL AND renewalUntil IS NOT NULL)),
 CHECK(status!='approved' OR (approvedBy IS NOT NULL))
);
INSERT INTO agent_referrals_updated SELECT * FROM agent_referrals;
DROP TABLE agent_referrals;
ALTER TABLE agent_referrals_updated RENAME TO agent_referrals;
CREATE UNIQUE INDEX one_agent_per_deal ON agent_referrals(requestId) WHERE status!='rejected';
CREATE TRIGGER no_delete_referrals BEFORE DELETE ON agent_referrals BEGIN SELECT RAISE(ABORT,'BUSINESS_RECORD_RETENTION'); END;
CREATE TRIGGER referral_terms_immutable BEFORE UPDATE ON agent_referrals WHEN OLD.status!='pending' OR NEW.requestId!=OLD.requestId OR NEW.agentId!=OLD.agentId OR NEW.termsJson!=OLD.termsJson OR NEW.rateBps!=OLD.rateBps OR NEW.kind!=OLD.kind OR NEW.referredOn!=OLD.referredOn OR NEW.createdBy!=OLD.createdBy OR NEW.originalReferralId IS NOT OLD.originalReferralId OR NEW.renewalUntil IS NOT OLD.renewalUntil OR NEW.consentReference!=OLD.consentReference OR NEW.recognitionReference!=OLD.recognitionReference BEGIN SELECT RAISE(ABORT,'IMMUTABLE_REFERRAL'); END;
CREATE TRIGGER referral_approval_separation BEFORE UPDATE ON agent_referrals
WHEN NEW.status='approved' AND NEW.approvedBy=NEW.createdBy
 AND NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.approvedBy AND role='admin' AND active=1)
BEGIN SELECT RAISE(ABORT,'REFERRAL_APPROVAL_SEPARATION'); END;
CREATE TRIGGER referral_approval_separation_insert BEFORE INSERT ON agent_referrals
WHEN NEW.status='approved' AND NEW.approvedBy=NEW.createdBy
 AND NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.approvedBy AND role='admin' AND active=1)
BEGIN SELECT RAISE(ABORT,'REFERRAL_APPROVAL_SEPARATION'); END;

-- Validate rebuilt relationships before clearing deferred DROP TABLE bookkeeping.
INSERT INTO transaction_guards(id,valid)
SELECT 'migration-0018-foreign-keys',NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check);
DELETE FROM transaction_guards WHERE id='migration-0018-foreign-keys';
PRAGMA defer_foreign_keys=OFF;
