export const phaseThreeSchema = [
  `CREATE TABLE IF NOT EXISTS conversation_shares (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    token_hash TEXT UNIQUE NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS system_events (
    id TEXT PRIMARY KEY,
    event_type TEXT NOT NULL,
    user_id TEXT,
    conversation_id TEXT,
    mode TEXT,
    model TEXT,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    success INTEGER NOT NULL DEFAULT 0,
    retry_used INTEGER NOT NULL DEFAULT 0,
    fallback_used INTEGER NOT NULL DEFAULT 0,
    error_code TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS file_uploads (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    conversation_id TEXT,
    r2_key TEXT UNIQUE NOT NULL,
    filename TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    created_at TEXT NOT NULL
  )`,
  "CREATE INDEX IF NOT EXISTS idx_shares_token ON conversation_shares(token_hash)",
  "CREATE INDEX IF NOT EXISTS idx_shares_conversation ON conversation_shares(conversation_id, revoked_at)",
  "CREATE INDEX IF NOT EXISTS idx_events_created ON system_events(created_at DESC)",
  "CREATE INDEX IF NOT EXISTS idx_files_user_created ON file_uploads(user_id, created_at DESC)",
  "CREATE INDEX IF NOT EXISTS idx_files_conversation ON file_uploads(conversation_id, created_at)",
] as const;
