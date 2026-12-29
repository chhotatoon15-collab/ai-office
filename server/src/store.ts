import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { employees } from "./employees.js";

export type TaskStatus =
  | "pending"
  | "assigned"
  | "running"
  | "waiting_approval"
  | "completed"
  | "failed"
  | "cancelled";

export type TaskPriority = "low" | "normal" | "high" | "urgent";

export type Task = {
  id: string;
  employeeId: string;
  title: string;
  description: string;
  priority: TaskPriority;
  status: TaskStatus;
  createdAt: string;
  updatedAt: string;
  errorDetails: string | null;
};

export class OfficeStore {
  readonly db: DatabaseSync;

  constructor(databasePath = resolve(".data/aquantix.sqlite")) {
    if (databasePath !== ":memory:") mkdirSync(dirname(databasePath), { recursive: true });
    this.db = new DatabaseSync(databasePath);
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS employees (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        personality TEXT NOT NULL,
        voice TEXT NOT NULL CHECK (voice IN ('female', 'male')),
        languages TEXT NOT NULL,
        skills TEXT NOT NULL,
        system_instruction TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL REFERENCES employees(id),
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        priority TEXT NOT NULL CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
        status TEXT NOT NULL CHECK (status IN
          ('pending', 'assigned', 'running', 'waiting_approval', 'completed', 'failed', 'cancelled')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        error_details TEXT
      );
      CREATE INDEX IF NOT EXISTS tasks_created_at_idx ON tasks(created_at DESC);
      CREATE INDEX IF NOT EXISTS tasks_employee_status_idx ON tasks(employee_id, status);
    `);
    const insert = this.db.prepare(`
      INSERT INTO employees (id, name, role, personality, voice, languages, skills, system_instruction)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name, role = excluded.role, personality = excluded.personality,
        voice = excluded.voice, languages = excluded.languages, skills = excluded.skills,
        system_instruction = excluded.system_instruction
    `);
    for (const employee of employees) {
      insert.run(
        employee.id,
        employee.name,
        employee.role,
        employee.personality,
        employee.voice,
        JSON.stringify(employee.languages),
        JSON.stringify(employee.skills),
        employee.systemInstruction,
      );
    }
  }

  listEmployees() {
    const rows = this.db.prepare(`
      SELECT e.id, e.name, e.role, e.personality, e.voice, e.languages, e.skills,
        (SELECT COUNT(*) FROM tasks t WHERE t.employee_id = e.id AND t.status IN ('assigned','running')) AS active_tasks
      FROM employees e ORDER BY CASE e.id WHEN 'ananya' THEN 0 ELSE 1 END, e.name
    `).all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: row.id as string,
      name: row.name as string,
      role: row.role as string,
      personality: row.personality as string,
      voice: row.voice as string,
      languages: JSON.parse(row.languages as string) as string[],
      skills: JSON.parse(row.skills as string) as string[],
      activeTasks: Number(row.active_tasks),
    }));
  }

  createTask(input: {
    employeeId: string;
    title: string;
    description: string;
    priority: TaskPriority;
  }): Task {
    const now = new Date().toISOString();
    const task: Task = {
      id: crypto.randomUUID(),
      ...input,
      status: "pending",
      createdAt: now,
      updatedAt: now,
      errorDetails: null,
    };
    this.db.prepare(`
      INSERT INTO tasks (id, employee_id, title, description, priority, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(task.id, task.employeeId, task.title, task.description, task.priority, task.status, now, now);
    return task;
  }

  listTasks(limit = 100): Task[] {
    const rows = this.db.prepare(`
      SELECT id, employee_id AS employeeId, title, description, priority, status,
        created_at AS createdAt, updated_at AS updatedAt, error_details AS errorDetails
      FROM tasks ORDER BY created_at DESC LIMIT ?
    `).all(limit) as Task[];
    return rows;
  }

  updateTaskStatus(id: string, status: TaskStatus, errorDetails: string | null = null): Task | null {
    const result = this.db.prepare(`
      UPDATE tasks SET status = ?, updated_at = ?, error_details = ?
      WHERE id = ?
    `).run(status, new Date().toISOString(), errorDetails, id);
    if (result.changes === 0) return null;
    return this.db.prepare(`
      SELECT id, employee_id AS employeeId, title, description, priority, status,
        created_at AS createdAt, updated_at AS updatedAt, error_details AS errorDetails
      FROM tasks WHERE id = ?
    `).get(id) as Task;
  }

  getDashboard() {
    const counts = this.db.prepare(`
      SELECT
        COUNT(*) AS total,
        SUM(status IN ('pending', 'assigned', 'running', 'waiting_approval')) AS open,
        SUM(status = 'completed') AS completed,
        SUM(status = 'failed') AS failed,
        SUM(status = 'waiting_approval') AS approvals
      FROM tasks
    `).get() as Record<string, number | null>;
    const team = this.db.prepare(`
      SELECT COUNT(*) AS total,
        SUM(CASE WHEN EXISTS (
          SELECT 1 FROM tasks t WHERE t.employee_id = e.id AND t.status IN ('assigned', 'running')
        ) THEN 1 ELSE 0 END) AS busy
      FROM employees e
    `).get() as Record<string, number | null>;
    return {
      employees: Number(team.total ?? 0),
      busyEmployees: Number(team.busy ?? 0),
      tasks: {
        total: Number(counts.total ?? 0),
        open: Number(counts.open ?? 0),
        completed: Number(counts.completed ?? 0),
        failed: Number(counts.failed ?? 0),
        approvals: Number(counts.approvals ?? 0),
      },
      socialAccounts: { connected: 0, status: "not_configured" },
      recentTasks: this.listTasks(8),
    };
  }

  getManagerContext() {
    return {
      employees: this.listEmployees().map(({ id, name, role, activeTasks }) => ({
        id,
        name,
        role,
        activeTasks,
      })),
      dashboard: this.getDashboard(),
    };
  }

  close() {
    this.db.close();
  }
}
