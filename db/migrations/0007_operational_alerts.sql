CREATE TABLE valuation_failures(requestId TEXT PRIMARY KEY REFERENCES requests(id),message TEXT NOT NULL,occurredAt TEXT NOT NULL,resolvedAt TEXT);
