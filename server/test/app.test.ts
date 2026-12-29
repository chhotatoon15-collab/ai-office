import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { AIProvider } from "../src/ai.js";
import { createApp } from "../src/app.js";
import { OfficeStore } from "../src/store.js";

describe("Aquantix Office API", () => {
  let store: OfficeStore;
  let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
  let baseUrl: string;

  beforeEach(async () => {
    store = new OfficeStore(":memory:");
    const app = createApp({ store });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()),
    );
    store.close();
  });

  it("seeds all ten distinct employees and computes live dashboard counts", async () => {
    const employees = await fetch(`${baseUrl}/api/employees`).then((response) => response.json()) as Array<{ id: string }>;
    assert.equal(employees.length, 10);
    assert.equal(new Set(employees.map((employee) => employee.id)).size, 10);

    const create = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ employeeId: "siya", title: "Review supplied footage", description: "", priority: "high" }),
    });
    assert.equal(create.status, 201);
    const task = await create.json() as { id: string; status: string };
    assert.equal(task.status, "pending");

    const update = await fetch(`${baseUrl}/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "completed" }),
    });
    assert.equal(update.status, 200);
    const dashboard = await fetch(`${baseUrl}/api/dashboard`).then((response) => response.json()) as {
      tasks: { total: number; completed: number; failed: number; queued: number; running: number };
      employees: number;
    };
    assert.equal(dashboard.employees, 10);
    assert.deepEqual(dashboard.tasks, {
      total: 1, open: 0, completed: 1, failed: 0, approvals: 0, queued: 0, running: 0,
    });
  });

  it("rejects unknown employees and invalid statuses", async () => {
    const create = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ employeeId: "unknown", title: "Task", priority: "normal" }),
    });
    assert.equal(create.status, 400);
    assert.equal(store.listTasks().length, 0);

    const update = await fetch(`${baseUrl}/api/tasks/missing`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "done" }),
    });
    assert.equal(update.status, 404);
  });

  it("reports missing AI configuration rather than inventing a response", async () => {
    const response = await fetch(`${baseUrl}/api/manager/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "What did the team finish?" }),
    });
    assert.equal(response.status, 503);
    const data = await response.json() as { code: string };
    assert.equal(data.code, "ai_not_configured");
  });

  it("uses idempotency keys and rejects reuse for different task content", async () => {
    const body = JSON.stringify({ employeeId: "siya", title: "Analyze clip", description: "", priority: "normal" });
    const first = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "task:clip-1" },
      body,
    });
    const firstTask = await first.json() as { id: string };
    assert.equal(first.status, 201);

    const replay = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "task:clip-1" },
      body,
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.headers.get("idempotent-replay"), "true");
    assert.equal((await replay.json() as { id: string }).id, firstTask.id);

    const conflict = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "task:clip-1" },
      body: JSON.stringify({ employeeId: "siya", title: "Different job", description: "", priority: "normal" }),
    });
    assert.equal(conflict.status, 409);
    assert.equal(store.listTasks().length, 1);
  });

  it("requires a configured provider for agent tasks and prevents fabricated completion", async () => {
    const missingProvider = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        employeeId: "meera", title: "Prepare SEO notes", description: "", priority: "normal", executionMode: "agent",
      }),
    });
    assert.equal(missingProvider.status, 503);
    assert.equal(store.listTasks().length, 0);

    await new Promise<void>((resolve) => server.close((error) => error ? resolve() : resolve()));
    const provider = new AIProvider({
      baseUrl: "https://llm.example/v1",
      apiKey: "test-key",
      model: "test-model",
    }, async () => new Response(JSON.stringify({
      choices: [{ message: { content: "{}" } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    const configuredApp = createApp({ store, provider });
    server = configuredApp.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    baseUrl = `http://127.0.0.1:${address.port}`;

    const response = await fetch(`${baseUrl}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        employeeId: "meera", title: "Prepare SEO notes", description: "", priority: "normal", executionMode: "agent",
      }),
    });
    assert.equal(response.status, 201);
    const task = await response.json() as { id: string; status: string };
    assert.equal(task.status, "assigned");
    const patch = await fetch(`${baseUrl}/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "completed" }),
    });
    assert.equal(patch.status, 409);
    assert.equal(store.getTask(task.id)?.status, "assigned");
  });

  it("rejects malformed or absent request bodies with a client error", async () => {
    const malformed = await fetch(`${baseUrl}/api/manager/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{",
    });
    assert.equal(malformed.status, 400);

    const empty = await fetch(`${baseUrl}/api/manager/chat`, { method: "POST" });
    assert.equal(empty.status, 400);
  });

  it("streams persisted task updates to connected clients", async () => {
    const controller = new AbortController();
    try {
      const response = await fetch(`${baseUrl}/api/events`, { signal: controller.signal });
      assert.match(response.headers.get("content-type") ?? "", /^text\/event-stream/);
      const reader = response.body?.getReader();
      assert.ok(reader);
      const ready = await reader.read();
      assert.match(new TextDecoder().decode(ready.value), /event: ready/);
      store.createTask({ employeeId: "siya", title: "Stream this task", description: "", priority: "normal" });
      const update = await reader.read();
      assert.match(new TextDecoder().decode(update.value), /event: task-log/);
    } finally {
      controller.abort();
    }
  });

  it("creates a persisted manager report only through a configured provider", async () => {
    const noProvider = await fetch(`${baseUrl}/api/manager/reports`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "daily" }),
    });
    assert.equal(noProvider.status, 503);
    assert.equal(store.listReports().length, 0);

    await new Promise<void>((resolve) => server.close(() => resolve()));
    const provider = new AIProvider(
      { baseUrl: "https://llm.example/v1", apiKey: "test-key", model: "test-model" },
      async () => new Response(JSON.stringify({
        choices: [{ message: { content: "No completed tasks are recorded." } }],
      }), { status: 200, headers: { "Content-Type": "application/json" } }),
    );
    server = createApp({ store, provider }).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    baseUrl = `http://127.0.0.1:${address.port}`;
    const response = await fetch(`${baseUrl}/api/manager/reports`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "daily" }),
    });
    assert.equal(response.status, 201);
    assert.equal((await response.json() as { content: string }).content, "No completed tasks are recorded.");
    assert.equal((store.listReports()[0] as { reportType: string }).reportType, "daily");
  });

  it("enforces the proposing agent's delegation permissions at approval time", async () => {
    const task = store.createTask({
      employeeId: "aarav",
      title: "Plan the channel",
      description: "",
      priority: "normal",
      executionMode: "agent",
    });
    assert.ok(store.claimNextTask(5000));
    store.completeAgentTask(task.id, {
      summary: "Prepared a channel plan.",
      result: "A channel plan is ready.",
      delegations: [{
        employeeId: "rohan",
        title: "Send an unrelated message",
        description: "This recipient is not authorized for Aarav.",
        priority: "normal",
      }],
      deniedDelegations: [],
    });
    const [approval] = store.listApprovals() as Array<{ id: string }>;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const provider = new AIProvider({
      baseUrl: "https://llm.example/v1", apiKey: "test-key", model: "test-model",
    }, async () => new Response(JSON.stringify({
      choices: [{ message: { content: "Unused by this test." } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    server = createApp({ store, provider }).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    baseUrl = `http://127.0.0.1:${address.port}`;

    const approve = await fetch(`${baseUrl}/api/approvals/${approval!.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "approve" }),
    });
    assert.equal(approve.status, 403);
    assert.equal(store.listTasks().length, 1);

    const reject = await fetch(`${baseUrl}/api/approvals/${approval!.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reject" }),
    });
    assert.equal(reject.status, 200);
    assert.equal(store.getTask(task.id)?.status, "completed");
  });
});
