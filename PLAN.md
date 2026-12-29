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
   CI/E2E coverage, production database, deployment, and live verification.

## Current milestone and boundaries

Milestone 1 is the active scope for this implementation pass. Employee identities are
an original registry, not evidence that agents have executed work. Tasks are persisted
tracking records; changing a task status does not invoke an employee or external system.
Manager chat requires a configured LLM provider. Social accounts remain disconnected
until real OAuth credentials and callbacks are configured. Authentication, external
publishing, media analysis, generated thumbnails, lip-sync, and deployment are future
milestones, not completed features.

## Acceptance checks for milestone 1

- `npm test` covers employee seed/registry, task validation and persistence, dashboard
  aggregation, and missing AI-provider behavior.
- `npm run typecheck` passes for server and web code.
- `npm run build` produces the web production bundle.
- `npm run start` serves the UI and API; `/api/health` reports database connectivity.
- Dashboard numbers come from SQLite; unconfigured AI and social connections are explicit.
