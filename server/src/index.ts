import { resolve } from "node:path";
import { createApp } from "./app.js";
import { OfficeStore } from "./store.js";

const port = Number(process.env.PORT ?? 4100);
const host = process.env.HOST ?? "127.0.0.1";
const databasePath = resolve(process.env.DATABASE_PATH ?? ".data/aquantix.sqlite");
const webDist = resolve(process.env.WEB_DIST ?? "web/dist");
const store = new OfficeStore(databasePath);
const app = createApp({
  store,
  ai: {
    baseUrl: process.env.AI_BASE_URL,
    apiKey: process.env.AI_API_KEY,
    model: process.env.AI_MODEL,
  },
  webDist,
});

const server = app.listen(port, host, () => {
  console.log(`Aquantix AI Office API listening on http://${host}:${port}`);
});

function shutdown() {
  server.close(() => {
    store.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
