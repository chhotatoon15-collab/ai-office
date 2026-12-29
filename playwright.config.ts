import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4173",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run dev",
    url: "http://127.0.0.1:4173/api/health",
    env: {
      HOST: "127.0.0.1",
      PORT: "4174",
      WEB_PORT: "4173",
      VITE_API_URL: "http://127.0.0.1:4174",
      DATABASE_PATH: ":memory:",
      AI_PROVIDER: "openai-compatible",
      AI_BASE_URL: "",
      AI_API_KEY: "",
      AI_MODEL: "",
    },
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
