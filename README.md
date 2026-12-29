# Aquantix AI Office

**Your Intelligent Digital Workforce.**

An original, phased implementation of a multi-agent social-media operations workspace.
The current milestone provides a working web application, a persistent employee/task
registry, live task metrics, and an optional server-side LLM manager chat. It does not
pretend that an employee has performed work or that a social account is connected.

## Requirements

- Node.js 22.13+ (Node 26 is used for development; SQLite uses the built-in
  `node:sqlite` module)
- npm

## Local development

```sh
npm install
cp .env.example .env
npm run dev
```

Open the Vite URL printed in the terminal. The API runs on port `4100` by default and
the development server proxies `/api` requests to it. SQLite data is stored in
`.data/aquantix.sqlite`.

To enable Ananya's provider-backed chat, set `AI_BASE_URL`, `AI_API_KEY`, and
`AI_MODEL` in `.env`. The adapter accepts an OpenAI-compatible Chat Completions API.
Without those values, the API reports that chat is unavailable; it does not return a
fabricated answer. Keep credentials server-side and never commit `.env`.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the API and Vite development server |
| `npm run build` | Typecheck and build the web application |
| `npm run typecheck` | Typecheck server and web code |
| `npm test` | Run API, agent execution, migration, and persistence tests |
| `npm run test:e2e` | Run browser and mobile-layout checks in Chromium |
| `npm start` | Serve the built app and API |

GitHub Actions runs API tests, Chromium browser checks, and the production build for
pushes to `main` and pull requests. The browser suite uses an isolated in-memory
database and does not need external API credentials.

## Current functionality and limits

- Dashboard counts and task lists are read from SQLite.
- Ten distinct, original Indian employee profiles are seeded in the employee registry.
- Manual tasks can be created, assigned, and status-tracked; agent-mode tasks enter the
  execution queue and are advanced only by the worker.
- Ten role-specific agent handlers run through a SQLite-backed queue when a compatible
  server-side AI provider is configured. Queue retries, execution logs, progress,
  approvals, task results, and manager reports are persisted.
- Manager chat and reports call a configured AI provider only; provider credentials
  are not included. Agent execution is unavailable until provider settings are valid.
- Browser speech recognition/speech synthesis are optional browser capabilities, not
  server-side voice services.
- Social accounts are not connected. No OAuth, publishing, live analytics, media
  analysis, thumbnail generation, meeting orchestration, or lip synchronization is
  implemented in this milestone.
- There is no user authentication yet; run this development milestone only in a
  trusted local environment.
- Employee hand-offs are permission-filtered and approval-gated. Agents do not publish,
  send messages, or modify social accounts.

See [PLAN.md](PLAN.md) for milestones and explicit acceptance boundaries.

## Configuration

Copy `.env.example` to `.env`. Available settings are documented in the example file.
The API binds to localhost by default. Change the bind address deliberately if exposing
the service to a network.
