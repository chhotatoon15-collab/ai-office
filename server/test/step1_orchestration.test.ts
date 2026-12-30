import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { AIProvider } from "../src/ai.js";
import { createApp } from "../src/app.js";
import { AgentOrchestrator } from "../src/orchestrator.js";
import { OfficeStore } from "../src/store.js";

async function listen(server: ReturnType<typeof createServer>) {
  await new Promise<void>((resolve) => (server.listening ? resolve() : server.once("listening", resolve)));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function waitFor(check: () => boolean, timeoutMs = 3_000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for the queue.");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Test-only stand-in for an OpenAI-compatible endpoint, reached over real HTTP. */
function stubProvider(prompts: Array<{ system: string; user: any }>) {
  return createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const [system, user] = (JSON.parse(body) as { messages: Array<{ content: string }> }).messages;
      prompts.push({ system: system!.content, user: JSON.parse(user!.content) });
      const isManager = system!.content.includes("You are Ananya");
      const content = JSON.stringify({
        summary: isManager ? "Split the request." : "Done.",
        result: isManager ? "Aditi writes, Meera optimises." : "Specialist output.",
        delegations: isManager
          ? [
              { employeeId: "aditi", title: "Write the script", description: "Draft it.", priority: "normal" },
              { employeeId: "meera", title: "Prepare metadata", description: "Title and tags.", priority: "normal" },
            ]
          : [],
      });
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  }).listen(0, "127.0.0.1");
}

describe("Step 1: orchestration", () => {
  it("runs Ananya to Aditi and Meera over HTTP and keeps the results after a restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aq-step1-"));
    const dbPath = join(dir, "office.sqlite");
    const prompts: Array<{ system: string; user: any }> = [];
    const llm = stubProvider(prompts);
    const provider = new AIProvider({ baseUrl: await listen(llm), apiKey: "test", model: "test" });
    const store = new OfficeStore(dbPath);
    const orchestrator = new AgentOrchestrator(store, provider, { pollIntervalMs: 10 });
    const server = createApp({ store, provider, orchestrator }).listen(0, "127.0.0.1");
    try {
      const base = `${await listen(server)}/api`;
      const post = async (path: string, body: unknown) =>
        (await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<any>;
      orchestrator.start();
      const parent = await post("/tasks", {
        employeeId: "ananya", title: "Plan a Diwali video", description: "Hindi, 60 seconds.", priority: "high", executionMode: "agent",
      });
      await waitFor(() => store.getTask(parent.id)?.status === "waiting_approval");
      const approvals = store.listApprovals() as Array<{ id: string }>;
      assert.equal(approvals.length, 2);
      const children: string[] = [];
      for (const approval of approvals) children.push((await post(`/approvals/${approval.id}`, { action: "approve" })).childTask.id);
      await waitFor(() => children.every((id) => store.getTask(id)?.status === "completed"));

      const childPrompt = prompts.find((prompt) => prompt.system.includes("You are Aditi"))!;
      assert.equal(childPrompt.user.parentTask.title, "Plan a Diwali video");
      assert.equal(childPrompt.user.parentTask.result, "Aditi writes, Meera optimises.");

      await orchestrator.stop();
      store.close();
      const reopened = new OfficeStore(dbPath);
      assert.equal(reopened.getTask(parent.id)?.status, "completed");
      assert.deepEqual(children.map((id) => reopened.getTask(id)?.output?.result), ["Specialist output.", "Specialist output."]);
      reopened.close();
    } finally {
      server.close();
      llm.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("recovers a crashed worker's task once its lease expires, without another restart", async () => {
    const store = new OfficeStore(":memory:");
    const llm = stubProvider([]);
    const provider = new AIProvider({ baseUrl: await listen(llm), apiKey: "test", model: "test" });
    const task = store.createTask({ employeeId: "meera", title: "t", description: "", priority: "normal", executionMode: "agent" });
    store.claimNextTask(100); // claimed by a worker that then dies; lease still valid at restart
    const orchestrator = new AgentOrchestrator(store, provider, { pollIntervalMs: 10 });
    try {
      orchestrator.start();
      await waitFor(() => store.getTask(task.id)?.status === "completed");
      assert.equal(store.getTask(task.id)?.attemptCount, 2);
    } finally {
      await orchestrator.stop();
      llm.close();
      store.close();
    }
  });
});
