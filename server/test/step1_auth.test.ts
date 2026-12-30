import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { createApp } from "../src/app.js";
import { OfficeStore } from "../src/store.js";

describe("Step 1: administrator login", () => {
  it("protects the API, issues a revocable HttpOnly session and limits guessing", async () => {
    const store = new OfficeStore(":memory:");
    const server = createApp({ store, adminPassword: "correct-horse-battery" }).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const login = (password: string) => fetch(`${base}/api/auth/login`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }),
    });
    try {
      for (const path of ["/api/tasks", "/API/tasks", "/api/audit-logs", "/api/events", "/api/assets"]) {
        assert.equal((await fetch(base + path)).status, 401, path);
      }
      assert.equal((await fetch(`${base}/api/assets/upload-binary`, { method: "POST", body: "x" })).status, 401);
      assert.equal((await fetch(`${base}/api/health`)).status, 200);
      assert.equal((await login("wrong")).status, 401);

      const ok = await login("correct-horse-battery");
      assert.equal(ok.status, 200);
      const setCookie = ok.headers.get("set-cookie")!;
      assert.match(setCookie, /HttpOnly/);
      assert.match(setCookie, /SameSite=Lax/);
      const cookie = setCookie.split(";")[0]!;
      assert.equal((await fetch(`${base}/api/tasks`, { headers: { cookie } })).status, 200);

      await fetch(`${base}/api/auth/logout`, { method: "POST", headers: { cookie } });
      assert.equal((await fetch(`${base}/api/tasks`, { headers: { cookie } })).status, 401);

      let last = 0;
      for (let i = 0; i < 12; i++) last = (await login("wrong")).status;
      assert.equal(last, 429);
    } finally {
      server.close();
      store.close();
    }
  });
});
