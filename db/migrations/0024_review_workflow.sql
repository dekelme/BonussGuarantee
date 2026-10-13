-- Optional reviews leave all existing requests on their existing approval path.
ALTER TABLE users ADD COLUMN canUnderwrite INTEGER NOT NULL DEFAULT 0 CHECK(canUnderwrite IN (0,1));
ALTER TABLE users ADD COLUMN canReviewLegal INTEGER NOT NULL DEFAULT 0 CHECK(canReviewLegal IN (0,1));

CREATE TRIGGER facility_cancel_gate BEFORE UPDATE OF status ON facilities
WHEN NEW.status='cancelled' AND EXISTS(SELECT 1 FROM facility_balances WHERE id=OLD.id AND activeMinor+reservedMinor>0)
BEGIN SELECT RAISE(ABORT,'FACILITY_HAS_GUARANTEES'); END;
CREATE TRIGGER facility_new_issuance_gate BEFORE UPDATE OF status ON requests
WHEN NEW.status IN ('approval','payment','ready','active') AND OLD.status IN ('draft','approval','payment','ready')
AND NOT EXISTS(SELECT 1 FROM facilities WHERE id=NEW.facilityId AND status='active')
BEGIN SELECT RAISE(ABORT,'FACILITY_CLOSED_TO_ISSUANCE'); END;

CREATE TABLE review_rounds (
 id TEXT PRIMARY KEY, requestId TEXT NOT NULL REFERENCES requests(id),
 termsJson TEXT NOT NULL CHECK(json_valid(termsJson)), actor TEXT NOT NULL REFERENCES users(id), reason TEXT NOT NULL,
 createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE review_tasks (
 id TEXT PRIMARY KEY, roundId TEXT NOT NULL REFERENCES review_rounds(id),
 scope TEXT NOT NULL CHECK(scope IN ('underwriting','legal')), assigneeId TEXT NOT NULL REFERENCES users(id),
 UNIQUE(roundId,scope)
);
CREATE TABLE review_decisions (
 taskId TEXT PRIMARY KEY REFERENCES review_tasks(id), decision TEXT NOT NULL CHECK(decision IN ('approved','returned')),
 actor TEXT NOT NULL REFERENCES users(id), reason TEXT NOT NULL,
 draftDocumentId TEXT REFERENCES documents(id),
 createdAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX review_round_request ON review_rounds(requestId);
CREATE INDEX review_assignee ON review_tasks(assigneeId,roundId);
CREATE VIEW workflow_review_terms AS SELECT t.requestId, json_object(
 'contract',json(t.termsJson),'notes',r.notes,'industrySector',r.industrySector,
 'industryOther',r.industryOther,'creditClass',r.creditClass) termsJson
 FROM customer_document_terms t JOIN requests r ON r.id=t.requestId;
CREATE VIEW current_review_tasks AS SELECT t.*,r.requestId,r.createdAt,
 d.decision,d.actor,d.reason,d.draftDocumentId,d.createdAt decidedAt
 FROM review_tasks t JOIN review_rounds r ON r.id=t.roundId LEFT JOIN review_decisions d ON d.taskId=t.id
 WHERE r.rowid=(SELECT MAX(rowid) FROM review_rounds WHERE requestId=r.requestId);
CREATE VIEW workflow_review_readiness AS SELECT r.id requestId, rr.id roundId,
 CASE WHEN rr.termsJson=w.termsJson THEN 1 ELSE 0 END current,
 EXISTS(SELECT 1 FROM current_review_tasks WHERE requestId=r.id AND decision='returned') returned,
 CASE WHEN rr.id IS NULL THEN 1 WHEN rr.termsJson=w.termsJson
 AND EXISTS(SELECT 1 FROM current_review_tasks WHERE requestId=r.id)
 AND NOT EXISTS(SELECT 1 FROM current_review_tasks t WHERE t.requestId=r.id AND
 (t.decision IS NULL OR t.decision!='approved' OR (t.scope='legal' AND t.draftDocumentId IS NOT
 (SELECT id FROM documents WHERE entityType='guarantee' AND entityId=r.id AND kind IN ('טיוטת ערבות','נוסח ערבות') ORDER BY rowid DESC LIMIT 1)) OR
 (t.scope='legal' AND NOT EXISTS(SELECT 1 FROM issuance_readiness i WHERE i.requestId=r.id AND i.wordingApproved=1))))
 THEN 1 ELSE 0 END ready
 FROM requests r JOIN workflow_review_terms w ON w.requestId=r.id
 LEFT JOIN review_rounds rr ON rr.rowid=(SELECT MAX(rowid) FROM review_rounds WHERE requestId=r.id);

-- Decisions and snapshots are append-only. Parallel reviewers do not share a mutable task version.
CREATE TRIGGER review_decision_gate BEFORE INSERT ON review_decisions
WHEN NOT EXISTS(SELECT 1 FROM current_review_tasks t JOIN requests r ON r.id=t.requestId
 JOIN workflow_review_readiness w ON w.requestId=r.id JOIN users u ON u.id=NEW.actor
 WHERE t.id=NEW.taskId AND t.decision IS NULL AND w.returned=0 AND w.current=1
 AND r.status IN ('draft','approval') AND u.active=1 AND u.deletedAt IS NULL
 AND (u.role='admin' OR (u.id!=r.createdBy AND (u.role='manager' OR
 (u.role='approver' AND t.assigneeId=u.id AND ((t.scope='legal' AND u.canReviewLegal=1) OR (t.scope='underwriting' AND u.canUnderwrite=1))))))
 AND (NEW.decision='returned' OR t.scope!='legal' OR (NEW.draftDocumentId IS NOT NULL AND NEW.draftDocumentId=
 (SELECT id FROM documents WHERE entityType='guarantee' AND entityId=r.id AND kind IN ('טיוטת ערבות','נוסח ערבות') ORDER BY rowid DESC LIMIT 1))))
BEGIN SELECT RAISE(ABORT,'REVIEW_DECISION_INVALID'); END;
CREATE TRIGGER workflow_payment_gate BEFORE UPDATE OF status ON requests
WHEN NEW.status IN ('payment','ready','active') AND OLD.status IN ('draft','approval','payment','ready')
AND EXISTS(SELECT 1 FROM workflow_review_readiness WHERE requestId=OLD.id AND ready=0)
BEGIN SELECT RAISE(ABORT,'REVIEW_APPROVALS_REQUIRED'); END;
CREATE TRIGGER review_rounds_no_update BEFORE UPDATE ON review_rounds BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER review_rounds_no_delete BEFORE DELETE ON review_rounds BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER review_tasks_no_update BEFORE UPDATE ON review_tasks BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER review_tasks_no_delete BEFORE DELETE ON review_tasks BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER review_decisions_no_update BEFORE UPDATE ON review_decisions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
CREATE TRIGGER review_decisions_no_delete BEFORE DELETE ON review_decisions BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;
