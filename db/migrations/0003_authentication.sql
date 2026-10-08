ALTER TABLE users ADD COLUMN passwordHash TEXT;
ALTER TABLE users ADD COLUMN passwordChangedAt TEXT;
ALTER TABLE users ADD COLUMN mustChangePassword INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN failedAttempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN lockedAt TEXT;
ALTER TABLE users ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
CREATE TABLE sessions (tokenHash TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id), createdAt INTEGER NOT NULL, lastSeenAt INTEGER NOT NULL, expiresAt INTEGER NOT NULL);
CREATE INDEX sessions_user ON sessions(userId);
CREATE TABLE login_limits (key TEXT PRIMARY KEY, windowStart INTEGER NOT NULL, attempts INTEGER NOT NULL);
ALTER TABLE access_logs ADD COLUMN sourceIp TEXT NOT NULL DEFAULT '';
CREATE TRIGGER users_last_admin BEFORE UPDATE OF active,role ON users
WHEN OLD.active=1 AND OLD.role='admin' AND (NEW.active=0 OR NEW.role!='admin')
 AND NOT EXISTS(SELECT 1 FROM users WHERE id!=OLD.id AND role='admin' AND active=1)
BEGIN SELECT RAISE(ABORT,'last_active_admin'); END;
