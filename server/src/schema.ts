import type { DatabaseSync } from "node:sqlite";

export function initExtendedSchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      details_json TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON audit_logs(created_at DESC);

    CREATE TABLE IF NOT EXISTS oauth_states (
      state TEXT PRIMARY KEY,
      platform TEXT NOT NULL CHECK (platform IN ('youtube', 'facebook', 'instagram')),
      code_verifier TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS social_accounts (
      id TEXT PRIMARY KEY,
      platform TEXT NOT NULL CHECK (platform IN ('youtube', 'facebook', 'instagram')),
      platform_account_id TEXT NOT NULL,
      account_name TEXT NOT NULL,
      handle TEXT,
      profile_image_url TEXT,
      status TEXT NOT NULL CHECK (status IN ('connected', 'expired', 'error', 'disconnected')),
      scopes_json TEXT NOT NULL DEFAULT '[]',
      limitations_json TEXT NOT NULL DEFAULT '[]',
      access_token_enc TEXT,
      refresh_token_enc TEXT,
      token_expires_at TEXT,
      last_error TEXT,
      metadata_json TEXT,
      last_synced_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(platform, platform_account_id)
    );
    CREATE INDEX IF NOT EXISTS social_accounts_platform_idx ON social_accounts(platform, status);

    CREATE TABLE IF NOT EXISTS content_assets (
      id TEXT PRIMARY KEY,
      asset_type TEXT NOT NULL CHECK (asset_type IN (
        'original_video', 'edited_video', 'thumbnail', 'script',
        'caption', 'seo_metadata', 'subtitle', 'export', 'image', 'recording'
      )),
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL,
      extension TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      parent_asset_id TEXT REFERENCES content_assets(id) ON DELETE SET NULL,
      version INTEGER NOT NULL DEFAULT 1,
      metadata_json TEXT,
      uploaded_by TEXT NOT NULL DEFAULT 'user',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS content_assets_type_idx ON content_assets(asset_type, created_at DESC);

    CREATE TABLE IF NOT EXISTS video_projects (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      original_asset_id TEXT NOT NULL REFERENCES content_assets(id) ON DELETE CASCADE,
      edited_asset_id TEXT REFERENCES content_assets(id) ON DELETE SET NULL,
      ffprobe_json TEXT,
      analysis_json TEXT,
      ai_suggestions_json TEXT,
      edits_json TEXT NOT NULL DEFAULT '[]',
      subtitles_vtt TEXT,
      content_plan_json TEXT,
      status TEXT NOT NULL DEFAULT 'uploaded',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS thumbnail_projects (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      source_asset_id TEXT REFERENCES content_assets(id) ON DELETE SET NULL,
      video_project_id TEXT REFERENCES video_projects(id) ON DELETE SET NULL,
      concepts_json TEXT NOT NULL DEFAULT '[]',
      design_json TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      history_json TEXT NOT NULL DEFAULT '[]',
      exported_asset_id TEXT REFERENCES content_assets(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS seo_projects (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      topic TEXT NOT NULL,
      target_platform TEXT NOT NULL DEFAULT 'youtube',
      language TEXT NOT NULL DEFAULT 'en',
      video_project_id TEXT REFERENCES video_projects(id) ON DELETE SET NULL,
      titles_json TEXT NOT NULL DEFAULT '[]',
      description TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      hashtags_json TEXT NOT NULL DEFAULT '[]',
      keywords_json TEXT NOT NULL DEFAULT '[]',
      search_intent TEXT,
      chapters_json TEXT NOT NULL DEFAULT '[]',
      transcript_text TEXT NOT NULL DEFAULT '',
      transcript_analysis_json TEXT,
      completeness_json TEXT,
      score INTEGER NOT NULL DEFAULT 0,
      score_breakdown_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS strategy_plans (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      horizon TEXT NOT NULL CHECK (horizon IN ('weekly', 'monthly')),
      platform TEXT NOT NULL DEFAULT 'all',
      goal TEXT NOT NULL DEFAULT '',
      reasoning TEXT NOT NULL DEFAULT '',
      items_json TEXT NOT NULL DEFAULT '[]',
      assigned_task_ids_json TEXT NOT NULL DEFAULT '[]',
      created_by TEXT NOT NULL DEFAULT 'aarav',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS community_comments (
      id TEXT PRIMARY KEY,
      social_account_id TEXT REFERENCES social_accounts(id) ON DELETE SET NULL,
      platform TEXT NOT NULL CHECK (platform IN ('youtube', 'facebook', 'instagram', 'manual')),
      external_id TEXT,
      parent_external_id TEXT,
      post_ref TEXT,
      author_name TEXT NOT NULL,
      author_handle TEXT,
      text TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'unknown',
      category TEXT NOT NULL CHECK (category IN ('question', 'appreciation', 'complaint', 'spam', 'abuse', 'general')),
      sensitivity TEXT NOT NULL CHECK (sensitivity IN ('low', 'sensitive_complaint', 'financial', 'legal', 'harmful')),
      requires_approval INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK (status IN ('unanswered', 'drafted', 'pending_approval', 'replied', 'ignored')),
      draft_reply TEXT,
      reply_history_json TEXT NOT NULL DEFAULT '[]',
      external_created_at TEXT,
      fetched_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(platform, external_id)
    );
    CREATE INDEX IF NOT EXISTS community_comments_status_idx ON community_comments(status, sensitivity);

    CREATE TABLE IF NOT EXISTS automation_policies (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS publishing_jobs (
      id TEXT PRIMARY KEY,
      social_account_id TEXT REFERENCES social_accounts(id) ON DELETE SET NULL,
      platform TEXT NOT NULL CHECK (platform IN ('youtube', 'facebook', 'instagram')),
      asset_id TEXT REFERENCES content_assets(id) ON DELETE SET NULL,
      thumbnail_asset_id TEXT REFERENCES content_assets(id) ON DELETE SET NULL,
      workflow_id TEXT,
      title TEXT NOT NULL,
      caption TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      scheduled_at TEXT,
      status TEXT NOT NULL CHECK (status IN (
        'draft', 'pending_approval', 'approved', 'scheduled',
        'publishing', 'published', 'failed', 'cancelled'
      )),
      validation_json TEXT,
      approval_confirmed_at TEXT,
      approval_policy TEXT,
      idempotency_key TEXT,
      request_hash TEXT,
      external_post_id TEXT,
      external_url TEXT,
      error_details TEXT,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      published_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS publishing_jobs_idem_idx
      ON publishing_jobs(idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS publishing_jobs_status_idx ON publishing_jobs(status, scheduled_at);

    CREATE TABLE IF NOT EXISTS workflow_items (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      current_stage TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'normal',
      platform TEXT NOT NULL DEFAULT 'youtube',
      due_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS workflow_stages (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL REFERENCES workflow_items(id) ON DELETE CASCADE,
      stage TEXT NOT NULL CHECK (stage IN (
        'idea', 'script', 'video', 'thumbnail', 'seo',
        'review', 'approval', 'scheduling', 'publishing', 'analytics'
      )),
      stage_order INTEGER NOT NULL,
      employee_id TEXT NOT NULL REFERENCES employees(id),
      status TEXT NOT NULL CHECK (status IN (
        'not_started', 'in_progress', 'revision_requested', 'approved', 'blocked', 'skipped'
      )),
      output_summary TEXT NOT NULL DEFAULT '',
      asset_id TEXT REFERENCES content_assets(id) ON DELETE SET NULL,
      version INTEGER NOT NULL DEFAULT 1,
      history_json TEXT NOT NULL DEFAULT '[]',
      revision_note TEXT,
      approved_by TEXT,
      approved_at TEXT,
      due_at TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(workflow_id, stage)
    );

    CREATE TABLE IF NOT EXISTS analytics_snapshots (
      id TEXT PRIMARY KEY,
      social_account_id TEXT NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
      platform TEXT NOT NULL CHECK (platform IN ('youtube', 'facebook', 'instagram')),
      metric_name TEXT NOT NULL,
      value REAL,
      unit TEXT,
      availability TEXT NOT NULL CHECK (availability IN ('available', 'unavailable_by_api', 'not_synced')),
      period_start TEXT,
      period_end TEXT,
      source_note TEXT,
      fetched_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS analytics_account_metric_idx
      ON analytics_snapshots(social_account_id, metric_name, fetched_at DESC);

    CREATE TABLE IF NOT EXISTS meetings (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      topic TEXT NOT NULL DEFAULT '',
      meeting_type TEXT NOT NULL CHECK (meeting_type IN ('one_on_one', 'group', 'morning', 'evening', 'custom')),
      participant_ids_json TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'hinglish' CHECK (language IN ('en', 'hi', 'hinglish')),
      status TEXT NOT NULL CHECK (status IN ('scheduled', 'active', 'ended')),
      recording_consent INTEGER NOT NULL DEFAULT 0,
      recording_asset_id TEXT REFERENCES content_assets(id) ON DELETE SET NULL,
      started_at TEXT,
      ended_at TEXT,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      summary TEXT,
      decisions_json TEXT NOT NULL DEFAULT '[]',
      action_items_json TEXT NOT NULL DEFAULT '[]',
      unresolved_issues_json TEXT NOT NULL DEFAULT '[]',
      employee_reports_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS meeting_messages (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
      speaker_id TEXT NOT NULL,
      speaker_name TEXT NOT NULL,
      speaker_role TEXT NOT NULL,
      content TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'en',
      tts_provider TEXT,
      tts_audio_available INTEGER NOT NULL DEFAULT 0,
      visemes_json TEXT,
      lip_sync_mode TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS meeting_messages_meeting_idx ON meeting_messages(meeting_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS voice_settings (
      scope_id TEXT PRIMARY KEY,
      provider TEXT NOT NULL DEFAULT 'browser',
      voice_id TEXT NOT NULL DEFAULT '',
      gender TEXT NOT NULL CHECK (gender IN ('female', 'male')),
      language TEXT NOT NULL DEFAULT 'hinglish',
      speed REAL NOT NULL DEFAULT 1.0,
      pitch REAL NOT NULL DEFAULT 1.0,
      volume REAL NOT NULL DEFAULT 1.0,
      updated_at TEXT NOT NULL
    );
  `);

  const now = new Date().toISOString();
  const insertPolicy = db.prepare(`
    INSERT INTO automation_policies (id, name, description, enabled, updated_at)
    VALUES (?, ?, ?, 0, ?)
    ON CONFLICT(id) DO NOTHING
  `);
  insertPolicy.run(
    "auto_publish_approved",
    "Auto-publish approved scheduled posts",
    "Allow Kavya to publish posts automatically when their scheduled time arrives without a second confirmation prompt. Disabled by default.",
    now,
  );
  insertPolicy.run(
    "auto_reply_appreciation",
    "Auto-reply to simple appreciation comments",
    "Allow Rohan to post approved templates for non-sensitive thank-you comments. Sensitive, complaint, financial, legal, and harmful comments always require human approval. Disabled by default.",
    now,
  );
}

export function recordAudit(
  db: DatabaseSync,
  actor: string,
  action: string,
  resourceType: string,
  resourceId: string | null,
  details?: unknown,
) {
  db.prepare(`
    INSERT INTO audit_logs (id, actor, action, resource_type, resource_id, details_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    actor,
    action,
    resourceType,
    resourceId,
    details === undefined ? null : JSON.stringify(details),
    new Date().toISOString(),
  );
}
