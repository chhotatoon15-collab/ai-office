import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { createApp } from "../src/app.js";
import { classifyComment } from "../src/community.js";
import { detectMediaTools } from "../src/media.js";
import { evaluateSeoMetadata, analyzeTranscript } from "../src/seo.js";
import { StorageManager, TokenCipher, UPLOAD_RULES, validateFileBuffer } from "../src/security.js";
import { SocialService } from "../src/social.js";
import { OfficeStore } from "../src/store.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Security: encryption & upload validation", () => {
  it("encrypts and decrypts OAuth tokens with AES-256-GCM and rejects tampering", () => {
    const cipher = new TokenCipher("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
    assert.equal(cipher.status, "configured");
    const enc = cipher.encrypt("super-secret-oauth-token");
    assert.ok(!enc.includes("super-secret"));
    assert.equal(cipher.decrypt(enc), "super-secret-oauth-token");

    const parts = enc.split(":");
    parts[3] = parts[3]!.slice(0, -1) + (parts[3]!.endsWith("A") ? "B" : "A");
    assert.throws(() => cipher.decrypt(parts.join(":")));
  });

  it("validates upload magic bytes and blocks spoofed extensions", () => {
    const fakeMp4 = Buffer.from("MZ-NOT-A-REAL-VIDEO-FILE-CONTENT");
    const blocked = validateFileBuffer({ filename: "evil.mp4", buffer: fakeMp4, rule: UPLOAD_RULES.video });
    assert.equal(blocked.ok, false);

    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const allowed = validateFileBuffer({ filename: "../thumb.png", buffer: pngHeader, rule: UPLOAD_RULES.image });
    assert.equal(allowed.ok, true);
    if (allowed.ok) {
      assert.equal(allowed.safeName, "thumb.png");
      assert.equal(allowed.mimeType, "image/png");
    }
  });
});

describe("Social OAuth 2.0 Account Center", () => {
  it("completes YouTube PKCE OAuth flow (test mock fetch), stores encrypted tokens, refreshes, syncs honest metrics, and disconnects", async () => {
    const store = new OfficeStore(":memory:");
    const cipher = new TokenCipher("abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789");
    const social = new SocialService({
      db: store.db,
      cipher,
      env: {
        YOUTUBE_CLIENT_ID: "yt-client-id",
        YOUTUBE_CLIENT_SECRET: "yt-client-secret",
        YOUTUBE_REDIRECT_URI: "http://127.0.0.1:4100/api/social/oauth/youtube/callback",
      },
      fetcher: async (input) => {
        const url = String(input);
        if (url.includes("oauth2.googleapis.com/token")) {
          return new Response(JSON.stringify({
            access_token: "yt-access-1",
            refresh_token: "yt-refresh-1",
            expires_in: 3600,
            scope: "https://www.googleapis.com/auth/youtube.readonly",
          }), { status: 200 });
        }
        if (url.includes("channels?part=snippet,statistics&mine=true")) {
          return new Response(JSON.stringify({
            items: [{ id: "UC_TEST_1", snippet: { title: "Aquantix Demo Channel", customUrl: "@aquantixdemo" } }],
          }), { status: 200 });
        }
        if (url.includes("channels?part=statistics&id=UC_TEST_1")) {
          return new Response(JSON.stringify({
            items: [{ statistics: { viewCount: "12345", subscriberCount: "678" } }],
          }), { status: 200 });
        }
        return new Response("not found", { status: 404 });
      },
    });

    try {
      const start = social.beginOAuth("youtube");
      assert.ok(start.authorizationUrl.includes("code_challenge_method=S256"));
      const connected = await social.handleOAuthCallback("youtube", "auth-code-123", start.state);
      assert.equal(connected.length, 1);
      assert.equal(connected[0]!.accountName, "Aquantix Demo Channel");
      assert.equal(connected[0]!.status, "connected");

      // Verify plaintext token is NOT stored in SQLite
      const rawRow = store.db.prepare("SELECT access_token_enc FROM social_accounts WHERE id = ?").get(connected[0]!.id) as { access_token_enc: string };
      assert.ok(!rawRow.access_token_enc.includes("yt-access-1"));
      assert.ok(rawRow.access_token_enc.startsWith("v1:"));

      // Sync real metrics (unavailable metrics stay null!)
      const metrics = await social.syncAccountAnalytics(connected[0]!.id);
      const views = metrics.find((m) => m.metricName === "views");
      const ctr = metrics.find((m) => m.metricName === "ctr");
      assert.equal(views?.value, 12345);
      assert.equal(ctr?.value, null);
      assert.equal(ctr?.availability, "unavailable_by_api");

      // Disconnect removes encrypted tokens
      const disconnected = social.disconnectAccount(connected[0]!.id);
      assert.equal(disconnected.status, "disconnected");
      const afterDisconnect = store.db.prepare("SELECT access_token_enc FROM social_accounts WHERE id = ?").get(connected[0]!.id) as { access_token_enc: string | null };
      assert.equal(afterDisconnect.access_token_enc, null);
    } finally {
      store.close();
    }
  });
});

