# Aquantix AI Office — Project Plan

## Mission

Build an original, secure digital workforce for managing social-media operations. The
application must report actual persisted state and provider results; it must never
present unavailable integrations or generated estimates as real work.

## Environment and initial architecture

- Repository: `chhotatoon15-collab/AI-Office` (existing empty repository; public).
- Runtime: Node.js 26.13.1 and npm 11.20.0.
- GitHub CLI: authenticated as `chhotatoon15-collab`.
- Web: React, TypeScript, Vite, responsive custom CSS.
- API: TypeScript, Express, REST.
- Local persistence: SQLite (`node:sqlite`), with schema initialization and seed data.
- AI: server-side OpenAI-compatible provider adapter configured by environment variables;
  no provider is assumed to exist until credentials are configured.
- Hosting: deployment target is not configured; no live deployment is claimed.

## Delivery plan

1. **Foundation and verified vertical slice** — repository docs, environment configuration,
   responsive shell, employee registry, task CRUD/status tracking, live dashboard metrics,
   provider-backed manager chat, health endpoint, and focused tests.
2. **Identity and authorization** — user authentication, roles, secure sessions, audit
   events, per-agent tool permissions, and approval policies.
3. **Social integrations** — official OAuth flows and account-scoped reads/writes for
   supported platforms; require platform credentials and user authorization.
4. **Content/media workspaces** — upload validation and storage, analysis/transcription,
   image and thumbnail workflows, SEO, and review/approval.
5. **Publishing/community/analytics** — supported API operations, idempotent jobs,
   comment triage, actual provider analytics, and clear unavailable-metric handling.
6. **Agent orchestration and meetings** — provider-backed task execution, reports,
   meeting orchestration, voice adapters, and synchronized avatar states.
7. **Operations and release** — workflow scheduling, observability, security review,
   production database, deployment, and live verification.

## Current milestone and boundaries

Milestone 2 (agent execution foundation) is active. Ten distinct agent handlers use
employee-specific instructions and run through a persistent queue with task claims,
progress, bounded retries/timeouts, execution history, and approval-gated delegation.
Ananya's chat and reports require a configured LLM provider and use persisted office
records; no provider results are fabricated. Social accounts remain disconnected until
real OAuth credentials and callbacks are configured. Authentication, external
publishing, media analysis, generated thumbnails, lip-sync, and deployment are future
milestones, not completed features.

## Acceptance checks for milestone 1

- `npm test` covers the employee handlers, orchestration, API safeguards, SQLite
  migrations/persistence, approval checks, and missing-provider behavior.
- `npm run test:e2e` checks dashboard configuration state, disconnected social accounts,
  employee directory/mobile overflow, task creation, and execution history in Chromium.
- `npm run typecheck` passes for server and web code.
- `npm run build` produces the web production bundle.
- `npm run start` serves the UI and API; `/api/health` reports database connectivity.
- Dashboard numbers come from SQLite; unconfigured AI and social connections are explicit.
- Agent tasks require provider configuration; successful results, errors, retries, and
  reports are persisted and observable through the task API.
