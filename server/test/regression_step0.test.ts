import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { AIProvider } from "../src/ai.js";
import { createApp } from "../src/app.js";
import { StorageManager } from "../src/security.js";
import { OfficeStore } from "../src/store.js";

describe("Step 0 regressions", () => {
  const dir = mkdtempSync(join(tmpdir(), "aq-step0-"));
  const store = new OfficeStore(":memory:");
  let providerDown = false;
  const provider = new AIProvider(
    { baseUrl: "http://127.0.0.1:9", apiKey: "test", model: "test" },
    async () => {
      if (providerDown) throw new Error("offline");
      const content = JSON.stringify({ summary: "s", actionItems: [{ employeeId: "aditi", title: "Write script" }] });
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
    },
  );
  const server = createApp({ store, provider, storage: new StorageManager(dir) }).listen(0, "127.0.0.1");
  let base = "";

  before(async () => {
    await new Promise<void>((resolve) => (server.listening ? resolve() : server.once("listening", resolve)));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  });
  after(() => {
    server.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function post(path: string, body: unknown = {}) {
    const response = await fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() as any };
  }

  it("does not create duplicate tasks when a strategy plan is assigned twice", async () => {
    const plan = await post("/strategy/plans", { title: "p", items: [{ topic: "t", assignedTo: "aditi" }] });
    assert.equal((await post(`/strategy/plans/${plan.data.id}/assign-tasks`)).status, 201);
    assert.equal((await post(`/strategy/plans/${plan.data.id}/assign-tasks`)).status, 409);
    assert.equal(store.listTasks(100).filter((task) => task.title === "t").length, 1);
  });

  it("does not report a locally saved reply as replied", async () => {
    const comment = await post("/community/comments", { text: "nice video", platform: "youtube" });
    const reply = await post(`/community/comments/${comment.data.id}/reply`, { replyText: "thanks" });
    assert.equal(reply.data.status, "drafted");
    assert.equal(reply.data.externalPosted, false);
  });

  it("blocks re-approval and stops retries at the attempt limit", async () => {
    const job = await post("/publishing/jobs", { platform: "youtube", title: "x" });
    const approve = () => post(`/publishing/jobs/${job.data.id}/approve`, { confirmed: true });
    assert.equal((await approve()).status, 200);
    assert.equal((await approve()).status, 409);
    const retries: number[] = [];
    for (let i = 0; i < 3; i++) {
      await post(`/publishing/jobs/${job.data.id}/execute`);
      retries.push((await post(`/publishing/jobs/${job.data.id}/retry`)).status);
    }
    assert.deepEqual(retries, [200, 200, 409]);
    assert.equal((await approve()).status, 409);
  });

  it("keeps approved action items when a meeting is ended twice", async () => {
    const meeting = await post("/meetings", { title: "m" });
    await post(`/meetings/${meeting.data.id}/messages`, { message: "Aditi will write the script." });
    const first = await post(`/meetings/${meeting.data.id}/end`);
    const item = first.data.actionItems[0];
    await post(`/meetings/${meeting.data.id}/action-items/${item.id}/approve`);
    const second = await post(`/meetings/${meeting.data.id}/end`);
    assert.equal(second.data.actionItems[0].id, item.id);
    assert.equal(second.data.actionItems[0].approved, true);
  });

  it("returns a provider error instead of a generic 500", async () => {
    providerDown = true;
    const result = await post("/strategy/plans", { title: "a", generateWithAi: true });
    providerDown = false;
    assert.equal(result.status, 503);
    assert.equal(result.data.code, "ai_provider_retryable");
  });
});
