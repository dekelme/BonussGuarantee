CREATE TABLE request_form_drafts (
 id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id), dataJson TEXT NOT NULL CHECK(json_valid(dataJson)),
 revision INTEGER NOT NULL, closed INTEGER NOT NULL DEFAULT 0 CHECK(closed IN (0,1)),
 updatedAt TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX request_form_drafts_user ON request_form_drafts(userId,closed,updatedAt);
