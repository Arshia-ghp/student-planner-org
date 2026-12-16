ALTER TABLE sync_operations
  ADD COLUMN IF NOT EXISTS response JSONB NOT NULL DEFAULT '{}'::jsonb;
