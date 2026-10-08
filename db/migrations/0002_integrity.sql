-- Pin issued numbers and document versions; administrative retention is handled outside the application.
CREATE TRIGGER immutable_guarantee_number BEFORE UPDATE ON guarantees WHEN OLD.number IS NOT NULL BEGIN SELECT RAISE(ABORT,'IMMUTABLE_GUARANTEE_NUMBER'); END;
CREATE TRIGGER immutable_document_version BEFORE UPDATE ON documents BEGIN SELECT RAISE(ABORT,'IMMUTABLE_DOCUMENT_VERSION'); END;
CREATE TRIGGER no_delete_facilities BEFORE DELETE ON facilities BEGIN SELECT RAISE(ABORT,'BUSINESS_RECORD_RETENTION'); END;
CREATE TRIGGER no_delete_companies BEFORE DELETE ON companies BEGIN SELECT RAISE(ABORT,'BUSINESS_RECORD_RETENTION'); END;
