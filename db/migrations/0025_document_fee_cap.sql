-- Existing agreements have no cap unless a manager explicitly sets one.
ALTER TABLE facilities ADD COLUMN maxDocumentFeeMinor INTEGER CHECK(maxDocumentFeeMinor IS NULL OR maxDocumentFeeMinor >= 0);
