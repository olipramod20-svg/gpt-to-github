-- ChatGPT Code-to-Cloud Bridge (CBP) — D1 Initial Schema Migration (v0001)
-- Stores minimum persistent metadata only.
-- NEVER store GitHub private keys, plaintext access tokens, session secrets, or full source code here.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  github_user_id TEXT UNIQUE,
  login TEXT NOT NULL,
  display_name TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  csrf_token TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS github_installations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  installation_id TEXT NOT NULL UNIQUE,
  account_login TEXT NOT NULL,
  account_type TEXT NOT NULL DEFAULT 'User',
  permissions_scope TEXT NOT NULL DEFAULT 'metadata:read,contents:write',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_github_installations_user_id ON github_installations(user_id);

CREATE TABLE IF NOT EXISTS authorized_repositories (
  id TEXT PRIMARY KEY,
  installation_ref_id TEXT NOT NULL,
  github_repo_id INTEGER NOT NULL,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  full_name TEXT NOT NULL,
  default_branch TEXT NOT NULL DEFAULT 'main',
  can_push INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (installation_ref_id, full_name),
  FOREIGN KEY (installation_ref_id) REFERENCES github_installations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_authorized_repos_full_name ON authorized_repositories(full_name);

CREATE TABLE IF NOT EXISTS processed_bundles (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  bundle_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  project_name TEXT NOT NULL,
  repository TEXT NOT NULL,
  branch TEXT NOT NULL,
  file_count INTEGER NOT NULL,
  publish_requested INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  commit_sha TEXT,
  commit_url TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, bundle_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_processed_bundles_user_created
  ON processed_bundles(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS operation_metadata (
  id TEXT PRIMARY KEY,
  processed_bundle_ref_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  operation TEXT NOT NULL,
  previous_hash TEXT,
  new_hash TEXT,
  status TEXT NOT NULL,
  message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (processed_bundle_ref_id) REFERENCES processed_bundles(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_operation_metadata_bundle_ref
  ON operation_metadata(processed_bundle_ref_id);

CREATE TABLE IF NOT EXISTS activity_records (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  bundle_id TEXT NOT NULL,
  project_name TEXT NOT NULL,
  repository TEXT NOT NULL,
  branch TEXT NOT NULL,
  file_count INTEGER NOT NULL,
  publish_requested INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  commit_url TEXT,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_activity_records_user_created
  ON activity_records(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS deployment_metadata (
  id TEXT PRIMARY KEY,
  processed_bundle_ref_id TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'cloudflare',
  status TEXT NOT NULL DEFAULT 'pending',
  deployment_url TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (processed_bundle_ref_id) REFERENCES processed_bundles(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_deployment_metadata_bundle_ref
  ON deployment_metadata(processed_bundle_ref_id);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id TEXT PRIMARY KEY,
  default_branch TEXT NOT NULL DEFAULT 'bridge-sync',
  require_explicit_confirm INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

INSERT OR IGNORE INTO schema_migrations (version) VALUES ('0001_initial');
