import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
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
      tasks: { total: number; completed: number; failed: number };
      employees: number;
    };
    assert.equal(dashboard.employees, 10);
    assert.deepEqual(dashboard.tasks, { total: 1, open: 0, completed: 1, failed: 0, approvals: 0 });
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
    assert.equal(update.status, 400);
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
});
