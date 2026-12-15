CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS app_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_e164 VARCHAR(16) NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'locked', 'deleted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  device_key VARCHAR(128) NOT NULL,
  display_name VARCHAR(80),
  platform TEXT NOT NULL CHECK (platform IN ('web', 'android')),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, device_key)
);

CREATE INDEX IF NOT EXISTS idx_user_devices_active
  ON user_devices (user_id, last_seen_at DESC)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS auth_otp_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_e164 VARCHAR(16) NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('signup_login', 'phone_change')),
  code_hash BYTEA NOT NULL,
  attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  max_attempts SMALLINT NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 5),
  resend_after TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  request_ip_hash BYTEA,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_auth_otp_phone_created
  ON auth_otp_challenges (phone_e164, purpose, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_auth_otp_ip_created
  ON auth_otp_challenges (request_ip_hash, created_at DESC)
  WHERE request_ip_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_auth_otp_expiry
  ON auth_otp_challenges (expires_at)
  WHERE consumed_at IS NULL;

CREATE TABLE IF NOT EXISTS auth_refresh_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  device_id UUID NOT NULL REFERENCES user_devices(id) ON DELETE CASCADE,
  token_hash BYTEA NOT NULL UNIQUE,
  family_id UUID NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  revoke_reason TEXT,
  replaced_by_session_id UUID REFERENCES auth_refresh_sessions(id),
  CHECK (expires_at > issued_at)
);

CREATE INDEX IF NOT EXISTS idx_refresh_sessions_user_active
  ON auth_refresh_sessions (user_id, expires_at DESC)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_refresh_sessions_family
  ON auth_refresh_sessions (family_id, issued_at ASC);

CREATE TABLE IF NOT EXISTS planner_records (
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('task', 'class', 'deadline')),
  record_id VARCHAR(128) NOT NULL,
  payload JSONB NOT NULL,
  server_version BIGINT NOT NULL CHECK (server_version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  PRIMARY KEY (user_id, entity_type, record_id)
);

CREATE INDEX IF NOT EXISTS idx_planner_records_user_updated
  ON planner_records (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS sync_changes (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  device_id UUID REFERENCES user_devices(id) ON DELETE SET NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('task', 'class', 'deadline')),
  record_id VARCHAR(128) NOT NULL,
  server_version BIGINT NOT NULL CHECK (server_version > 0),
  payload JSONB NOT NULL,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, entity_type, record_id, server_version)
);

CREATE INDEX IF NOT EXISTS idx_sync_changes_user_cursor
  ON sync_changes (user_id, id);

CREATE TABLE IF NOT EXISTS sync_operations (
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  operation_id UUID NOT NULL,
  request_hash BYTEA NOT NULL,
  change_id BIGINT REFERENCES sync_changes(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, operation_id)
);
