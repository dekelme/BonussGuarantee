ALTER TABLE facilities ADD COLUMN extensionGuaranteeDiscountBps INTEGER NOT NULL DEFAULT 0 CHECK(extensionGuaranteeDiscountBps BETWEEN 0 AND 10000);
ALTER TABLE facilities ADD COLUMN extensionDocumentDiscountBps INTEGER NOT NULL DEFAULT 0 CHECK(extensionDocumentDiscountBps BETWEEN 0 AND 10000);
