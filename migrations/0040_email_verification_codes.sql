-- Additive migration: email verification codes + email_verified_at column
ALTER TABLE users ADD COLUMN email_verified_at DATETIME;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique
  ON users(email)
  WHERE email IS NOT NULL AND email != '';

CREATE TABLE IF NOT EXISTS email_verification_codes (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'register',
  code_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  request_ip TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_email_codes_email_created
  ON email_verification_codes(email, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_email_codes_ip_created
  ON email_verification_codes(request_ip, created_at DESC);
