# Aquantix AI Office

**Your Intelligent Digital Workforce.**

A full-stack multi-agent social-media operations workspace and Virtual AI Office built with
Node.js (`node:sqlite`), Express 5, TypeScript, React 19, Vite, FFmpeg/FFprobe, and Playwright.

Every metric, social connection, voice output, and video edit reflects **actual persisted state
or verified provider/binary execution**. Unavailable integrations are explicitly labeled and
never faked.

## Requirements

- Node.js 22.13+ (built-in `node:sqlite`)
- npm
- Optional (recommended): `ffmpeg` and `ffprobe` for real Video Studio analysis, frame extraction, and MP4 export

## Local development

```sh
npm install
cp .env.example .env
npm run dev
```

Open the Vite URL printed in the terminal. The API listens on `127.0.0.1:4100` by default and
Vite proxies `/api` requests to it. SQLite is stored in `.data/aquantix.sqlite` and uploaded media
files are stored safely in `.data/storage`.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start API and Vite dev server |
| `npm run build` | Typecheck server + web and build production bundle |
| `npm run typecheck` | Typecheck server and web code |
| `npm test` | Run unit & integration tests (security, OAuth, FFmpeg/FFprobe, SEO, community, workflow, voice, meetings) |
| `npm run test:e2e` | Run Chromium desktop & mobile E2E tests |
| `npm start` | Serve built app and API |

## Implemented Modules

### Milestones 1–2 (Foundation & Orchestration)
- Ten distinct Indian AI employee profiles with role-specific agent instructions and delegated permissions.
- Durable SQLite-backed agent task queue with retries, leases, cancellation, idempotency keys, execution logs, approval-gated hand-offs, and Ananya manager chat/reports.
- Live SSE stream (`/api/events`).

### Milestone 3 (Social Media Intelligence & Content Automation)
- **Social Media Account Center** (`/api/social/*`) — Official OAuth 2.0 flows (PKCE S256 for YouTube, Meta Graph API v21.0 for Facebook Pages & Instagram Professional), multi-account support, AES-256-GCM encrypted token storage, refresh, disconnect, expiry detection, scopes, and documented API limitations.
- **Aarav — Strategy Studio** (`/api/strategy/*`) — Weekly/monthly content calendars with explicit reasoning per topic and one-click task assignment to Siya, Aditi, Kabir, and Meera.
- **Siya — Video Studio** (`/api/video/*`) — Real binary uploads (magic-byte validated), HTML5 player, **FFprobe metadata**, **FFmpeg silence/loudness/black-frame detection**, frame extraction, and **real MP4 export** (trim, `-16 LUFS` loudnorm, aspect presets, WebVTT muxing) while preserving originals. AI suggestions are clearly separated from completed edits.
- **Kabir — Thumbnail Studio** (`/api/thumbnails/*`) — Live 1280×720 HTML5 Canvas editor, source image/frame loader, brand colors & typography, rule-of-thirds overlay, solid green-screen background removal, **168×94 mobile readability preview**, version history, and PNG export directly to the Content Library.
- **Meera — SEO Studio** (`/api/seo/*`) — Transparent deterministic SEO completeness rubric and transcript analyzer (word count, filler words, repeated phrases). **Never fabricates search volumes, competition, or rankings.**
- **Rohan — Community Inbox** (`/api/community/*`) — Bilingual English/Hindi/Hinglish comment classifier (`question`, `appreciation`, `complaint`, `spam`, `abuse`) with mandatory **human-approval escalation** for sensitive complaints, financial, legal, and harmful messages.
- **Kavya — Publishing Studio** (`/api/publishing/*`) — Per-platform media validation, scheduling, drafts, failure reporting, retry controls, idempotency, automation policies (all disabled by default), and explicit user confirmation gate.
- **10-Stage Content Approval Workflow** (`/api/workflows/*`) — `Idea → Script → Video → Thumbnail → SEO → Review → Approval → Scheduling → Publishing → Analytics` with stage owners, version history, revision requests, approvals, audit logs, and Ananya's delay detector.
- **Shared Content Library** (`/api/assets/*`) — Searchable, filterable workspace with image/video previews, text/binary secure uploads, version links, and protection against deleting originals linked to Video Studio.
- **Analytics Foundation** (`/api/analytics/overview`) — Aggregates only verified API snapshots. Unavailable metrics return `null` and display `Unavailable`, never `0`.
- **Security & Reliability** — AES-256-GCM token encryption (`TOKEN_ENCRYPTION_KEY`), sliding-window rate limiting, magic-byte file sniffing, path-traversal protection, immutable `audit_logs`, and idempotency checks.

### Milestone 4 (Virtual AI Office, Live Voice Meetings & Avatar System)
- **Virtual AI Office** — Interactive responsive floor plan featuring Ananya's Manager Cabin, Central Meeting Room, and 9 specialist workstations with live task-backed states.
- **Ten Unique Original SVG Avatars** — Distinct faces, skin tones, hairstyles, eyewear/accessories, professional attire, natural blinking, expressions (`idle`, `working`, `queued`, `listening`, `thinking`, `speaking`, `unavailable`), and mouth visemes.
- **Voice Engine** (`/api/voice/*`) — Pluggable adapter supporting **OpenAI TTS**, **ElevenLabs TTS** (with character timing alignment when configured), and clearly-labeled **Browser Web Speech API** fallback. Per-employee voice profiles, speed/pitch/volume controls, and live preview.
- **Speech Recognition & Lip-Sync** — Web Speech API STT (Hindi `hi-IN`, English `en-IN`) with live interim captions, mute, and push-to-talk controls. Real **Web Audio API `AnalyserNode`** amplitude lip-sync for server audio buffers, or clearly-labeled approximate text-timing visemes for browser synthesis.
- **Live Meeting Room & Intelligence** (`/api/meetings/*`) — 1:1, group, morning standup, evening review, and custom meetings with explicit recording consent toggle, intelligent single-speaker turn-taking, speech interruption, live transcript, post-meeting summaries, decisions, unresolved issues, and **user-approved action items**.
- **PWA** — Installable web manifest, original SVG app icon, and safe service worker caching shell assets only (never caches or fakes `/api/*`).

## Current Verification Boundaries

- Live external social OAuth/publishing requires your own Google Cloud / Meta App credentials and approved app review permissions in `.env`.
- Server-side TTS requires `TTS_OPENAI_API_KEY` or `ELEVENLABS_API_KEY`.
- Single-administrator login is enabled by setting `ADMIN_PASSWORD` (required for a non-local `HOST`). Without it the API is open on localhost. There are no multiple users or roles.
- `npm run verify:step1` checks Ananya → Aditi/Meera against your configured AI provider (uses a temporary database and your API credits).
- Publishing does not upload to any platform yet, and comment sync and meeting recording are not implemented.
- See `.env.example` for all required environment variables.
