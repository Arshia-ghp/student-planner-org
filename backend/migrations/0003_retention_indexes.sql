CREATE INDEX IF NOT EXISTS idx_auth_otp_created_at
  ON auth_otp_challenges (created_at);

CREATE INDEX IF NOT EXISTS idx_sync_operations_user_created
  ON sync_operations (user_id, created_at);
