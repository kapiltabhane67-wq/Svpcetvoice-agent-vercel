// Additive, idempotent operational schema. No knowledge tables or agent_stores data are changed.
export const authSchema = [
  `CREATE TABLE IF NOT EXISTS auth_users (
    id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE CHECK(email = lower(email)),
    name TEXT NOT NULL, password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('student','staff','admin')),
    disabled INTEGER NOT NULL DEFAULT 0 CHECK(disabled IN (0,1)), created_at BIGINT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    expires_at BIGINT NOT NULL, created_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS auth_sessions_expiry ON auth_sessions(expires_at)`,
  `CREATE TABLE IF NOT EXISTS auth_visitors (token_hash TEXT PRIMARY KEY, expires_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS auth_record_grants (
    visitor_hash TEXT NOT NULL REFERENCES auth_visitors(token_hash) ON DELETE CASCADE,
    record_type TEXT NOT NULL CHECK(record_type IN ('call','lead')), record_id TEXT NOT NULL,
    PRIMARY KEY(visitor_hash,record_type,record_id)
  )`,
  `CREATE TABLE IF NOT EXISTS auth_throttles (bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires_at BIGINT NOT NULL)`
];
