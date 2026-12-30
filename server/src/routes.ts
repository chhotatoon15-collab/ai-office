import { readFileSync, existsSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import express, { type Express, type Response } from "express";
import { AIProvider } from "./ai.js";
import { employees } from "./employees.js";
import { recordAudit } from "./schema.js";
import {
  StorageManager,
  TokenCipher,
  UPLOAD_RULES,
  createRateLimiter,
  sanitizeFilename,
  sha256Hex,
  validateFileBuffer,
} from "./security.js";
import { SocialIntegrationError, SocialService, type SocialPlatform } from "./social.js";
import { analyzeVideoFile, detectMediaTools, exportEditedVideo, extractVideoFrame } from "./media.js";
import { analyzeTranscript, evaluateSeoMetadata } from "./seo.js";
import { classifyComment, suggestReplyTemplate } from "./community.js";
import { validatePublishingJob } from "./publishing.js";
import {
  WORKFLOW_STAGES,
  createWorkflowItem,
  detectPipelineDelays,
  getWorkflowItem,
  listWorkflowItems,
  updateWorkflowStage,
  type WorkflowStageName,
  type WorkflowStageStatus,
} from "./workflow.js";
import { VoiceEngine, defaultVoiceProfiles, type VoiceProviderId } from "./voice.js";
import {
  createMeeting,
  endMeetingWithIntelligence,
  generateMeetingTurn,
  getMeeting,
  listMeetings,
  type MeetingLanguage,
  type MeetingType,
} from "./meetings.js";
import type { OfficeStore } from "./store.js";

export type ExtendedAppDeps = {
  store: OfficeStore;
  provider: AIProvider;
  cipher: TokenCipher;
  storage: StorageManager;
  social: SocialService;
  voiceEngine: VoiceEngine;
};

function asObj(val: unknown): Record<string, unknown> {
  return val && typeof val === "object" && !Array.isArray(val) ? (val as Record<string, unknown>) : {};
}

function asStr(val: unknown, fallback = ""): string {
  return typeof val === "string" ? val : fallback;
}

function asStrArr(val: unknown): string[] {
  return Array.isArray(val) ? val.filter((v): v is string => typeof v === "string").map((s) => s.trim()).filter(Boolean) : [];
}

function handleSocialError(res: Response, err: unknown) {
  if (err instanceof SocialIntegrationError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code });
    return;
  }
  res.status(500).json({ error: err instanceof Error ? err.message : "Social integration error." });
}