describe("Real FFprobe & FFmpeg Video Studio pipeline", () => {
  it("uploads, analyzes with FFprobe/FFmpeg, extracts frame, exports edited MP4, and preserves original", async () => {
    const tools = await detectMediaTools(true);
    if (!tools.ffmpegAvailable || !tools.ffprobeAvailable) {
      return; // Skip only if host lacks ffmpeg binaries
    }
    const dir = makeTempDir("aquantix-video-");
    const sampleMp4 = join(dir, "sample.mp4");
    execFileSync("ffmpeg", [
      "-y", "-f", "lavfi", "-i", "testsrc=duration=2:size=320x240:rate=15",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", sampleMp4,
    ], { stdio: "ignore" });

    const store = new OfficeStore(":memory:");
    const storage = new StorageManager(join(dir, "storage"));
    const app = createApp({ store, storage });
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((r) => server.once("listening", r));
    const addr = server.address();
    assert.ok(addr && typeof addr !== "string");
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const videoBuf = readFileSync(sampleMp4);
      const uploadRes = await fetch(`${base}/api/assets/upload-binary`, {
        method: "POST",
        headers: { "Content-Type": "video/mp4", "X-Filename": "sample.mp4", "X-Asset-Type": "original_video" },
        body: videoBuf,
      });
      assert.equal(uploadRes.status, 201);
      const asset = await uploadRes.json() as { id: string };

      const projRes = await fetch(`${base}/api/video/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ originalAssetId: asset.id, title: "Test Video" }),
      });
      assert.equal(projRes.status, 201);
      const proj = await projRes.json() as { id: string };

      // Original linked video cannot be deleted
      const delOrig = await fetch(`${base}/api/assets/${asset.id}`, { method: "DELETE" });
      assert.equal(delOrig.status, 409);

      // Real FFprobe + FFmpeg analysis
      const analyzeRes = await fetch(`${base}/api/video/projects/${proj.id}/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      assert.equal(analyzeRes.status, 200);
      const analyzed = await analyzeRes.json() as { analysis: { resolution: string; durationSeconds: number } };
      assert.equal(analyzed.analysis.resolution, "320x240");
      assert.ok(analyzed.analysis.durationSeconds >= 1.5);

      // Real frame extraction
      const frameRes = await fetch(`${base}/api/video/projects/${proj.id}/extract-frame`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timestampSeconds: 0.5 }),
      });
      assert.equal(frameRes.status, 201);

      // Real FFmpeg export
      const exportRes = await fetch(`${base}/api/video/projects/${proj.id}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trimStart: 0, trimEnd: 1, normalizeAudio: true, aspectPreset: "16:9" }),
      });
      assert.equal(exportRes.status, 201);
      const exported = await exportRes.json() as { editedAssetId: string; appliedOperations: string[] };
      assert.ok(exported.appliedOperations.includes("audio_loudnorm:-16LUFS"));
      assert.notEqual(exported.editedAssetId, asset.id);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      store.close();
    }
  });
});

describe("SEO, Community, Workflow, Publishing & Analytics", () => {
  it("scores SEO transparently without fabricating search volumes", () => {
    const evalRes = evaluateSeoMetadata({
      title: "Complete YouTube SEO Tutorial for Beginners in Hindi",
      description: "A practical, transparent walkthrough covering titles, descriptions, tags, hashtags, chapters, and subtitles with zero fabricated search volume claims or fake keyword rankings. Follow every checklist step carefully.",
      tags: ["youtube seo", "seo tutorial", "video metadata", "hindi youtube", "creator guide"],
      hashtags: ["#YouTubeSEO", "#CreatorTips"],
      chapters: [{ time: "00:00", title: "Intro" }, { time: "01:00", title: "Titles" }, { time: "02:30", title: "Tags" }],
      transcript: "youtube seo tutorial youtube seo tutorial ".repeat(20),
      targetKeyword: "youtube seo",
    });
    assert.equal(evalRes.score, 100);
    const ta = analyzeTranscript("youtube seo tutorial is basically um great for youtube seo");
    assert.equal(ta.suggestedKeywords[0]?.searchVolume, null);
    assert.equal(ta.suggestedKeywords[0]?.dataSource, "transcript_frequency_only");
    assert.ok(ta.fillerWords.length >= 1);
  });

  it("classifies Hindi/English/Hinglish comments and gates sensitive messages for human approval", () => {
    const appr = classifyComment("Bahut accha video hai bhai, shukriya!");
    assert.equal(appr.category, "appreciation");
    assert.equal(appr.language, "hinglish");
    assert.equal(appr.requiresApproval, false);

    const financial = classifyComment("Where is my refund? You cheated my UPI payment!");
    assert.equal(financial.sensitivity, "financial");
    assert.equal(financial.requiresApproval, true);

    const legal = classifyComment("I will send a legal notice through my lawyer.");
    assert.equal(legal.sensitivity, "legal");
    assert.equal(legal.requiresApproval, true);

    const hindi = classifyComment("यह वीडियो कैसे बनाया?");
    assert.equal(hindi.language, "hi");
    assert.equal(hindi.category, "question");
  });

  it("tracks 10-stage workflow, blocks unapproved publishing, and keeps unavailable analytics null", async () => {
    const store = new OfficeStore(":memory:");
    const app = createApp({ store });
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((r) => server.once("listening", r));
    const addr = server.address();
    assert.ok(addr && typeof addr !== "string");
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      // 10-stage workflow
      const wfRes = await fetch(`${base}/api/workflows`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Launch Reel", platform: "instagram" }),
      });
      assert.equal(wfRes.status, 201);
      const wf = await wfRes.json() as { id: string; stages: Array<{ stage: string }> };
      assert.equal(wf.stages.length, 10);

      const revRes = await fetch(`${base}/api/workflows/${wf.id}/stages/script`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "revision_requested", revisionNote: "Tighten opening hook" }),
      });
      assert.equal(revRes.status, 200);
      const listed = await fetch(`${base}/api/workflows`).then((r) => r.json()) as { delays: Array<{ stage: string }> };
      assert.ok(listed.delays.some((d) => d.stage === "script"));

      // Publishing requires confirmation and never mocks external success
      const jobRes = await fetch(`${base}/api/publishing/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": "pub:1" },
        body: JSON.stringify({ title: "Demo Post", platform: "youtube", description: "Hello world" }),
      });
      assert.equal(jobRes.status, 201);
      const job = await jobRes.json() as { id: string };
      const blocked = await fetch(`${base}/api/publishing/jobs/${job.id}/execute`, { method: "POST" });
      assert.equal(blocked.status, 403);

      // Analytics returns null (never 0) when disconnected
      const analytics = await fetch(`${base}/api/analytics/overview`).then((r) => r.json()) as {
        metrics: Array<{ key: string; value: number | null; availability: string }>;
      };
      const views = analytics.metrics.find((m) => m.key === "views");
      assert.equal(views?.value, null);
      assert.equal(views?.availability, "not_connected");
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      store.close();
    }
  });
});
