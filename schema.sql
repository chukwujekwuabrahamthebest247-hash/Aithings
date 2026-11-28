-- OmniAgent Multi-Instance Isolation System
-- PostgreSQL Schema for Supabase Persistence, Polar Subscriptions & Multi-OS Cloud App Vault

CREATE TABLE IF NOT EXISTS omni_users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL DEFAULT 'Agent Operator',
  password_hash TEXT NOT NULL DEFAULT '',
  salt TEXT NOT NULL DEFAULT '',
  referral_code TEXT UNIQUE NOT NULL,
  referred_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS omni_wallets (
  user_id TEXT PRIMARY KEY REFERENCES omni_users(id) ON DELETE CASCADE,
  plan_tier TEXT NOT NULL DEFAULT 'free' CHECK (plan_tier IN ('free', 'pro', 'business', 'enterprise')),
  max_fleet_slots INTEGER NOT NULL DEFAULT 0,
  referral_code TEXT UNIQUE NOT NULL,
  referred_by TEXT,
  has_made_first_qualifying_purchase BOOLEAN NOT NULL DEFAULT FALSE,
  referral_invites_count INTEGER NOT NULL DEFAULT 0,
  referral_conversions_count INTEGER NOT NULL DEFAULT 0,
  referral_tokens_earned BIGINT NOT NULL DEFAULT 0,
  app_token_balance BIGINT NOT NULL DEFAULT 0,
  lifetime_tokens_used BIGINT NOT NULL DEFAULT 0,
  lifetime_tokens_purchased BIGINT NOT NULL DEFAULT 0,
  monthly_token_limit BIGINT NOT NULL DEFAULT 0,
  top_ups_this_month INTEGER NOT NULL DEFAULT 0,
  top_ups_month_key TEXT,
  compute_credits INTEGER NOT NULL DEFAULT 0,
  polar_customer_id TEXT,
  polar_subscription_id TEXT,
  subscription_status TEXT DEFAULT 'none',
  last_topup_date TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Safe migration block if omni_wallets already exists on an upgraded instance
ALTER TABLE omni_wallets ADD COLUMN IF NOT EXISTS monthly_token_limit BIGINT NOT NULL DEFAULT 0;
ALTER TABLE omni_wallets ADD COLUMN IF NOT EXISTS top_ups_this_month INTEGER NOT NULL DEFAULT 0;
ALTER TABLE omni_wallets ADD COLUMN IF NOT EXISTS top_ups_month_key TEXT;
ALTER TABLE omni_wallets ADD COLUMN IF NOT EXISTS compute_credits INTEGER NOT NULL DEFAULT 0;
ALTER TABLE omni_wallets ADD COLUMN IF NOT EXISTS polar_customer_id TEXT;
ALTER TABLE omni_wallets ADD COLUMN IF NOT EXISTS polar_subscription_id TEXT;
ALTER TABLE omni_wallets ADD COLUMN IF NOT EXISTS subscription_status TEXT DEFAULT 'none';

CREATE TABLE IF NOT EXISTS omni_polar_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cloud_apps (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES omni_users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  os_type TEXT NOT NULL CHECK (os_type IN ('android', 'linux', 'windows', 'ios')),
  file_format TEXT NOT NULL,
  storage_bucket TEXT NOT NULL DEFAULT 'app-binaries',
  storage_path TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL,
  package_identifier TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cloud_apps_user_created
  ON cloud_apps (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS cloud_infra_usage_logs (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  os_type TEXT NOT NULL CHECK (os_type IN ('android', 'linux', 'windows', 'ios')),
  minutes_billed INTEGER NOT NULL DEFAULT 1,
  estimated_cost_usd NUMERIC(12, 6) NOT NULL DEFAULT 0,
  billing_month TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cloud_infra_usage_logs_month_created
  ON cloud_infra_usage_logs (billing_month, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_cloud_infra_usage_logs_user
  ON cloud_infra_usage_logs (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS omni_sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES omni_users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS omni_quota_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES omni_users(id) ON DELETE CASCADE,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  type TEXT NOT NULL CHECK (type IN ('TOPUP', 'AUTOMATION_RUN', 'REFUND', 'REFERRAL_BONUS')),
  workflow_name TEXT NOT NULL,
  tokens_delta BIGINT NOT NULL,
  balance_after BIGINT NOT NULL,
  dollar_equivalent NUMERIC(12, 4) NOT NULL DEFAULT 0,
  reference TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_omni_quota_ledger_user_ts
  ON omni_quota_ledger (user_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS omni_fleet_slots (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  slot_number INTEGER NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle', 'running', 'paused', 'completed', 'hydrating')),
  platform TEXT NOT NULL DEFAULT 'android' CHECK (platform IN ('android', 'ios', 'linux', 'windows')),
  region TEXT NOT NULL DEFAULT 'us-east-1',
  worker_node TEXT NOT NULL,
  stream_url TEXT,
  webrtc_url TEXT,
  current_app TEXT NOT NULL DEFAULT 'home',
  current_task_summary TEXT NOT NULL DEFAULT 'Ready for instructions',
  step_progress JSONB NOT NULL DEFAULT '{"current":1,"total":1}'::jsonb,
  memory_usage_mb NUMERIC(8, 2) NOT NULL DEFAULT 42.4,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_omni_fleet_slots_slot_num
  ON omni_fleet_slots (slot_number ASC);

CREATE TABLE IF NOT EXISTS omni_task_outputs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  goal TEXT NOT NULL,
  app_name TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'android',
  title TEXT NOT NULL,
  value TEXT NOT NULL,
  source_url TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_omni_task_outputs_user_created
  ON omni_task_outputs (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS omni_reviews (
  id TEXT PRIMARY KEY,
  rating INTEGER NOT NULL DEFAULT 5,
  title TEXT,
  review_text TEXT NOT NULL,
  author_name TEXT,
  author_email TEXT,
  category TEXT,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  destination_email TEXT
);

CREATE TABLE IF NOT EXISTS omni_workflows (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  prompt TEXT NOT NULL,
  target_app TEXT NOT NULL,
  author TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  run_count INTEGER NOT NULL DEFAULT 0,
  clone_count INTEGER NOT NULL DEFAULT 0,
  estimated_tokens INTEGER NOT NULL DEFAULT 1500,
  estimated_seconds INTEGER NOT NULL DEFAULT 10,
  tags TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  is_public BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS omni_security_audit_events (
  id TEXT PRIMARY KEY,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  severity TEXT NOT NULL CHECK (severity IN ('info', 'warn', 'low', 'medium', 'high', 'critical')),
  event_type TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT 'unknown',
  user_id TEXT,
  details TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS omni_background_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES omni_users(id) ON DELETE CASCADE,
  slot_id TEXT NOT NULL,
  goal TEXT NOT NULL,
  current_app TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'android',
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'failed', 'stopped')),
  current_step INTEGER NOT NULL DEFAULT 0,
  max_steps INTEGER NOT NULL DEFAULT 25,
  steps JSONB NOT NULL DEFAULT '[]'::jsonb,
  captured_records JSONB NOT NULL DEFAULT '[]'::jsonb,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_omni_background_runs_user_updated
  ON omni_background_runs (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS omni_passkeys (
  credential_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES omni_users(id) ON DELETE CASCADE,
  email TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT 'Verified Operator',
  public_key_base64 TEXT NOT NULL DEFAULT '',
  device_label TEXT NOT NULL DEFAULT 'Passkey Device',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS omni_scheduled_crons (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES omni_users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  cron_expression TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'android',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ===============================================================================================
-- LEAST-PRIVILEGE DATABASE SECURITY & ROW-LEVEL SECURITY (RLS)
-- Client anon/authenticated roles are restricted to read-only access on their own rows;
-- all writes (INSERT / UPDATE / DELETE) are reserved strictly for the backend service_role.
-- ===============================================================================================

ALTER TABLE omni_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE omni_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE cloud_apps ENABLE ROW LEVEL SECURITY;
ALTER TABLE omni_polar_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE omni_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE omni_quota_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE omni_fleet_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE omni_task_outputs ENABLE ROW LEVEL SECURITY;
ALTER TABLE omni_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE omni_workflows ENABLE ROW LEVEL SECURITY;
ALTER TABLE omni_security_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE omni_background_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE omni_passkeys ENABLE ROW LEVEL SECURITY;
ALTER TABLE omni_scheduled_crons ENABLE ROW LEVEL SECURITY;
ALTER TABLE cloud_infra_usage_logs ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public FROM anon, authenticated;

DROP POLICY IF EXISTS cloud_infra_usage_logs_deny_client ON cloud_infra_usage_logs;
CREATE POLICY cloud_infra_usage_logs_deny_client
  ON cloud_infra_usage_logs FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS omni_users_read_own ON omni_users;
CREATE POLICY omni_users_read_own
  ON omni_users FOR SELECT
  TO authenticated
  USING (id = auth.uid()::text);

DROP POLICY IF EXISTS omni_wallets_read_own ON omni_wallets;
CREATE POLICY omni_wallets_read_own
  ON omni_wallets FOR SELECT
  TO authenticated
  USING (user_id = auth.uid()::text);

DROP POLICY IF EXISTS cloud_apps_read_own ON cloud_apps;
CREATE POLICY cloud_apps_read_own
  ON cloud_apps FOR SELECT
  TO authenticated
  USING (user_id = auth.uid()::text);

DROP POLICY IF EXISTS cloud_apps_deny_client_insert ON cloud_apps;
CREATE POLICY cloud_apps_deny_client_insert
  ON cloud_apps FOR INSERT
  TO anon, authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS cloud_apps_deny_client_delete ON cloud_apps;
CREATE POLICY cloud_apps_deny_client_delete
  ON cloud_apps FOR DELETE
  TO anon, authenticated
  USING (false);

DROP POLICY IF EXISTS omni_quota_ledger_read_own ON omni_quota_ledger;
CREATE POLICY omni_quota_ledger_read_own
  ON omni_quota_ledger FOR SELECT
  TO authenticated
  USING (user_id = auth.uid()::text);

DROP POLICY IF EXISTS omni_fleet_slots_read_own ON omni_fleet_slots;
CREATE POLICY omni_fleet_slots_read_own
  ON omni_fleet_slots FOR SELECT
  TO authenticated
  USING (user_id = auth.uid()::text);

DROP POLICY IF EXISTS omni_task_outputs_read_own ON omni_task_outputs;
CREATE POLICY omni_task_outputs_read_own
  ON omni_task_outputs FOR SELECT
  TO authenticated
  USING (user_id = auth.uid()::text);

DROP POLICY IF EXISTS omni_background_runs_read_own ON omni_background_runs;
CREATE POLICY omni_background_runs_read_own
  ON omni_background_runs FOR SELECT
  TO authenticated
  USING (user_id = auth.uid()::text);

DROP POLICY IF EXISTS omni_passkeys_read_own ON omni_passkeys;
CREATE POLICY omni_passkeys_read_own
  ON omni_passkeys FOR SELECT
  TO authenticated
  USING (user_id = auth.uid()::text);

DROP POLICY IF EXISTS omni_scheduled_crons_read_own ON omni_scheduled_crons;
CREATE POLICY omni_scheduled_crons_read_own
  ON omni_scheduled_crons FOR SELECT
  TO authenticated
  USING (user_id = auth.uid()::text);

DROP POLICY IF EXISTS omni_sessions_read_own ON omni_sessions;
CREATE POLICY omni_sessions_read_own
  ON omni_sessions FOR SELECT
  TO authenticated
  USING (user_id = auth.uid()::text);

DROP POLICY IF EXISTS omni_workflows_public_read ON omni_workflows;
CREATE POLICY omni_workflows_public_read
  ON omni_workflows FOR SELECT
  TO anon, authenticated
  USING (is_public = true);

DROP POLICY IF EXISTS omni_workflows_owner_read ON omni_workflows;
CREATE POLICY omni_workflows_owner_read
  ON omni_workflows FOR SELECT
  TO authenticated
  USING (user_id = auth.uid()::text);

DROP POLICY IF EXISTS omni_reviews_public_read ON omni_reviews;
CREATE POLICY omni_reviews_public_read
  ON omni_reviews FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS omni_wallets_deny_client_insert ON omni_wallets;
CREATE POLICY omni_wallets_deny_client_insert
  ON omni_wallets FOR INSERT
  TO anon, authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS omni_wallets_deny_client_update ON omni_wallets;
CREATE POLICY omni_wallets_deny_client_update
  ON omni_wallets FOR UPDATE
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS omni_wallets_deny_client_delete ON omni_wallets;
CREATE POLICY omni_wallets_deny_client_delete
  ON omni_wallets FOR DELETE
  TO anon, authenticated
  USING (false);

DROP POLICY IF EXISTS omni_quota_ledger_deny_client_write ON omni_quota_ledger;
CREATE POLICY omni_quota_ledger_deny_client_write
  ON omni_quota_ledger FOR ALL
  TO anon, authenticated
  USING (user_id = auth.uid()::text)
  WITH CHECK (false);

DROP POLICY IF EXISTS omni_fleet_slots_deny_client_insert ON omni_fleet_slots;
CREATE POLICY omni_fleet_slots_deny_client_insert
  ON omni_fleet_slots FOR INSERT
  TO anon, authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS omni_fleet_slots_deny_client_update ON omni_fleet_slots;
CREATE POLICY omni_fleet_slots_deny_client_update
  ON omni_fleet_slots FOR UPDATE
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS omni_fleet_slots_deny_client_delete ON omni_fleet_slots;
CREATE POLICY omni_fleet_slots_deny_client_delete
  ON omni_fleet_slots FOR DELETE
  TO anon, authenticated
  USING (false);

-- ===============================================================================================
-- SUPABASE STORAGE LOCKDOWN (`app-binaries` & PRIVATE ARTIFACTS BUCKETS)
-- Private bucket `app-binaries` stores uploaded .apk, .deb, .AppImage, .exe, .msi, and .ipa files.
-- All writes are strictly backend service_role; owners have read-only RLS scoped to userId prefix.
-- ===============================================================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'buckets'
  ) THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'app-binaries',
      'app-binaries',
      FALSE,
      262144000,
      ARRAY[
        'application/vnd.android.package-archive',
        'application/vnd.debian.binary-package',
        'application/x-msdownload',
        'application/x-msi',
        'application/octet-stream',
        'application/zip'
      ]::text[]
    )
    ON CONFLICT (id) DO UPDATE SET public = FALSE;

    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'omni-private-artifacts',
      'omni-private-artifacts',
      FALSE,
      262144000,
      ARRAY[
        'application/vnd.android.package-archive',
        'application/octet-stream',
        'application/zip',
        'text/csv',
        'application/json'
      ]::text[]
    )
    ON CONFLICT (id) DO UPDATE SET public = FALSE;

    DROP POLICY IF EXISTS "omni_public_binaries_read" ON storage.objects;
    DROP POLICY IF EXISTS "omni_public_binaries_write" ON storage.objects;
    DROP POLICY IF EXISTS "omni_owner_binaries_select" ON storage.objects;
    DROP POLICY IF EXISTS "app_binaries_owner_select" ON storage.objects;
    CREATE POLICY "app_binaries_owner_select"
      ON storage.objects FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'app-binaries'
        AND name LIKE (auth.uid()::text || '/%')
      );

    DROP POLICY IF EXISTS "omni_private_artifacts_owner_select" ON storage.objects;
    CREATE POLICY "omni_private_artifacts_owner_select"
      ON storage.objects FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'omni-private-artifacts'
        AND name LIKE (auth.uid()::text || '/%')
      );
  END IF;
EXCEPTION
  WHEN insufficient_privilege OR undefined_table THEN
    NULL;
END $$;

-- ===============================================================================================
-- SYSTEM AI CONFIG (Alibaba Cloud Model Studio / Qwen Selector — Server-Side Service Role Only)
-- ===============================================================================================
CREATE TABLE IF NOT EXISTS system_ai_config (
  id TEXT PRIMARY KEY DEFAULT 'default',
  vision_model TEXT NOT NULL DEFAULT 'qwen-vl-max',
  text_model TEXT NOT NULL DEFAULT 'qwen-plus',
  updated_by TEXT NOT NULL DEFAULT 'system',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE system_ai_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS system_ai_config_deny_client ON system_ai_config;
CREATE POLICY system_ai_config_deny_client
  ON system_ai_config FOR ALL
  TO anon, authenticated
  USING (false)
  WITH CHECK (false);

