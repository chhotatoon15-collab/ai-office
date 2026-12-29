import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { OfficeStore } from "../src/store.js";

describe("SQLite migrations and persistence", () => {
  it("preserves tasks from the original schema while adding execution columns", () => {
    const directory = mkdtempSync(join(tmpdir(), "aquantix-migration-"));
    const path = join(directory, "office.sqlite");
    const legacy = new DatabaseSync(path);
    legacy.exec(`
      CREATE TABLE employees (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, personality TEXT NOT NULL,
        voice TEXT NOT NULL, languages TEXT NOT NULL, skills TEXT NOT NULL, system_instruction TEXT NOT NULL
      );
      CREATE TABLE tasks (
        id TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES employees(id),
        title TEXT NOT NULL, description TEXT NOT NULL, priority TEXT NOT NULL,
        status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, error_details TEXT
      );
      INSERT INTO employees VALUES ('ananya', 'Ananya', 'AI Manager', 'Warm', 'female', '[]', '[]', 'Manager prompt');
      INSERT INTO tasks VALUES ('legacy-1', 'ananya', 'Existing work', 'Keep this row', 'normal', 'pending', '2026-01-01', '2026-01-01', NULL);
    `);
    legacy.close();
    try {
      const store = new OfficeStore(path);
      try {
        const task = store.getTask("legacy-1");
        assert.equal(task?.title, "Existing work");
        assert.equal(task?.executionMode, "manual");
        assert.equal(task?.attemptCount, 0);
        assert.equal(task?.output, null);
        const columns = (store.db.prepare("PRAGMA table_info(tasks)").all() as Array<{ name: string }>)
          .map((column) => column.name);
        assert.ok(columns.includes("lease_until"));
        assert.ok(columns.includes("idempotency_key"));
      } finally {
        store.close();
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("persists task logs and generated reports across store instances", () => {
    const directory = mkdtempSync(join(tmpdir(), "aquantix-persistence-"));
    const path = join(directory, "office.sqlite");
    try {
      const first = new OfficeStore(path);
      const task = first.createTask({
        employeeId: "vivaan",
        title: "Review supplied metrics",
        description: "No fabricated values.",
        priority: "high",
        executionMode: "agent",
        idempotencyKey: "task:persist-1",
        requestHash: "request-hash",
      });
      first.createReport("ananya", "daily", "No completed tasks are recorded.", { tasks: [] });
      first.close();

      const second = new OfficeStore(path);
      try {
        assert.equal(second.getTask(task.id)?.status, "assigned");
        assert.equal(second.findTaskByIdempotencyKey("task:persist-1")?.id, task.id);
        assert.equal(second.getTaskRequestHash("task:persist-1"), "request-hash");
        assert.equal(second.listTaskLogs(task.id)[0]?.event, "task_created");
        assert.equal((second.listReports()[0] as { content: string }).content, "No completed tasks are recorded.");
      } finally {
        second.close();
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
