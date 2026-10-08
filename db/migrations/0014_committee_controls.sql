ALTER TABLE facilities ADD COLUMN committeeRequired INTEGER NOT NULL DEFAULT 0 CHECK(committeeRequired IN (0,1));
ALTER TABLE requests ADD COLUMN committeeApprovalId TEXT REFERENCES facility_approvals(id);
ALTER TABLE requests ADD COLUMN committeeReviewReference TEXT NOT NULL DEFAULT '';
CREATE INDEX facility_approvals_effective ON facility_approvals(facilityId,approvedOn DESC,createdAt DESC);
