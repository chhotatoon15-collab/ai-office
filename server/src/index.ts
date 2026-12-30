import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { AIProvider } from "./ai.js";
import { createApp } from "./app.js";
import { AgentOrchestrator } from "./orchestrator.js";
import { OfficeStore } from "./store.js";

if (existsSync(".env")) process.loadEnvFile(".env");

const port = readPositiveInteger("PORT", 4100);
const host = process.env.HOST ?? "127.0.0.1";
const configuredDatabasePath = process.env.DATABASE_PATH ?? ".data/aquantix.sqlite";
const databasePath = configuredDatabasePath === ":memory:"
  ? configuredDatabasePath
  : resolve(configuredDatabasePath);
const webDist = resolve(process.env.WEB_DIST ?? "web/dist");
const taskTimeoutMs = readPositiveInteger("AGENT_TASK_TIMEOUT_MS", 30_000);
const pollIntervalMs = readPositiveInteger("AGENT_POLL_INTERVAL_MS", 500);
const maxAttempts = readPositiveInteger("AGENT_MAX_ATTEMPTS", 3);
const adminPassword = process.env.ADMIN_PASSWORD?.trim() || undefined;
if (adminPassword && adminPassword.length < 12) throw new Error("ADMIN_PASSWORD must be at least 12 characters.");
if (!adminPassword && !["127.0.0.1", "localhost", "::1"].includes(host)) {
  throw new Error("Set ADMIN_PASSWORD before listening on a non-local HOST.");
}
const store = new OfficeStore(databasePath);
const provider = new AIProvider({
  provider: process.env.AI_PROVIDER,
  baseUrl: process.env.AI_BASE_URL,
  apiKey: process.env.AI_API_KEY,
  model: process.env.AI_MODEL,
});
const orchestrator = new AgentOrchestrator(store, provider, { taskTimeoutMs, pollIntervalMs });
const app = createApp({
  store,
  provider,
  orchestrator,
  agentMaxAttempts: maxAttempts,
  webDist,
  adminPassword,
  secureCookies: process.env.PUBLIC_BASE_URL?.startsWith("https://") ?? false,
});

const server = app.listen(port, host, () => {
  console.log(`Aquantix AI Office API listening on http://${host}:${port}`);
});
orchestrator.start();

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  await orchestrator.stop();
  server.close(() => {
    store.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

function readPositiveInteger(name: string, fallback: number) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer.`);
  return value;
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