export function registerExtendedRoutes(app: Express, deps: ExtendedAppDeps) {
  const { store, provider, cipher, storage, social, voiceEngine } = deps;
  const db = store.db;
  const apiRateLimit = createRateLimiter({ windowMs: 60_000, maxRequests: 300, keyPrefix: "ext" });
  app.use("/api", apiRateLimit);

  // =========================================================
  // System Capabilities, Audit Logs & Security Status
  // =========================================================
  app.get("/api/system/capabilities", async (_req, res) => {
    const mediaTools = await detectMediaTools();
    res.json({
      mediaTools,
      tokenEncryption: cipher.status,
      aiConfigured: provider.isConfigured,
      aiProvider: provider.provider,
      aiModel: provider.model ?? null,
      socialPlatforms: social.getPlatformConfigs().map(({ clientId: _c, clientSecret: _s, ...pub }) => pub),
      voiceProviders: voiceEngine.getProviderStatuses(),
      rateLimiting: { enabled: true, maxRequestsPerMinute: 300 },
      uploadLimitsMb: {
        video: Math.round(UPLOAD_RULES.video.maxBytes / (1024 * 1024)),
        image: Math.round(UPLOAD_RULES.image.maxBytes / (1024 * 1024)),
        audio: Math.round(UPLOAD_RULES.audio.maxBytes / (1024 * 1024)),
        text: Math.round(UPLOAD_RULES.text.maxBytes / (1024 * 1024)),
      },
    });
  });

  app.get("/api/audit-logs", (req, res) => {
    const limit = typeof req.query.limit === "string" && /^\d+$/.test(req.query.limit)
      ? Math.min(200, Math.max(1, Number(req.query.limit)))
      : 60;
    const rows = db.prepare(`
      SELECT id, actor, action, resource_type AS resourceType, resource_id AS resourceId,
        details_json AS detailsJson, created_at AS createdAt
      FROM audit_logs ORDER BY created_at DESC LIMIT ?
    `).all(limit) as Array<Record<string, unknown>>;
    res.json(rows.map((r) => ({
      ...r,
      details: r.detailsJson ? JSON.parse(r.detailsJson as string) : null,
    })));
  });

  // =========================================================
  // 1. Social Media Account Center (Official OAuth 2.0)
  // =========================================================
  app.get("/api/social/platforms", (_req, res) => {
    res.json(social.getPlatformConfigs().map(({ clientId: _c, clientSecret: _s, ...pub }) => pub));
  });

  app.get("/api/social/accounts", (_req, res) => {
    res.json(social.listAccounts());
  });

  app.post("/api/social/oauth/:platform/start", (req, res) => {
    const platform = req.params.platform as SocialPlatform;
    if (!["youtube", "facebook", "instagram"].includes(platform)) {
      res.status(400).json({ error: "Unsupported platform." });
      return;
    }
    try {
      res.json(social.beginOAuth(platform));
    } catch (err) {
      handleSocialError(res, err);
    }
  });

  app.get("/api/social/oauth/:platform/callback", async (req, res) => {
    const platform = req.params.platform as SocialPlatform;
    const code = asStr(req.query.code);
    const state = asStr(req.query.state);
    const oauthError = asStr(req.query.error);
    if (oauthError) {
      res.status(400).json({ error: `Platform returned OAuth error: ${oauthError}` });
      return;
    }
    if (!code || !state) {
      res.status(400).json({ error: "Missing OAuth authorization code or state parameter." });
      return;
    }
    try {
      const accounts = await social.handleOAuthCallback(platform, code, state);
      store.events.emit("social", { platform, action: "connected", count: accounts.length });
      res.json({ connected: accounts.length, accounts });
    } catch (err) {
      handleSocialError(res, err);
    }
  });

  app.post("/api/social/accounts/:id/refresh", async (req, res) => {
    try {
      const account = await social.refreshAccountToken(req.params.id);
      store.events.emit("social", { action: "refreshed", accountId: account.id });
      res.json(account);
    } catch (err) {
      handleSocialError(res, err);
    }
  });

  app.post("/api/social/accounts/:id/disconnect", (req, res) => {
    try {
      const account = social.disconnectAccount(req.params.id);
      store.events.emit("social", { action: "disconnected", accountId: account.id });
      res.json(account);
    } catch (err) {
      handleSocialError(res, err);
    }
  });

  app.post("/api/social/accounts/:id/sync-analytics", async (req, res) => {
    try {
      const snapshots = await social.syncAccountAnalytics(req.params.id);
      res.json({ synced: snapshots.length, snapshots });
    } catch (err) {
      handleSocialError(res, err);
    }
  });

  // =========================================================
  // 9. Shared Content Workspace (Assets & Secure Uploads)
  // =========================================================
  app.get("/api/assets", (req, res) => {
    const type = asStr(req.query.type);
    const search = asStr(req.query.q).trim().toLowerCase();
    const rows = db.prepare(`
      SELECT id, asset_type AS assetType, title, description, mime_type AS mimeType,
        extension, size_bytes AS sizeBytes, sha256, original_filename AS originalFilename,
        parent_asset_id AS parentAssetId, version, metadata_json AS metadataJson,
        uploaded_by AS uploadedBy, created_at AS createdAt
      FROM content_assets ORDER BY created_at DESC LIMIT 300
    `).all() as Array<Record<string, unknown>>;
    const filtered = rows
      .filter((r) => !type || type === "all" || r.assetType === type)
      .filter((r) => !search || `${r.title} ${r.originalFilename} ${r.description}`.toLowerCase().includes(search))
      .map((r) => ({
        ...r,
        metadata: r.metadataJson ? JSON.parse(r.metadataJson as string) : null,
        downloadUrl: `/api/assets/${r.id}/file`,
      }));
    res.json(filtered);
  });

  app.post("/api/assets/upload-json", (req, res) => {
    const body = asObj(req.body);
    const filename = sanitizeFilename(asStr(body.filename, "asset.txt"));
    const title = asStr(body.title, filename).trim().slice(0, 160);
    const description = asStr(body.description).trim().slice(0, 2000);
    const assetType = asStr(body.assetType, "script");
    const allowedTypes = new Set([
      "original_video", "edited_video", "thumbnail", "script",
      "caption", "seo_metadata", "subtitle", "export", "image", "recording",
    ]);
    if (!allowedTypes.has(assetType)) {
      res.status(400).json({ error: "Invalid assetType." });
      return;
    }
    const base64Data = asStr(body.base64);
    const textContent = typeof body.text === "string" ? body.text : null;
    let buffer: Buffer;
    if (base64Data) {
      const stripped = base64Data.includes(",") ? base64Data.split(",")[1]! : base64Data;
      buffer = Buffer.from(stripped, "base64");
    } else if (textContent !== null) {
      buffer = Buffer.from(textContent, "utf8");
    } else {
      res.status(400).json({ error: "Provide either base64 or text content." });
      return;
    }
    const rule = assetType.includes("video")
      ? UPLOAD_RULES.video
      : assetType === "thumbnail" || assetType === "image"
        ? UPLOAD_RULES.image
        : assetType === "recording"
          ? UPLOAD_RULES.audio
          : UPLOAD_RULES.any;
    const validation = validateFileBuffer({ filename, buffer, rule });
    if (!validation.ok) {
      res.status(400).json({ error: validation.error });
      return;
    }
    const saved = storage.saveBuffer(buffer, validation.extension, assetType);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const parentAssetId = typeof body.parentAssetId === "string" ? body.parentAssetId : null;
    let version = 1;
    if (parentAssetId) {
      const parent = db.prepare("SELECT version FROM content_assets WHERE id = ?").get(parentAssetId) as { version: number } | undefined;
      if (parent) version = parent.version + 1;
    }
    db.prepare(`
      INSERT INTO content_assets (
        id, asset_type, title, description, mime_type, extension, size_bytes, sha256,
        storage_path, original_filename, parent_asset_id, version, metadata_json, uploaded_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, assetType, title, description, validation.mimeType, validation.extension,
      buffer.length, validation.sha256, saved.relativePath, validation.safeName,
      parentAssetId, version, JSON.stringify(body.metadata ?? {}), asStr(body.uploadedBy, "user"), now,
    );
    recordAudit(db, "user", "asset_uploaded", "content_asset", id, { assetType, sizeBytes: buffer.length, filename: validation.safeName });
    res.status(201).json({
      id,
      assetType,
      title,
      description,
      mimeType: validation.mimeType,
      extension: validation.extension,
      sizeBytes: buffer.length,
      sha256: validation.sha256,
      originalFilename: validation.safeName,
      parentAssetId,
      version,
      downloadUrl: `/api/assets/${id}/file`,
      createdAt: now,
    });
  });

  // Raw binary upload for large videos (up to 250 MB) without base64 bloat.
  app.post(
    "/api/assets/upload-binary",
    express.raw({ type: () => true, limit: `${Math.round(UPLOAD_RULES.video.maxBytes / (1024 * 1024))}mb` }),
    (req, res) => {
      const buffer = req.body;
      if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        res.status(400).json({ error: "Binary upload body is empty." });
        return;
      }
      const filename = sanitizeFilename(req.get("X-Filename") || "video.mp4");
      const assetType = asStr(req.get("X-Asset-Type"), "original_video");
      const title = (req.get("X-Title") || filename).trim().slice(0, 160);
      const rule = assetType.includes("video")
        ? UPLOAD_RULES.video
        : assetType === "thumbnail" || assetType === "image"
          ? UPLOAD_RULES.image
          : UPLOAD_RULES.any;
      const validation = validateFileBuffer({ filename, buffer, claimedMime: req.get("Content-Type"), rule });
      if (!validation.ok) {
        res.status(400).json({ error: validation.error });
        return;
      }
      const saved = storage.saveBuffer(buffer, validation.extension, assetType);
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO content_assets (
          id, asset_type, title, description, mime_type, extension, size_bytes, sha256,
          storage_path, original_filename, version, metadata_json, uploaded_by, created_at
        ) VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, ?, 1, '{}', 'user', ?)
      `).run(
        id, assetType, title, validation.mimeType, validation.extension,
        buffer.length, validation.sha256, saved.relativePath, validation.safeName, now,
      );
      recordAudit(db, "user", "asset_uploaded_binary", "content_asset", id, { assetType, sizeBytes: buffer.length, filename: validation.safeName });
      res.status(201).json({
        id,
        assetType,
        title,
        mimeType: validation.mimeType,
        extension: validation.extension,
        sizeBytes: buffer.length,
        sha256: validation.sha256,
        originalFilename: validation.safeName,
        version: 1,
        downloadUrl: `/api/assets/${id}/file`,
        createdAt: now,
      });
    },
  );

  app.get("/api/assets/:id/file", (req, res) => {
    const row = db.prepare("SELECT storage_path AS storagePath, mime_type AS mimeType, original_filename AS originalFilename FROM content_assets WHERE id = ?")
      .get(req.params.id) as { storagePath: string; mimeType: string; originalFilename: string } | undefined;
    if (!row) {
      res.status(404).json({ error: "Asset not found." });
      return;
    }
    const abs = storage.resolvePath(row.storagePath);
    if (!existsSync(abs)) {
      res.status(404).json({ error: "Stored file could not be located on disk." });
      return;
    }
    res.setHeader("Content-Type", row.mimeType);
    res.setHeader("Content-Disposition", `inline; filename="${sanitizeFilename(row.originalFilename)}"`);
    res.sendFile(abs);
  });

  app.delete("/api/assets/:id", (req, res) => {
    const row = db.prepare("SELECT id, asset_type AS assetType, storage_path AS storagePath FROM content_assets WHERE id = ?")
      .get(req.params.id) as { id: string; assetType: string; storagePath: string } | undefined;
    if (!row) {
      res.status(404).json({ error: "Asset not found." });
      return;
    }
    // Preserve originals referenced by video_projects.
    const usedAsOriginal = db.prepare("SELECT COUNT(*) AS c FROM video_projects WHERE original_asset_id = ?").get(row.id) as { c: number };
    if (usedAsOriginal.c > 0) {
      res.status(409).json({ error: "Original uploaded videos are preserved while linked to a Video Studio project." });
      return;
    }
    storage.remove(row.storagePath);
    db.prepare("DELETE FROM content_assets WHERE id = ?").run(row.id);
    recordAudit(db, "user", "asset_deleted", "content_asset", row.id, { assetType: row.assetType });
    res.json({ deleted: true, id: row.id });
  });

  // =========================================================
  // 2. Aarav — Social Media Strategist
  // =========================================================
  app.get("/api/strategy/plans", (_req, res) => {
    const rows = db.prepare("SELECT * FROM strategy_plans ORDER BY created_at DESC LIMIT 50").all() as Array<Record<string, unknown>>;
    res.json(rows.map((r) => ({
      id: r.id,
      title: r.title,
      horizon: r.horizon,
      platform: r.platform,
      goal: r.goal,
      reasoning: r.reasoning,
      items: JSON.parse((r.items_json as string) || "[]"),
      assignedTaskIds: JSON.parse((r.assigned_task_ids_json as string) || "[]"),
      createdBy: r.created_by,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })));
  });

  app.post("/api/strategy/plans", async (req, res) => {
    const body = asObj(req.body);
    const title = asStr(body.title).trim().slice(0, 160);
    const horizon = body.horizon === "monthly" ? "monthly" : "weekly";
    const platform = asStr(body.platform, "all");
    const goal = asStr(body.goal).trim().slice(0, 1000);
    const generateWithAi = Boolean(body.generateWithAi);
    if (!title) {
      res.status(400).json({ error: "Strategy plan title is required." });
      return;
    }
    let reasoning = asStr(body.reasoning).trim();
    let items = Array.isArray(body.items) ? body.items : [];

    if (generateWithAi) {
      if (!provider.isConfigured) {
        res.status(503).json({ error: "AI provider is required to generate strategy plans automatically.", code: "ai_not_configured" });
        return;
      }
      const connectedAccounts = social.listAccounts().filter((a) => a.status === "connected");
      const raw = await provider.complete(
        `You are Aarav, Social Media Strategist at Aquantix AI Office.
Create a ${horizon} content calendar for platform="${platform}".
Every single topic recommendation MUST include explicit "reasoning" based only on the supplied context and clearly label assumptions. Never fabricate search volumes, trends, or analytics.
Return ONLY JSON:
{"reasoning":"overall strategic rationale","items":[{"day":"Day 1 / Week 1","topic":"topic","format":"short|long|carousel|post","platform":"youtube|facebook|instagram","assignedTo":"siya|aditi|kabir|meera","reasoning":"why this topic & format fits","status":"planned"}]}`,
        JSON.stringify({ title, goal, connectedAccounts: connectedAccounts.map((a) => ({ platform: a.platform, name: a.accountName })) }),
        { json: true },
      );
      try {
        const parsed = JSON.parse(raw) as { reasoning?: string; items?: unknown[] };
        if (parsed.reasoning) reasoning = parsed.reasoning;
        if (Array.isArray(parsed.items)) items = parsed.items;
      } catch {
        reasoning = raw;
      }
    }

    if (!reasoning) reasoning = "Manual plan created by user. Add reasoning for each topic to keep strategy transparent.";
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO strategy_plans (id, title, horizon, platform, goal, reasoning, items_json, assigned_task_ids_json, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 'aarav', ?, ?)
    `).run(id, title, horizon, platform, goal, reasoning, JSON.stringify(items), now, now);
    recordAudit(db, "user", "strategy_plan_created", "strategy_plan", id, { horizon, platform, generated: generateWithAi });
    res.status(201).json({ id, title, horizon, platform, goal, reasoning, items, assignedTaskIds: [], createdBy: "aarav", createdAt: now, updatedAt: now });
  });

  app.post("/api/strategy/plans/:id/assign-tasks", (req, res) => {
    const plan = db.prepare("SELECT * FROM strategy_plans WHERE id = ?").get(req.params.id) as Record<string, unknown> | undefined;
    if (!plan) {
      res.status(404).json({ error: "Strategy plan not found." });
      return;
    }
    const items = JSON.parse((plan.items_json as string) || "[]") as Array<{
      topic?: string; format?: string; platform?: string; assignedTo?: string; reasoning?: string;
    }>;
    const allowed = new Set(["siya", "aditi", "kabir", "meera"]);
    const createdTasks = [];
    const existingIds = JSON.parse((plan.assigned_task_ids_json as string) || "[]") as string[];
    if (existingIds.length) {
      res.status(409).json({ error: "Tasks for this plan have already been assigned.", code: "already_assigned" });
      return;
    }
    for (const item of items.slice(0, 12)) {
      const target = item.assignedTo && allowed.has(item.assignedTo) ? item.assignedTo : "aditi";
      const task = store.createTask({
        employeeId: target,
        title: (item.topic || "Content task from Aarav's plan").slice(0, 160),
        description: `Platform: ${item.platform ?? plan.platform}\nFormat: ${item.format ?? "post"}\nReasoning: ${item.reasoning ?? "See strategy plan."}`,
        priority: "normal",
        executionMode: "manual",
      });
      createdTasks.push(task);
      existingIds.push(task.id);
    }
    db.prepare("UPDATE strategy_plans SET assigned_task_ids_json = ?, updated_at = ? WHERE id = ?")
      .run(JSON.stringify(existingIds), new Date().toISOString(), req.params.id);
    res.status(201).json({ created: createdTasks.length, tasks: createdTasks });
  });

  // =========================================================
  // 3. Siya — Video Studio (FFprobe & FFmpeg)
  // =========================================================
  app.get("/api/video/projects", (_req, res) => {
    const rows = db.prepare(`
      SELECT v.*, a.original_filename AS originalFilename, a.size_bytes AS originalSizeBytes,
        a.mime_type AS originalMimeType, e.size_bytes AS editedSizeBytes
      FROM video_projects v
      JOIN content_assets a ON a.id = v.original_asset_id
      LEFT JOIN content_assets e ON e.id = v.edited_asset_id
      ORDER BY v.updated_at DESC
    `).all() as Array<Record<string, unknown>>;
    res.json(rows.map(mapVideoProject));
  });

  app.post("/api/video/projects", (req, res) => {
    const body = asObj(req.body);
    const originalAssetId = asStr(body.originalAssetId);
    const asset = db.prepare("SELECT * FROM content_assets WHERE id = ?").get(originalAssetId) as Record<string, unknown> | undefined;
    if (!asset) {
      res.status(404).json({ error: "Source video asset not found in Content Library." });
      return;
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const title = asStr(body.title, String(asset.title)).slice(0, 160);
    db.prepare(`
      INSERT INTO video_projects (id, title, original_asset_id, edits_json, status, created_at, updated_at)
      VALUES (?, ?, ?, '[]', 'uploaded', ?, ?)
    `).run(id, title, originalAssetId, now, now);
    const row = db.prepare(`
      SELECT v.*, a.original_filename AS originalFilename, a.size_bytes AS originalSizeBytes, a.mime_type AS originalMimeType
      FROM video_projects v JOIN content_assets a ON a.id = v.original_asset_id WHERE v.id = ?
    `).get(id) as Record<string, unknown>;
    res.status(201).json(mapVideoProject(row));
  });

  app.post("/api/video/projects/:id/analyze", async (req, res) => {
    const proj = db.prepare(`
      SELECT v.*, a.storage_path AS storagePath
      FROM video_projects v JOIN content_assets a ON a.id = v.original_asset_id WHERE v.id = ?
    `).get(req.params.id) as { id: string; storagePath: string } | undefined;
    if (!proj) {
      res.status(404).json({ error: "Video project not found." });
      return;
    }
    try {
      const abs = storage.resolvePath(proj.storagePath);
      const { ffprobe, analysis } = await analyzeVideoFile(abs);
      let aiSuggestions: unknown = null;
      if (provider.isConfigured && Boolean(asObj(req.body).includeAiSuggestions)) {
        const raw = await provider.complete(
          `You are Siya, Video Creator & Editor. Based ONLY on these measured FFprobe/FFmpeg metrics, suggest hook/pacing/short-form improvements. Clearly note these are SUGGESTIONS, NOT edits performed. Return JSON: {"hookSuggestions":[],"storytellingTips":[],"shortFormPlan":"","longFormPlan":"","possiblePronunciationOrSubtitleChecks":[]}`,
          JSON.stringify(analysis),
          { json: true },
        );
        try { aiSuggestions = JSON.parse(raw); } catch { aiSuggestions = { notes: raw }; }
      }
      db.prepare(`
        UPDATE video_projects SET ffprobe_json = ?, analysis_json = ?,
          ai_suggestions_json = COALESCE(?, ai_suggestions_json), status = 'analyzed', updated_at = ?
        WHERE id = ?
      `).run(
        JSON.stringify(ffprobe),
        JSON.stringify(analysis),
        aiSuggestions ? JSON.stringify(aiSuggestions) : null,
        new Date().toISOString(),
        proj.id,
      );
      recordAudit(db, "user", "video_analyzed", "video_project", proj.id, { silences: analysis.silences.length, resolution: analysis.resolution });
      const updated = db.prepare(`
        SELECT v.*, a.original_filename AS originalFilename, a.size_bytes AS originalSizeBytes, a.mime_type AS originalMimeType
        FROM video_projects v JOIN content_assets a ON a.id = v.original_asset_id WHERE v.id = ?
      `).get(proj.id) as Record<string, unknown>;
      res.json(mapVideoProject(updated));
    } catch (err) {
      res.status(503).json({ error: err instanceof Error ? err.message : "Video analysis failed." });
    }
  });

  app.post("/api/video/projects/:id/extract-frame", async (req, res) => {
    const proj = db.prepare(`
      SELECT v.*, a.storage_path AS storagePath, a.title AS assetTitle
      FROM video_projects v JOIN content_assets a ON a.id = v.original_asset_id WHERE v.id = ?
    `).get(req.params.id) as { id: string; storagePath: string; assetTitle: string } | undefined;
    if (!proj) {
      res.status(404).json({ error: "Video project not found." });
      return;
    }
    const timestampSeconds = Math.max(0, Number(asObj(req.body).timestampSeconds ?? 0));
    try {
      const absInput = storage.resolvePath(proj.storagePath);
      const outDir = storage.resolvePath("thumbnail");
      const { mkdirSync } = await import("node:fs");
      mkdirSync(outDir, { recursive: true });
      const fileName = `${crypto.randomUUID()}.jpg`;
      const absOut = await extractVideoFrame(absInput, outDir, timestampSeconds, fileName);
      const buf = readFileSync(absOut);
      const assetId = crypto.randomUUID();
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO content_assets (
          id, asset_type, title, description, mime_type, extension, size_bytes, sha256,
          storage_path, original_filename, version, metadata_json, uploaded_by, created_at
        ) VALUES (?, 'image', ?, ?, 'image/jpeg', '.jpg', ?, ?, ?, ?, 1, ?, 'siya', ?)
      `).run(
        assetId,
        `Frame @ ${timestampSeconds}s — ${proj.assetTitle}`.slice(0, 160),
        `Extracted from video project ${proj.id} via FFmpeg.`,
        buf.length,
        createHash("sha256").update(buf).digest("hex"),
        `thumbnail/${fileName}`,
        `frame_${timestampSeconds}s.jpg`,
        JSON.stringify({ videoProjectId: proj.id, timestampSeconds }),
        now,
      );
      res.status(201).json({ assetId, timestampSeconds, downloadUrl: `/api/assets/${assetId}/file` });
    } catch (err) {
      res.status(503).json({ error: err instanceof Error ? err.message : "Frame extraction failed." });
    }
  });

  app.post("/api/video/projects/:id/export", async (req, res) => {
    const body = asObj(req.body);
    const proj = db.prepare(`
      SELECT v.*, a.storage_path AS storagePath, a.title AS assetTitle, a.id AS origId
      FROM video_projects v JOIN content_assets a ON a.id = v.original_asset_id WHERE v.id = ?
    `).get(req.params.id) as { id: string; storagePath: string; assetTitle: string; origId: string; edits_json: string } | undefined;
    if (!proj) {
      res.status(404).json({ error: "Video project not found." });
      return;
    }
    const trimStart = body.trimStart !== undefined ? Number(body.trimStart) : undefined;
    const trimEnd = body.trimEnd !== undefined ? Number(body.trimEnd) : undefined;
    const normalizeAudio = Boolean(body.normalizeAudio);
    const aspectPreset = ["original", "16:9", "9:16", "1:1"].includes(asStr(body.aspectPreset))
      ? asStr(body.aspectPreset) as "original" | "16:9" | "9:16" | "1:1"
      : "original";
    const subtitlesVtt = typeof body.subtitlesVtt === "string" ? body.subtitlesVtt : "";

    try {
      const { mkdirSync, writeFileSync } = await import("node:fs");
      const outDir = storage.resolvePath("edited_video");
      mkdirSync(outDir, { recursive: true });
      const fileName = `${crypto.randomUUID()}.mp4`;
      const absOut = `${outDir}/${fileName}`;
      let subPath: string | undefined;
      if (subtitlesVtt.trim()) {
        subPath = `${outDir}/${crypto.randomUUID()}.vtt`;
        writeFileSync(subPath, subtitlesVtt, "utf8");
      }
      const { appliedOperations } = await exportEditedVideo({
        inputAbsolutePath: storage.resolvePath(proj.storagePath),
        outputAbsolutePath: absOut,
        trimStart,
        trimEnd,
        normalizeAudio,
        aspectPreset,
        subtitlePath: subPath,
      });
      const stats = statSync(absOut);
      const buf = readFileSync(absOut);
      const editedAssetId = crypto.randomUUID();
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO content_assets (
          id, asset_type, title, description, mime_type, extension, size_bytes, sha256,
          storage_path, original_filename, parent_asset_id, version, metadata_json, uploaded_by, created_at
        ) VALUES (?, 'edited_video', ?, ?, 'video/mp4', '.mp4', ?, ?, ?, ?, ?, 2, ?, 'siya', ?)
      `).run(
        editedAssetId,
        `Edited — ${proj.assetTitle}`.slice(0, 160),
        `Exported via FFmpeg. Operations: ${appliedOperations.join(", ")}`,
        stats.size,
        createHash("sha256").update(buf).digest("hex"),
        `edited_video/${fileName}`,
        `edited_${sanitizeFilename(proj.assetTitle)}.mp4`,
        proj.origId,
        JSON.stringify({ appliedOperations, sourceVideoProjectId: proj.id }),
        now,
      );
      const prevEdits = JSON.parse(proj.edits_json || "[]") as unknown[];
      const nextEdits = [...prevEdits, { at: now, appliedOperations, assetId: editedAssetId, completed: true }];
      db.prepare(`
        UPDATE video_projects SET edited_asset_id = ?, edits_json = ?, subtitles_vtt = COALESCE(?, subtitles_vtt),
          status = 'exported', updated_at = ? WHERE id = ?
      `).run(editedAssetId, JSON.stringify(nextEdits), subtitlesVtt || null, now, proj.id);
      recordAudit(db, "user", "video_exported", "video_project", proj.id, { editedAssetId, appliedOperations });
      res.status(201).json({ editedAssetId, appliedOperations, downloadUrl: `/api/assets/${editedAssetId}/file` });
    } catch (err) {
      res.status(503).json({ error: err instanceof Error ? err.message : "FFmpeg video export failed." });
    }
  });

  // =========================================================
  // 4. Kabir — Thumbnail Studio
  // =========================================================
  app.get("/api/thumbnails/projects", (_req, res) => {
    const rows = db.prepare("SELECT * FROM thumbnail_projects ORDER BY updated_at DESC").all() as Array<Record<string, unknown>>;
    res.json(rows.map((r) => ({
      id: r.id,
      title: r.title,
      sourceAssetId: r.source_asset_id,
      videoProjectId: r.video_project_id,
      concepts: JSON.parse((r.concepts_json as string) || "[]"),
      design: JSON.parse((r.design_json as string) || "{}"),
      version: r.version,
      history: JSON.parse((r.history_json as string) || "[]"),
      exportedAssetId: r.exported_asset_id,
      exportedUrl: r.exported_asset_id ? `/api/assets/${r.exported_asset_id}/file` : null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })));
  });

  app.post("/api/thumbnails/projects", (req, res) => {
    const body = asObj(req.body);
    const title = asStr(body.title).trim().slice(0, 160);
    if (!title) {
      res.status(400).json({ error: "Thumbnail project title is required." });
      return;
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const design = asObj(body.design);
    db.prepare(`
      INSERT INTO thumbnail_projects (
        id, title, source_asset_id, video_project_id, concepts_json, design_json,
        version, history_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `).run(
      id, title,
      typeof body.sourceAssetId === "string" ? body.sourceAssetId : null,
      typeof body.videoProjectId === "string" ? body.videoProjectId : null,
      JSON.stringify(body.concepts ?? []),
      JSON.stringify(design),
      JSON.stringify([{ version: 1, at: now, note: "Initial design", design }]),
      now, now,
    );
    res.status(201).json({ id, title, version: 1, design, createdAt: now });
  });

  app.patch("/api/thumbnails/projects/:id", (req, res) => {
    const existing = db.prepare("SELECT * FROM thumbnail_projects WHERE id = ?").get(req.params.id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: "Thumbnail project not found." });
      return;
    }
    const body = asObj(req.body);
    const nextVersion = Number(existing.version) + 1;
    const now = new Date().toISOString();
    const design = body.design ? asObj(body.design) : JSON.parse(existing.design_json as string);
    const history = JSON.parse((existing.history_json as string) || "[]") as unknown[];
    history.push({ version: nextVersion, at: now, note: asStr(body.note, "Updated design"), design });
    db.prepare(`
      UPDATE thumbnail_projects SET
        title = COALESCE(?, title), design_json = ?, concepts_json = COALESCE(?, concepts_json),
        version = ?, history_json = ?, exported_asset_id = COALESCE(?, exported_asset_id), updated_at = ?
      WHERE id = ?
    `).run(
      typeof body.title === "string" ? body.title.slice(0, 160) : null,
      JSON.stringify(design),
      body.concepts ? JSON.stringify(body.concepts) : null,
      nextVersion,
      JSON.stringify(history.slice(-25)),
      typeof body.exportedAssetId === "string" ? body.exportedAssetId : null,
      now,
      req.params.id,
    );
    res.json({ id: req.params.id, version: nextVersion, design, history: history.slice(-25), updatedAt: now });
  });

  // =========================================================
  // 5. Meera — SEO Studio (Zero Fabricated Volumes)
  // =========================================================
  app.get("/api/seo/projects", (_req, res) => {
    const rows = db.prepare("SELECT * FROM seo_projects ORDER BY updated_at DESC").all() as Array<Record<string, unknown>>;
    res.json(rows.map((r) => ({
      id: r.id,
      title: r.title,
      topic: r.topic,
      targetPlatform: r.target_platform,
      language: r.language,
      titles: JSON.parse((r.titles_json as string) || "[]"),
      description: r.description,
      tags: JSON.parse((r.tags_json as string) || "[]"),
      hashtags: JSON.parse((r.hashtags_json as string) || "[]"),
      keywords: JSON.parse((r.keywords_json as string) || "[]"),
      searchIntent: r.search_intent,
      chapters: JSON.parse((r.chapters_json as string) || "[]"),
      transcriptText: r.transcript_text,
      transcriptAnalysis: r.transcript_analysis_json ? JSON.parse(r.transcript_analysis_json as string) : null,
      completeness: r.completeness_json ? JSON.parse(r.completeness_json as string) : null,
      score: r.score,
      scoreBreakdown: r.score_breakdown_json ? JSON.parse(r.score_breakdown_json as string) : [],
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })));
  });

  app.post("/api/seo/analyze", (req, res) => {
    const body = asObj(req.body);
    const title = asStr(body.title);
    const description = asStr(body.description);
    const tags = asStrArr(body.tags);
    const hashtags = asStrArr(body.hashtags);
    const chapters = Array.isArray(body.chapters) ? (body.chapters as Array<{ time: string; title: string }>) : [];
    const transcript = asStr(body.transcriptText);
    const evaluation = evaluateSeoMetadata({
      title,
      description,
      tags,
      hashtags,
      chapters,
      transcript,
      targetKeyword: asStr(body.targetKeyword),
    });
    const transcriptAnalysis = transcript.trim() ? analyzeTranscript(transcript) : null;
    res.json({ evaluation, transcriptAnalysis });
  });

  app.post("/api/seo/projects", async (req, res) => {
    const body = asObj(req.body);
    let title = asStr(body.title).trim();
    const topic = asStr(body.topic, title).trim();
    if (!topic) {
      res.status(400).json({ error: "Topic or title is required." });
      return;
    }
    if (!title) title = topic;
    const targetPlatform = asStr(body.targetPlatform, "youtube");
    const language = asStr(body.language, "en");
    let description = asStr(body.description);
    let tags = asStrArr(body.tags);
    let hashtags = asStrArr(body.hashtags);
    let titles = asStrArr(body.titles);
    let chapters = Array.isArray(body.chapters) ? (body.chapters as Array<{ time: string; title: string }>) : [];
    let searchIntent = asStr(body.searchIntent, "Not yet analyzed");
    const transcriptText = asStr(body.transcriptText);

    if (Boolean(body.generateWithAi)) {
      if (!provider.isConfigured) {
        res.status(503).json({ error: "AI provider is required for AI-generated SEO drafts.", code: "ai_not_configured" });
        return;
      }
      const raw = await provider.complete(
        `You are Meera, YouTube SEO Specialist. Generate transparent metadata suggestions for language="${language}". NEVER invent search volume, competition scores, or rankings. Return ONLY JSON:
{"titles":["variation 1","variation 2","variation 3"],"description":"rich description","tags":["tag1","tag2"],"hashtags":["#tag1"],"searchIntent":"informational|tutorial|review|entertainment","chapters":[{"time":"00:00","title":"Intro"}]}`,
        JSON.stringify({ topic, targetPlatform, transcriptPreview: transcriptText.slice(0, 1500) }),
        { json: true },
      );
      try {
        const p = JSON.parse(raw) as Record<string, unknown>;
        if (Array.isArray(p.titles)) titles = asStrArr(p.titles);
        if (typeof p.description === "string") description = p.description;
        if (Array.isArray(p.tags)) tags = asStrArr(p.tags);
        if (Array.isArray(p.hashtags)) hashtags = asStrArr(p.hashtags);
        if (typeof p.searchIntent === "string") searchIntent = p.searchIntent;
        if (Array.isArray(p.chapters)) chapters = p.chapters as Array<{ time: string; title: string }>;
        if (titles[0]) title = titles[0];
      } catch {
        description = description || raw;
      }
    }

    const evaluation = evaluateSeoMetadata({
      title,
      description,
      tags,
      hashtags,
      chapters,
      transcript: transcriptText,
      targetKeyword: asStr(body.targetKeyword),
    });
    const transcriptAnalysis = transcriptText.trim() ? analyzeTranscript(transcriptText) : null;
    const keywords = (transcriptAnalysis?.suggestedKeywords ?? tags.map((term) => ({
      term,
      occurrences: 1,
      searchVolume: null,
      rankingDifficulty: null,
      dataSource: "user_or_ai_suggestion",
    })));
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO seo_projects (
        id, title, topic, target_platform, language, titles_json, description, tags_json,
        hashtags_json, keywords_json, search_intent, chapters_json, transcript_text,
        transcript_analysis_json, completeness_json, score, score_breakdown_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, title.slice(0, 160), topic.slice(0, 500), targetPlatform, language,
      JSON.stringify(titles), description, JSON.stringify(tags), JSON.stringify(hashtags),
      JSON.stringify(keywords), searchIntent, JSON.stringify(chapters), transcriptText,
      transcriptAnalysis ? JSON.stringify(transcriptAnalysis) : null,
      JSON.stringify(evaluation.completeness), evaluation.score,
      JSON.stringify(evaluation.breakdown), now, now,
    );
    res.status(201).json({
      id, title, topic, targetPlatform, language, titles, description, tags, hashtags,
      keywords, searchIntent, chapters, transcriptText, transcriptAnalysis,
      completeness: evaluation.completeness, score: evaluation.score,
      scoreBreakdown: evaluation.breakdown, dataIntegrityNotice: evaluation.dataIntegrityNotice,
      createdAt: now, updatedAt: now,
    });
  });

  // =========================================================
  // 6. Rohan — Community Manager (Unified Inbox)
  // =========================================================
  app.get("/api/community/comments", (req, res) => {
    const status = asStr(req.query.status);
    const category = asStr(req.query.category);
    const search = asStr(req.query.q).trim().toLowerCase();
    const rows = db.prepare("SELECT * FROM community_comments ORDER BY fetched_at DESC LIMIT 300").all() as Array<Record<string, unknown>>;
    const items = rows
      .filter((r) => !status || status === "all" || r.status === status)
      .filter((r) => !category || category === "all" || r.category === category)
      .filter((r) => !search || `${r.text} ${r.author_name}`.toLowerCase().includes(search))
      .map((r) => ({
        id: r.id,
        socialAccountId: r.social_account_id,
        platform: r.platform,
        externalId: r.external_id,
        authorName: r.author_name,
        authorHandle: r.author_handle,
        text: r.text,
        language: r.language,
        category: r.category,
        sensitivity: r.sensitivity,
        requiresApproval: Boolean(r.requires_approval),
        status: r.status,
        draftReply: r.draft_reply,
        replyHistory: JSON.parse((r.reply_history_json as string) || "[]"),
        fetchedAt: r.fetched_at,
        updatedAt: r.updated_at,
      }));
    res.json(items);
  });

  app.post("/api/community/comments", (req, res) => {
    const body = asObj(req.body);
    const text = asStr(body.text).trim();
    const authorName = asStr(body.authorName, "Viewer").trim().slice(0, 120);
    const platform = ["youtube", "facebook", "instagram", "manual"].includes(asStr(body.platform))
      ? asStr(body.platform) : "manual";
    if (!text) {
      res.status(400).json({ error: "Comment text is required." });
      return;
    }
    const classification = classifyComment(text);
    const draftReply = suggestReplyTemplate(classification.category, classification.language);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const status = classification.requiresApproval ? "pending_approval" : "unanswered";
    db.prepare(`
      INSERT INTO community_comments (
        id, social_account_id, platform, external_id, author_name, author_handle, text,
        language, category, sensitivity, requires_approval, status, draft_reply,
        reply_history_json, fetched_at, updated_at
      ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)
    `).run(
      id, typeof body.socialAccountId === "string" ? body.socialAccountId : null,
      platform, authorName, asStr(body.authorHandle) || null, text.slice(0, 4000),
      classification.language, classification.category, classification.sensitivity,
      classification.requiresApproval ? 1 : 0, status, draftReply, now, now,
    );
    recordAudit(db, "rohan", "comment_classified", "community_comment", id, classification);
    res.status(201).json({ id, authorName, platform, text, ...classification, status, draftReply, replyHistory: [], fetchedAt: now });
  });

  app.post("/api/community/comments/:id/reply", async (req, res) => {
    const comment = db.prepare("SELECT * FROM community_comments WHERE id = ?").get(req.params.id) as Record<string, unknown> | undefined;
    if (!comment) {
      res.status(404).json({ error: "Comment not found." });
      return;
    }
    const body = asObj(req.body);
    const replyText = asStr(body.replyText).trim();
    const humanApproved = Boolean(body.humanApproved);
    if (!replyText) {
      res.status(400).json({ error: "Reply text is required." });
      return;
    }
    if (Boolean(comment.requires_approval) && !humanApproved) {
      res.status(403).json({
        error: "This comment is flagged as sensitive (complaint/financial/legal/harmful) and requires explicit human approval before replying.",
        code: "human_approval_required",
      });
      return;
    }
    const now = new Date().toISOString();
    const history = JSON.parse((comment.reply_history_json as string) || "[]") as unknown[];
    // Note: External API posting only executes when an external comment ID + connected account exist.
    const externalPosted = false;
    history.push({
      text: replyText,
      approvedByHuman: humanApproved,
      postedExternally: externalPosted,
      note: comment.platform === "manual" || !comment.external_id
        ? "Saved locally (no external platform comment ID linked)."
        : "Saved as approved reply draft; external API send requires connected account token with comment write scope.",
      at: now,
    });
    db.prepare(`
      UPDATE community_comments SET draft_reply = ?, status = 'drafted', reply_history_json = ?, updated_at = ?
      WHERE id = ?
    `).run(replyText, JSON.stringify(history), now, req.params.id);
    recordAudit(db, humanApproved ? "user" : "rohan", "comment_reply_saved", "community_comment", req.params.id, { humanApproved, externalPosted });
    res.json({ id: req.params.id, status: "drafted", externalPosted, replyHistory: history });
  });

  // =========================================================
  // 7. Kavya — Publishing Studio & Automation Policies
  // =========================================================
  app.get("/api/publishing/policies", (_req, res) => {
    const rows = db.prepare("SELECT id, name, description, enabled, updated_at AS updatedAt FROM automation_policies").all() as Array<Record<string, unknown>>;
    res.json(rows.map((r) => ({ ...r, enabled: Boolean(r.enabled) })));
  });

  app.patch("/api/publishing/policies/:id", (req, res) => {
    const enabled = Boolean(asObj(req.body).enabled);
    const result = db.prepare("UPDATE automation_policies SET enabled = ?, updated_at = ? WHERE id = ?")
      .run(enabled ? 1 : 0, new Date().toISOString(), req.params.id);
    if (result.changes === 0) {
      res.status(404).json({ error: "Policy not found." });
      return;
    }
    recordAudit(db, "user", "automation_policy_updated", "policy", req.params.id, { enabled });
    res.json({ id: req.params.id, enabled });
  });

  app.get("/api/publishing/jobs", (_req, res) => {
    const rows = db.prepare(`
      SELECT p.*, a.account_name AS accountName, a.status AS accountStatus,
        c.title AS assetTitle, c.mime_type AS assetMime
      FROM publishing_jobs p
      LEFT JOIN social_accounts a ON a.id = p.social_account_id
      LEFT JOIN content_assets c ON c.id = p.asset_id
      ORDER BY COALESCE(p.scheduled_at, p.created_at) DESC
    `).all() as Array<Record<string, unknown>>;
    res.json(rows.map((r) => ({
      id: r.id,
      socialAccountId: r.social_account_id,
      accountName: r.accountName,
      accountStatus: r.accountStatus,
      platform: r.platform,
      assetId: r.asset_id,
      assetTitle: r.assetTitle,
      thumbnailAssetId: r.thumbnail_asset_id,
      title: r.title,
      caption: r.caption,
      description: r.description,
      tags: JSON.parse((r.tags_json as string) || "[]"),
      scheduledAt: r.scheduled_at,
      status: r.status,
      validation: r.validation_json ? JSON.parse(r.validation_json as string) : null,
      approvalConfirmedAt: r.approval_confirmed_at,
      externalPostId: r.external_post_id,
      externalUrl: r.external_url,
      errorDetails: r.error_details,
      attemptCount: r.attempt_count,
      maxAttempts: r.max_attempts,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      publishedAt: r.published_at,
    })));
  });

  app.post("/api/publishing/jobs", (req, res) => {
    const body = asObj(req.body);
    const platform = asStr(body.platform) as SocialPlatform;
    if (!["youtube", "facebook", "instagram"].includes(platform)) {
      res.status(400).json({ error: "Select youtube, facebook, or instagram." });
      return;
    }
    const title = asStr(body.title).trim().slice(0, 255);
    if (!title) {
      res.status(400).json({ error: "Post title is required." });
      return;
    }
    const idempotencyKey = req.get("Idempotency-Key")?.trim() || null;
    const normalized = {
      platform,
      socialAccountId: typeof body.socialAccountId === "string" ? body.socialAccountId : null,
      assetId: typeof body.assetId === "string" ? body.assetId : null,
      thumbnailAssetId: typeof body.thumbnailAssetId === "string" ? body.thumbnailAssetId : null,
      title,
      caption: asStr(body.caption),
      description: asStr(body.description),
      tags: asStrArr(body.tags),
      scheduledAt: typeof body.scheduledAt === "string" && body.scheduledAt ? body.scheduledAt : null,
    };
    const requestHash = sha256Hex(JSON.stringify(normalized));
    if (idempotencyKey) {
      const existing = db.prepare("SELECT * FROM publishing_jobs WHERE idempotency_key = ?").get(idempotencyKey) as Record<string, unknown> | undefined;
      if (existing) {
        if (existing.request_hash !== requestHash) {
          res.status(409).json({ error: "Idempotency-Key was already used for a different publishing job." });
          return;
        }
        res.setHeader("Idempotent-Replay", "true");
        res.status(200).json(existing);
        return;
      }
    }

    const account = normalized.socialAccountId ? social.getAccount(normalized.socialAccountId) : null;
    const asset = normalized.assetId
      ? db.prepare("SELECT mime_type AS mimeType, size_bytes AS sizeBytes FROM content_assets WHERE id = ?").get(normalized.assetId) as { mimeType: string; sizeBytes: number } | undefined
      : undefined;
    const thumb = normalized.thumbnailAssetId
      ? db.prepare("SELECT mime_type AS mimeType, size_bytes AS sizeBytes FROM content_assets WHERE id = ?").get(normalized.thumbnailAssetId) as { mimeType: string; sizeBytes: number } | undefined
      : undefined;

    const validation = validatePublishingJob({
      platform,
      title,
      caption: normalized.caption,
      description: normalized.description,
      tags: normalized.tags,
      accountStatus: account?.status ?? null,
      assetMime: asset?.mimeType ?? null,
      assetSizeBytes: asset?.sizeBytes ?? null,
      thumbnailMime: thumb?.mimeType ?? null,
      thumbnailSizeBytes: thumb?.sizeBytes ?? null,
    });

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const status = normalized.scheduledAt ? "pending_approval" : "draft";
    db.prepare(`
      INSERT INTO publishing_jobs (
        id, social_account_id, platform, asset_id, thumbnail_asset_id, title, caption, description,
        tags_json, scheduled_at, status, validation_json, idempotency_key, request_hash, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, normalized.socialAccountId, platform, normalized.assetId, normalized.thumbnailAssetId,
      title, normalized.caption, normalized.description, JSON.stringify(normalized.tags),
      normalized.scheduledAt, status, JSON.stringify(validation), idempotencyKey, requestHash, now, now,
    );
    recordAudit(db, "user", "publishing_job_created", "publishing_job", id, { platform, status, ready: validation.ready });
    res.status(201).json({ id, ...normalized, status, validation, createdAt: now, updatedAt: now });
  });

  app.post("/api/publishing/jobs/:id/approve", (req, res) => {
    const job = db.prepare("SELECT * FROM publishing_jobs WHERE id = ?").get(req.params.id) as Record<string, unknown> | undefined;
    if (!job) {
      res.status(404).json({ error: "Publishing job not found." });
      return;
    }
    const confirmed = Boolean(asObj(req.body).confirmed);
    if (!confirmed) {
      res.status(400).json({ error: "Explicit user confirmation is required before approving external publishing." });
      return;
    }
    if (job.status !== "draft" && job.status !== "pending_approval") {
      res.status(409).json({ error: `A job in "${job.status}" state cannot be approved.` });
      return;
    }
    const now = new Date().toISOString();
    const nextStatus = job.scheduled_at ? "scheduled" : "approved";
    db.prepare(`
      UPDATE publishing_jobs SET status = ?, approval_confirmed_at = ?, updated_at = ? WHERE id = ?
    `).run(nextStatus, now, now, req.params.id);
    recordAudit(db, "user", "publishing_job_approved", "publishing_job", req.params.id, { nextStatus });
    res.json({ id: req.params.id, status: nextStatus, approvalConfirmedAt: now });
  });

  app.post("/api/publishing/jobs/:id/execute", (req, res) => {
    const job = db.prepare("SELECT * FROM publishing_jobs WHERE id = ?").get(req.params.id) as Record<string, unknown> | undefined;
    if (!job) {
      res.status(404).json({ error: "Publishing job not found." });
      return;
    }
    if (!job.approval_confirmed_at) {
      res.status(403).json({ error: "Cannot publish before user confirmation is recorded.", code: "confirmation_required" });
      return;
    }
    const accountId = job.social_account_id as string | null;
    const account = accountId ? social.getAccount(accountId) : null;
    const now = new Date().toISOString();
    if (!account || account.status !== "connected") {
      const msg = "External publishing blocked: no connected, authorized OAuth account for this job. No mock publish performed.";
      db.prepare(`
        UPDATE publishing_jobs SET status = 'failed', error_details = ?, attempt_count = attempt_count + 1, updated_at = ?
        WHERE id = ?
      `).run(msg, now, req.params.id);
      recordAudit(db, "kavya", "publishing_failed_no_account", "publishing_job", req.params.id, { error: msg });
      res.status(503).json({ error: msg, code: "account_not_connected" });
      return;
    }
    const msg = `Platform API upload requires real live credentials and verified HTTPS media hosting for ${job.platform}.`;
    db.prepare(`
      UPDATE publishing_jobs SET status = 'failed', error_details = ?, attempt_count = attempt_count + 1, updated_at = ?
      WHERE id = ?
    `).run(msg, now, req.params.id);
    res.status(501).json({ error: msg, code: "live_publish_not_verified" });
  });

  app.post("/api/publishing/jobs/:id/retry", (req, res) => {
    const now = new Date().toISOString();
    const result = db.prepare(`
      UPDATE publishing_jobs SET status = 'approved', error_details = NULL, updated_at = ?
      WHERE id = ? AND status = 'failed' AND attempt_count < max_attempts
    `).run(now, req.params.id);
    if (result.changes === 0) {
      res.status(409).json({ error: "Only failed publishing jobs with attempts remaining can be queued for retry." });
      return;
    }
    recordAudit(db, "user", "publishing_job_retry", "publishing_job", req.params.id);
    res.json({ id: req.params.id, status: "approved" });
  });

  // =========================================================
  // 8. Central 10-Stage Content Approval Workflow
  // =========================================================
  app.get("/api/workflows/stages", (_req, res) => res.json(WORKFLOW_STAGES));

  app.get("/api/workflows", (_req, res) => {
    res.json({
      items: listWorkflowItems(db),
      delays: detectPipelineDelays(db),
    });
  });

  app.post("/api/workflows", (req, res) => {
    const body = asObj(req.body);
    const title = asStr(body.title).trim().slice(0, 160);
    if (!title) {
      res.status(400).json({ error: "Workflow item title is required." });
      return;
    }
    const item = createWorkflowItem(db, {
      title,
      description: asStr(body.description).trim().slice(0, 2000),
      priority: asStr(body.priority, "normal"),
      platform: asStr(body.platform, "youtube"),
      dueAt: typeof body.dueAt === "string" && body.dueAt ? body.dueAt : null,
    });
    store.events.emit("workflow", item);
    res.status(201).json(item);
  });

  app.patch("/api/workflows/:id/stages/:stage", (req, res) => {
    const stage = req.params.stage as WorkflowStageName;
    if (!WORKFLOW_STAGES.some((s) => s.stage === stage)) {
      res.status(400).json({ error: "Unknown workflow stage." });
      return;
    }
    const body = asObj(req.body);
    const status = body.status as WorkflowStageStatus | undefined;
    const validStatuses = new Set(["not_started", "in_progress", "revision_requested", "approved", "blocked", "skipped"]);
    if (status && !validStatuses.has(status)) {
      res.status(400).json({ error: "Invalid stage status." });
      return;
    }
    const updated = updateWorkflowStage(db, req.params.id, stage, {
      status,
      outputSummary: typeof body.outputSummary === "string" ? body.outputSummary.slice(0, 4000) : undefined,
      assetId: body.assetId === null ? null : typeof body.assetId === "string" ? body.assetId : undefined,
      revisionNote: body.revisionNote === null ? null : typeof body.revisionNote === "string" ? body.revisionNote.slice(0, 1000) : undefined,
      employeeId: typeof body.employeeId === "string" && employees.some((e) => e.id === body.employeeId) ? body.employeeId : undefined,
      approvedBy: asStr(body.approvedBy, "user"),
      dueAt: body.dueAt === null ? null : typeof body.dueAt === "string" ? body.dueAt : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: "Workflow or stage not found." });
      return;
    }
    store.events.emit("workflow", updated);
    res.json(updated);
  });

  // =========================================================
  // 10. Unified Analytics Foundation (Honest Unavailable Data)
  // =========================================================
  app.get("/api/analytics/overview", (_req, res) => {
    const accounts = social.listAccounts();
    const metricsList = [
      { key: "views", label: "Views", unit: "count" },
      { key: "impressions", label: "Impressions", unit: "count" },
      { key: "reach", label: "Reach", unit: "count" },
      { key: "engagement", label: "Engagement", unit: "count" },
      { key: "watch_time_seconds", label: "Watch time", unit: "seconds" },
      { key: "ctr", label: "Click-through rate", unit: "percent" },
      { key: "audience_growth", label: "Audience growth", unit: "followers" },
    ];
    const metrics = metricsList.map((m) => {
      const latest = db.prepare(`
        SELECT s.value, s.availability, s.source_note AS sourceNote, s.platform, s.fetched_at AS fetchedAt
        FROM analytics_snapshots s
        WHERE s.metric_name = ? AND s.availability = 'available' AND s.value IS NOT NULL
        ORDER BY s.fetched_at DESC LIMIT 10
      `).all(m.key) as Array<{ value: number; availability: string; sourceNote: string; platform: string; fetchedAt: string }>;
      if (latest.length === 0) {
        return {
          ...m,
          value: null,
          availability: accounts.some((a) => a.status === "connected") ? "unavailable_by_api" : "not_connected",
          sourceNote: accounts.some((a) => a.status === "connected")
            ? "No verified API snapshot recorded for this metric yet."
            : "Connect an authorized social account to retrieve live API metrics. Unavailable metrics are never shown as zero.",
          byPlatform: [],
        };
      }
      const total = latest.reduce((sum, r) => sum + Number(r.value), 0);
      return {
        ...m,
        value: total,
        availability: "available",
        sourceNote: `Computed from ${latest.length} synced API snapshot(s).`,
        byPlatform: latest,
      };
    });

    const pubCounts = db.prepare(`
      SELECT
        COUNT(*) AS total,
        SUM(status = 'published') AS published,
        SUM(status = 'scheduled') AS scheduled,
        SUM(status = 'failed') AS failed,
        SUM(status = 'draft') AS drafts
      FROM publishing_jobs
    `).get() as Record<string, number | null>;

    res.json({
      connectedAccounts: accounts.filter((a) => a.status === "connected").length,
      metrics,
      publishingPerformance: {
        total: Number(pubCounts.total ?? 0),
        published: Number(pubCounts.published ?? 0),
        scheduled: Number(pubCounts.scheduled ?? 0),
        failed: Number(pubCounts.failed ?? 0),
        drafts: Number(pubCounts.drafts ?? 0),
      },
      dataIntegrityNotice: "Metrics reflect verified API snapshots only. Unavailable metrics are returned as null, never fabricated or zero-filled.",
    });
  });

  // =========================================================
  // Milestone 4: Voice Engine & Settings
  // =========================================================
  app.get("/api/voice/status", (_req, res) => {
    res.json({
      providers: voiceEngine.getProviderStatuses(),
      profiles: employees.map((emp) => {
        const saved = db.prepare("SELECT * FROM voice_settings WHERE scope_id = ?").get(emp.id) as Record<string, unknown> | undefined;
        const def = voiceEngine.getProfile(emp.id);
        return {
          employeeId: emp.id,
          name: emp.name,
          role: emp.role,
          provider: saved ? saved.provider : def.provider,
          voiceId: saved ? saved.voice_id : def.voiceId,
          gender: saved ? saved.gender : def.gender,
          language: saved ? saved.language : def.language,
          speed: saved ? Number(saved.speed) : def.speed,
          pitch: saved ? Number(saved.pitch) : def.pitch,
          volume: saved ? Number(saved.volume) : def.volume,
          description: def.description,
        };
      }),
    });
  });

  app.put("/api/voice/settings/:scopeId", (req, res) => {
    const scopeId = req.params.scopeId;
    if (scopeId !== "global" && !employees.some((e) => e.id === scopeId)) {
      res.status(400).json({ error: "Unknown voice profile scope." });
      return;
    }
    const body = asObj(req.body);
    const providerId = ["openai", "elevenlabs", "browser"].includes(asStr(body.provider))
      ? asStr(body.provider) as VoiceProviderId
      : "browser";
    const gender = body.gender === "male" ? "male" : "female";
    const language = ["en", "hi", "hinglish"].includes(asStr(body.language)) ? asStr(body.language) : "hinglish";
    const speed = Math.max(0.5, Math.min(2.0, Number(body.speed ?? 1.0)));
    const pitch = Math.max(0.5, Math.min(2.0, Number(body.pitch ?? 1.0)));
    const volume = Math.max(0, Math.min(1.0, Number(body.volume ?? 1.0)));
    const voiceId = asStr(body.voiceId, defaultVoiceProfiles[scopeId]?.voiceId ?? "nova").slice(0, 80);
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO voice_settings (scope_id, provider, voice_id, gender, language, speed, pitch, volume, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(scope_id) DO UPDATE SET
        provider = excluded.provider, voice_id = excluded.voice_id, gender = excluded.gender,
        language = excluded.language, speed = excluded.speed, pitch = excluded.pitch,
        volume = excluded.volume, updated_at = excluded.updated_at
    `).run(scopeId, providerId, voiceId, gender, language, speed, pitch, volume, now);
    res.json({ scopeId, provider: providerId, voiceId, gender, language, speed, pitch, volume, updatedAt: now });
  });

  app.post("/api/voice/synthesize", async (req, res) => {
    const body = asObj(req.body);
    const text = asStr(body.text).trim();
    if (!text) {
      res.status(400).json({ error: "Text is required for speech synthesis." });
      return;
    }
    const employeeId = asStr(body.employeeId, "ananya");
    const def = voiceEngine.getProfile(employeeId);
    try {
      const result = await voiceEngine.synthesize({
        text,
        provider: ["openai", "elevenlabs", "browser"].includes(asStr(body.provider)) ? asStr(body.provider) as VoiceProviderId : def.provider,
        voiceId: asStr(body.voiceId, def.voiceId),
        gender: body.gender === "male" || body.gender === "female" ? body.gender : def.gender,
        speed: Number(body.speed ?? def.speed),
        language: ["en", "hi", "hinglish"].includes(asStr(body.language)) ? asStr(body.language) as MeetingLanguage : def.language,
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : "Voice synthesis failed." });
    }
  });

  // =========================================================
  // Milestone 4: Live AI Meeting Room & Intelligence
  // =========================================================
  app.get("/api/meetings", (_req, res) => {
    res.json(listMeetings(db));
  });

  app.get("/api/meetings/:id", (req, res) => {
    const meeting = getMeeting(db, req.params.id);
    if (!meeting) {
      res.status(404).json({ error: "Meeting not found." });
      return;
    }
    res.json(meeting);
  });

  app.post("/api/meetings", (req, res) => {
    const body = asObj(req.body);
    const meetingType = ["one_on_one", "group", "morning", "evening", "custom"].includes(asStr(body.meetingType))
      ? asStr(body.meetingType) as MeetingType
      : "group";
    const language = ["en", "hi", "hinglish"].includes(asStr(body.language))
      ? asStr(body.language) as MeetingLanguage
      : "hinglish";
    const title = asStr(body.title, `${meetingType.replace("_", " ")} meeting`).trim();
    const participantIds = asStrArr(body.participantIds);
    const meeting = createMeeting(db, {
      title,
      topic: asStr(body.topic),
      meetingType,
      participantIds: participantIds.length ? participantIds : ["ananya"],
      language,
      recordingConsent: Boolean(body.recordingConsent),
    });
    store.events.emit("meeting", { id: meeting.id, status: meeting.status });
    res.status(201).json(meeting);
  });

  app.post("/api/meetings/:id/messages", async (req, res) => {
    const body = asObj(req.body);
    const message = asStr(body.message).trim();
    if (!message || message.length > 4000) {
      res.status(400).json({ error: "Message must be between 1 and 4000 characters." });
      return;
    }
    if (!provider.isConfigured) {
      res.status(503).json({
        error: "Live meeting responses require a configured AI provider (AI_API_KEY, AI_MODEL). No fabricated response returned.",
        code: "ai_not_configured",
      });
      return;
    }
    try {
      const turn = await generateMeetingTurn({
        store,
        provider,
        voiceEngine,
        meetingId: req.params.id,
        userMessage: message,
        preferredSpeakerId: typeof body.speakerId === "string" ? body.speakerId : undefined,
        language: ["en", "hi", "hinglish"].includes(asStr(body.language)) ? asStr(body.language) as MeetingLanguage : undefined,
      });
      store.events.emit("meeting-message", { meetingId: req.params.id, message: turn.replyMessage });
      res.status(201).json(turn);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Could not process meeting message." });
    }
  });

  app.post("/api/meetings/:id/end", async (req, res) => {
    try {
      const ended = await endMeetingWithIntelligence(store, provider, req.params.id);
      store.events.emit("meeting", { id: ended.id, status: ended.status });
      res.json(ended);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : "Could not end meeting." });
    }
  });

  app.post("/api/meetings/:id/action-items/:itemId/approve", (req, res) => {
    const meeting = getMeeting(db, req.params.id);
    if (!meeting) {
      res.status(404).json({ error: "Meeting not found." });
      return;
    }
    const items = [...meeting.actionItems];
    const target = items.find((i) => i.id === req.params.itemId);
    if (!target) {
      res.status(404).json({ error: "Action item not found." });
      return;
    }
    if (target.approved && target.taskId) {
      res.json({ actionItem: target, taskId: target.taskId });
      return;
    }
    const body = asObj(req.body);
    const title = asStr(body.title, target.title).trim().slice(0, 160);
    const description = asStr(body.description, target.description).trim().slice(0, 2000);
    const employeeId = asStr(body.employeeId, target.employeeId);
    const validEmp = employees.some((e) => e.id === employeeId) ? employeeId : "ananya";
    const task = store.createTask({
      employeeId: validEmp,
      title,
      description: `${description}${target.deadline ? `\nDeadline: ${target.deadline}` : ""}\nSource: Meeting "${meeting.title}"`,
      priority: "normal",
      executionMode: "manual",
    });
    target.title = title;
    target.description = description;
    target.employeeId = validEmp;
    target.approved = true;
    target.taskId = task.id;
    db.prepare("UPDATE meetings SET action_items_json = ? WHERE id = ?").run(JSON.stringify(items), meeting.id);
    recordAudit(db, "user", "meeting_action_item_approved", "meeting", meeting.id, { taskId: task.id, employeeId: validEmp });
    res.status(201).json({ actionItem: target, task });
  });
}

function mapVideoProject(r: Record<string, unknown>) {
  return {
    id: r.id,
    title: r.title,
    originalAssetId: r.original_asset_id,
    originalFilename: r.originalFilename,
    originalSizeBytes: r.originalSizeBytes,
    originalMimeType: r.originalMimeType,
    originalUrl: `/api/assets/${r.original_asset_id}/file`,
    editedAssetId: r.edited_asset_id,
    editedSizeBytes: r.editedSizeBytes ?? null,
    editedUrl: r.edited_asset_id ? `/api/assets/${r.edited_asset_id}/file` : null,
    ffprobe: r.ffprobe_json ? JSON.parse(r.ffprobe_json as string) : null,
    analysis: r.analysis_json ? JSON.parse(r.analysis_json as string) : null,
    aiSuggestions: r.ai_suggestions_json ? JSON.parse(r.ai_suggestions_json as string) : null,
    edits: JSON.parse((r.edits_json as string) || "[]"),
    subtitlesVtt: r.subtitles_vtt,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}
