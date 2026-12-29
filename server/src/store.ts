import { mkdirSync } from "node:fs";
import { EventEmitter } from "node:events";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { employees } from "./employees.js";
import { agentRegistry } from "./agent-registry.js";
import type { AgentResult } from "./agent-types.js";
import { initExtendedSchema } from "./schema.js";

export type TaskStatus =
  | "pending"
  | "assigned"
  | "running"
  | "waiting_approval"
  | "completed"
  | "failed"
  | "cancelled";

export type TaskPriority = "low" | "normal" | "high" | "urgent";
export type TaskExecutionMode = "manual" | "agent";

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
  executionMode: TaskExecutionMode;
  progress: number;
  attemptCount: number;
  maxAttempts: number;
  output: AgentResult | null;
  parentTaskId: string | null;
  startedAt: string | null;
  completedAt: string | null;
  nextAttemptAt: string | null;
};

const taskColumns = `
  id, employee_id AS employeeId, title, description, priority, status,
  created_at AS createdAt, updated_at AS updatedAt, error_details AS errorDetails,
  execution_mode AS executionMode, progress, attempt_count AS attemptCount,
  max_attempts AS maxAttempts, output_json AS outputJson,
  parent_task_id AS parentTaskId, started_at AS startedAt,
  completed_at AS completedAt, next_attempt_at AS nextAttemptAt
`;

function mapTask(row: Record<string, unknown> | undefined): Task | null {
  if (!row) return null;
  return {
    id: row.id as string,
    employeeId: row.employeeId as string,
    title: row.title as string,
    description: row.description as string,
    priority: row.priority as TaskPriority,
    status: row.status as TaskStatus,
    createdAt: row.createdAt as string,
    updatedAt: row.updatedAt as string,
    errorDetails: row.errorDetails as string | null,
    executionMode: row.executionMode as TaskExecutionMode,
    progress: Number(row.progress),
    attemptCount: Number(row.attemptCount),
    maxAttempts: Number(row.maxAttempts),
    output: row.outputJson ? JSON.parse(row.outputJson as string) as AgentResult : null,
    parentTaskId: row.parentTaskId as string | null,
    startedAt: row.startedAt as string | null,
    completedAt: row.completedAt as string | null,
    nextAttemptAt: row.nextAttemptAt as string | null,
  };
}

export class OfficeStore {
  readonly db: DatabaseSync;
  readonly events = new EventEmitter();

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
        error_details TEXT,
        execution_mode TEXT NOT NULL DEFAULT 'manual',
        progress INTEGER NOT NULL DEFAULT 0,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        output_json TEXT,
        idempotency_key TEXT,
        request_hash TEXT,
        parent_task_id TEXT REFERENCES tasks(id),
        started_at TEXT,
        completed_at TEXT,
        next_attempt_at TEXT,
        lease_until TEXT
      );
      CREATE INDEX IF NOT EXISTS tasks_created_at_idx ON tasks(created_at DESC);
      CREATE INDEX IF NOT EXISTS tasks_employee_status_idx ON tasks(employee_id, status);
      CREATE TABLE IF NOT EXISTS task_logs (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        employee_id TEXT,
        level TEXT NOT NULL CHECK (level IN ('info', 'warning', 'error')),
        event TEXT NOT NULL,
        message TEXT NOT NULL,
        metadata_json TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS task_logs_task_created_idx ON task_logs(task_id, created_at);
      CREATE TABLE IF NOT EXISTS approval_requests (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        employee_id TEXT NOT NULL REFERENCES employees(id),
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        priority TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS agent_permissions (
        employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        permission TEXT NOT NULL,
        allowed INTEGER NOT NULL CHECK (allowed IN (0, 1)),
        PRIMARY KEY (employee_id, permission)
      );
      CREATE TABLE IF NOT EXISTS agent_delegations (
        employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        delegate_employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        PRIMARY KEY (employee_id, delegate_employee_id)
      );
      CREATE TABLE IF NOT EXISTS reports (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL REFERENCES employees(id),
        report_type TEXT NOT NULL,
        content TEXT NOT NULL,
        context_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS reports_created_at_idx ON reports(created_at DESC);
    `);
    this.migrateTaskColumns();
    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS tasks_idempotency_key_idx
      ON tasks(idempotency_key) WHERE idempotency_key IS NOT NULL;
      CREATE INDEX IF NOT EXISTS tasks_queue_idx
      ON tasks(status, execution_mode, next_attempt_at, created_at);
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
    this.seedAgentPermissions();
    initExtendedSchema(this.db);
  }

  private migrateTaskColumns() {
    const existing = new Set(
      (this.db.prepare("PRAGMA table_info(tasks)").all() as Array<{ name: string }>).map((column) => column.name),
    );
    const additions: Array<[string, string]> = [
      ["execution_mode", "TEXT NOT NULL DEFAULT 'manual'"],
      ["progress", "INTEGER NOT NULL DEFAULT 0"],
      ["attempt_count", "INTEGER NOT NULL DEFAULT 0"],
      ["max_attempts", "INTEGER NOT NULL DEFAULT 3"],
      ["output_json", "TEXT"],
      ["idempotency_key", "TEXT"],
      ["request_hash", "TEXT"],
      ["parent_task_id", "TEXT REFERENCES tasks(id)"],
      ["started_at", "TEXT"],
      ["completed_at", "TEXT"],
      ["next_attempt_at", "TEXT"],
      ["lease_until", "TEXT"],
    ];
    for (const [name, definition] of additions) {
      if (!existing.has(name)) this.db.exec(`ALTER TABLE tasks ADD COLUMN ${name} ${definition}`);
    }
  }

  private seedAgentPermissions() {
    const clearPermissions = this.db.prepare("DELETE FROM agent_permissions WHERE employee_id = ?");
    const clearDelegates = this.db.prepare("DELETE FROM agent_delegations WHERE employee_id = ?");
    const permission = this.db.prepare(`
      INSERT INTO agent_permissions (employee_id, permission, allowed) VALUES (?, ?, 1)
      ON CONFLICT(employee_id, permission) DO UPDATE SET allowed = 1
    `);
    const delegation = this.db.prepare(`
      INSERT INTO agent_delegations (employee_id, delegate_employee_id) VALUES (?, ?)
      ON CONFLICT(employee_id, delegate_employee_id) DO NOTHING
    `);
    for (const agent of agentRegistry) {
      clearPermissions.run(agent.employeeId);
      clearDelegates.run(agent.employeeId);
      for (const name of agent.permissions) permission.run(agent.employeeId, name);
      for (const delegateId of agent.allowedDelegates) delegation.run(agent.employeeId, delegateId);
    }
  }

  listEmployees() {
    const rows = this.db.prepare(`
      SELECT e.id, e.name, e.role, e.personality, e.voice, e.languages, e.skills,
        (SELECT COUNT(*) FROM tasks t WHERE t.employee_id = e.id AND t.status IN ('assigned','running')) AS active_tasks,
        (SELECT COUNT(*) FROM tasks t WHERE t.employee_id = e.id AND t.status = 'running') AS running_tasks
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
      state: Number(row.running_tasks) ? "working" : Number(row.active_tasks) ? "queued" : "idle",
    }));
  }

  getAgentPermissions(employeeId: string): string[] {
    return (this.db.prepare(`
      SELECT permission FROM agent_permissions WHERE employee_id = ? AND allowed = 1 ORDER BY permission
    `).all(employeeId) as Array<{ permission: string }>).map((row) => row.permission);
  }

  getAllowedDelegates(employeeId: string): string[] {
    return (this.db.prepare(`
      SELECT delegate_employee_id AS employeeId FROM agent_delegations WHERE employee_id = ?
    `).all(employeeId) as Array<{ employeeId: string }>).map((row) => row.employeeId);
  }

  findTaskByIdempotencyKey(key: string) {
    return mapTask(this.db.prepare(`SELECT ${taskColumns} FROM tasks WHERE idempotency_key = ?`).get(key) as Record<string, unknown> | undefined);
  }

  getTaskRequestHash(key: string) {
    return (this.db.prepare("SELECT request_hash AS requestHash FROM tasks WHERE idempotency_key = ?")
      .get(key) as { requestHash: string | null } | undefined)?.requestHash ?? null;
  }

  createTask(input: {
    employeeId: string;
    title: string;
    description: string;
    priority: TaskPriority;
    executionMode?: TaskExecutionMode;
    idempotencyKey?: string | null;
    requestHash?: string | null;
    parentTaskId?: string | null;
    maxAttempts?: number;
  }): Task {
    const now = new Date().toISOString();
    const executionMode = input.executionMode ?? "manual";
    const id = crypto.randomUUID();
    this.db.prepare(`
      INSERT INTO tasks (
        id, employee_id, title, description, priority, status, created_at, updated_at,
        execution_mode, progress, max_attempts, idempotency_key, request_hash, parent_task_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
    `).run(
      id, input.employeeId, input.title, input.description, input.priority,
      executionMode === "agent" ? "assigned" : "pending",
      now, now, executionMode, input.maxAttempts ?? 3, input.idempotencyKey ?? null,
      input.requestHash ?? null, input.parentTaskId ?? null,
    );
    const task = this.getTask(id);
    if (!task) throw new Error("Created task could not be read back from SQLite.");
    this.addTaskLog(task.id, task.employeeId, "info", "task_created",
      executionMode === "agent" ? "Task was queued for its registered AI employee." : "Manual task record was created.");
    this.emitTask(task.id);
    return task;
  }

  getTask(id: string): Task | null {
    return mapTask(this.db.prepare(`SELECT ${taskColumns} FROM tasks WHERE id = ?`).get(id) as Record<string, unknown> | undefined);
  }

  listTasks(limit = 100, employeeId?: string): Task[] {
    const boundedLimit = Math.max(1, Math.min(1000, Math.floor(limit)));
    const rows = employeeId
      ? this.db.prepare(`SELECT ${taskColumns} FROM tasks WHERE employee_id = ? ORDER BY created_at DESC LIMIT ?`).all(employeeId, boundedLimit)
      : this.db.prepare(`SELECT ${taskColumns} FROM tasks ORDER BY created_at DESC LIMIT ?`).all(boundedLimit);
    return (rows as Array<Record<string, unknown>>).map((row) => mapTask(row)!);
  }

  updateTaskStatus(id: string, status: TaskStatus, errorDetails: string | null = null): Task | null {
    const result = this.db.prepare(`
      UPDATE tasks SET status = ?, updated_at = ?, error_details = ?,
        progress = CASE WHEN ? = 'completed' THEN 100 ELSE progress END,
        completed_at = CASE WHEN ? IN ('completed','failed','cancelled') THEN ? ELSE completed_at END
      WHERE id = ?
    `).run(status, new Date().toISOString(), errorDetails, status, status, new Date().toISOString(), id);
    if (result.changes === 0) return null;
    const task = this.getTask(id);
    this.addTaskLog(id, task?.employeeId ?? null, "info", "status_updated", `Task status changed to ${status}.`);
    this.emitTask(id);
    return task;
  }

  addTaskLog(
    taskId: string,
    employeeId: string | null,
    level: "info" | "warning" | "error",
    event: string,
    message: string,
    metadata?: unknown,
  ) {
    const log = {
      id: crypto.randomUUID(),
      taskId,
      employeeId,
      level,
      event,
      message: message.slice(0, 2000),
      metadata: metadata ?? null,
      createdAt: new Date().toISOString(),
    };
    this.db.prepare(`
      INSERT INTO task_logs (id, task_id, employee_id, level, event, message, metadata_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(log.id, taskId, employeeId, level, event, log.message,
      metadata === undefined ? null : JSON.stringify(metadata), log.createdAt);
    this.events.emit("task-log", log);
    return log;
  }

  private emitTask(taskId: string) {
    const task = this.getTask(taskId);
    if (task) this.events.emit("task", task);
  }

  listTaskLogs(taskId: string, limit = 100) {
    return this.db.prepare(`
      SELECT id, task_id AS taskId, employee_id AS employeeId, level, event, message,
        metadata_json AS metadataJson, created_at AS createdAt
      FROM task_logs WHERE task_id = ? ORDER BY created_at ASC LIMIT ?
    `).all(taskId, Math.max(1, Math.min(500, limit))).map((row) => {
      const log = row as Record<string, unknown>;
      return {
        id: log.id as string,
        taskId: log.taskId as string,
        employeeId: log.employeeId as string | null,
        level: log.level as string,
        event: log.event as string,
        message: log.message as string,
        metadata: log.metadataJson ? JSON.parse(log.metadataJson as string) as unknown : null,
        createdAt: log.createdAt as string,
      };
    });
  }

  listActivity(limit = 30) {
    return this.db.prepare(`
      SELECT l.id, l.task_id AS taskId, l.employee_id AS employeeId,
        e.name AS employeeName, t.title AS taskTitle, l.level, l.event, l.message,
        l.metadata_json AS metadataJson, l.created_at AS createdAt
      FROM task_logs l
      LEFT JOIN employees e ON e.id = l.employee_id
      JOIN tasks t ON t.id = l.task_id
      ORDER BY l.created_at DESC LIMIT ?
    `).all(Math.max(1, Math.min(100, limit))).map((row) => {
      const log = row as Record<string, unknown>;
      return {
        id: log.id as string,
        taskId: log.taskId as string,
        employeeId: log.employeeId as string | null,
        employeeName: log.employeeName as string | null,
        taskTitle: log.taskTitle as string,
        level: log.level as string,
        event: log.event as string,
        message: log.message as string,
        metadata: log.metadataJson ? JSON.parse(log.metadataJson as string) as unknown : null,
        createdAt: log.createdAt as string,
      };
    });
  }

  updateTaskProgress(id: string, progress: number, event: string, message: string) {
    const boundedProgress = Math.max(1, Math.min(99, Math.floor(progress)));
    const result = this.db.prepare(`
      UPDATE tasks SET progress = ?, updated_at = ? WHERE id = ? AND status = 'running'
    `).run(boundedProgress, new Date().toISOString(), id);
    if (result.changes === 0) return;
    const task = this.getTask(id);
    this.addTaskLog(id, task?.employeeId ?? null, "info", event, message, { progress: boundedProgress });
    this.emitTask(id);
  }

  claimNextTask(leaseMs: number): Task | null {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const now = new Date().toISOString();
      const row = this.db.prepare(`
        SELECT id FROM tasks
        WHERE execution_mode = 'agent' AND status = 'assigned'
          AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
        ORDER BY created_at ASC LIMIT 1
      `).get(now) as { id: string } | undefined;
      if (!row) {
        this.db.exec("COMMIT");
        return null;
      }
      const leaseUntil = new Date(Date.now() + leaseMs).toISOString();
      this.db.prepare(`
        UPDATE tasks SET status = 'running', progress = 5, attempt_count = attempt_count + 1,
          updated_at = ?, started_at = ?, lease_until = ?, next_attempt_at = NULL
        WHERE id = ? AND status = 'assigned'
      `).run(now, now, leaseUntil, row.id);
      this.addTaskLog(row.id, null, "info", "execution_started", "Agent execution claimed by the office worker.");
      const task = this.getTask(row.id);
      this.db.exec("COMMIT");
      this.emitTask(row.id);
      return task;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  recoverExpiredTasks() {
    const now = new Date().toISOString();
    const expired = this.db.prepare(`
      SELECT id, employee_id AS employeeId, attempt_count AS attemptCount, max_attempts AS maxAttempts
      FROM tasks WHERE status = 'running' AND lease_until <= ?
    `).all(now) as Array<{ id: string; employeeId: string; attemptCount: number; maxAttempts: number }>;
    for (const task of expired) {
      const isExhausted = task.attemptCount >= task.maxAttempts;
      this.db.prepare(`
        UPDATE tasks SET status = ?, progress = 0, updated_at = ?, lease_until = NULL,
          next_attempt_at = ?, error_details = ?
        WHERE id = ? AND status = 'running'
      `).run(
        isExhausted ? "failed" : "assigned",
        now,
        isExhausted ? null : now,
        "Worker lease expired before the task finished.",
        task.id,
      );
      this.addTaskLog(
        task.id,
        task.employeeId,
        isExhausted ? "error" : "warning",
        isExhausted ? "execution_abandoned" : "execution_requeued",
        isExhausted ? "Task exhausted its attempts after a worker interruption." : "Interrupted task was safely returned to the queue.",
      );
      this.emitTask(task.id);
    }
    return expired.length;
  }

  failTask(id: string, message: string, retryable: boolean, retryDelayMs: number) {
    const task = this.getTask(id);
    if (!task || task.status !== "running") return null;
    const shouldRetry = retryable && task.attemptCount < task.maxAttempts;
    const now = new Date().toISOString();
    const nextAttemptAt = shouldRetry ? new Date(Date.now() + retryDelayMs).toISOString() : null;
    this.db.prepare(`
      UPDATE tasks SET status = ?, progress = 0, updated_at = ?, error_details = ?,
        completed_at = ?, next_attempt_at = ?, lease_until = NULL
      WHERE id = ? AND status = 'running'
    `).run(
      shouldRetry ? "assigned" : "failed",
      now,
      message.slice(0, 2000),
      shouldRetry ? null : now,
      nextAttemptAt,
      id,
    );
    this.addTaskLog(
      id,
      task.employeeId,
      shouldRetry ? "warning" : "error",
      shouldRetry ? "retry_scheduled" : "execution_failed",
      shouldRetry
        ? `Attempt ${task.attemptCount} failed; a retry is scheduled.`
        : `Task failed after ${task.attemptCount} attempt(s).`,
      { error: message.slice(0, 1000), nextAttemptAt },
    );
    this.emitTask(id);
    return this.getTask(id);
  }

  retryFailedTask(id: string) {
    const task = this.getTask(id);
    if (!task || task.status !== "failed" || task.executionMode !== "agent") return null;
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE tasks SET status = 'assigned', progress = 0, attempt_count = 0,
        error_details = NULL, completed_at = NULL, next_attempt_at = NULL,
        started_at = NULL, lease_until = NULL, updated_at = ?
      WHERE id = ? AND status = 'failed' AND execution_mode = 'agent'
    `).run(now, id);
    this.addTaskLog(id, task.employeeId, "warning", "manual_retry_requested",
      "A user requested a safe retry; the attempt counter was reset.");
    this.emitTask(id);
    return this.getTask(id);
  }

  cancelAgentTask(id: string) {
    const task = this.getTask(id);
    if (!task || task.executionMode !== "agent" || !["assigned", "running"].includes(task.status)) return null;
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE tasks SET status = 'cancelled', completed_at = ?, updated_at = ?,
        lease_until = NULL, next_attempt_at = NULL
      WHERE id = ? AND execution_mode = 'agent' AND status IN ('assigned', 'running')
    `).run(now, now, id);
    this.addTaskLog(id, task.employeeId, "warning", "execution_cancelled", "A user stopped this agent task.");
    this.emitTask(id);
    return this.getTask(id);
  }

  completeAgentTask(id: string, result: AgentResult) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const task = this.getTask(id);
      if (!task || task.status !== "running") {
        this.db.exec("ROLLBACK");
        return null;
      }
      const now = new Date().toISOString();
      const approvalInsert = this.db.prepare(`
        INSERT INTO approval_requests (id, task_id, employee_id, title, description, priority, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
      `);
      for (const request of result.delegations) {
        approvalInsert.run(crypto.randomUUID(), id, request.employeeId, request.title,
          request.description, request.priority, now, now);
      }
      const status = result.delegations.length ? "waiting_approval" : "completed";
      this.db.prepare(`
        UPDATE tasks SET status = ?, progress = 100, output_json = ?, updated_at = ?,
          completed_at = ?, lease_until = NULL
        WHERE id = ?
      `).run(status, JSON.stringify(result), now, status === "completed" ? now : null, id);
      for (const deniedId of result.deniedDelegations) {
        this.addTaskLog(id, task.employeeId, "warning", "delegation_denied",
          "A requested hand-off was blocked because the agent lacks permission.", { requestedEmployeeId: deniedId });
      }
      this.addTaskLog(
        id,
        task.employeeId,
        status === "completed" ? "info" : "warning",
        status === "completed" ? "execution_completed" : "approval_requested",
        status === "completed"
          ? "Agent result was stored and the task completed."
          : `${result.delegations.length} proposed hand-off(s) are waiting for user approval.`,
      );
      this.db.exec("COMMIT");
      this.emitTask(id);
      return this.getTask(id);
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  listApprovals(limit = 100) {
    return this.db.prepare(`
      SELECT a.id, a.task_id AS taskId, a.employee_id AS employeeId, e.name AS employeeName,
        a.title, a.description, a.priority, a.status, a.created_at AS createdAt, a.updated_at AS updatedAt
      FROM approval_requests a JOIN employees e ON e.id = a.employee_id
      ORDER BY CASE a.status WHEN 'pending' THEN 0 ELSE 1 END, a.created_at DESC LIMIT ?
    `).all(Math.max(1, Math.min(500, limit)));
  }

  getApproval(id: string) {
    return this.db.prepare(`
      SELECT id, task_id AS taskId, employee_id AS employeeId, title, description, priority,
        status, created_at AS createdAt, updated_at AS updatedAt
      FROM approval_requests WHERE id = ?
    `).get(id) as { id: string; taskId: string; employeeId: string; title: string; description: string; priority: TaskPriority; status: string } | undefined;
  }

  resolveApproval(id: string, action: "approve" | "reject") {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const approval = this.getApproval(id);
      if (!approval || approval.status !== "pending") {
        this.db.exec("ROLLBACK");
        return null;
      }
      const now = new Date().toISOString();
      this.db.prepare(`
        UPDATE approval_requests SET status = ?, updated_at = ? WHERE id = ? AND status = 'pending'
      `).run(action === "approve" ? "approved" : "rejected", now, id);
      let childTask: Task | null = null;
      if (action === "approve") {
        const childId = crypto.randomUUID();
        this.db.prepare(`
          INSERT INTO tasks (
            id, employee_id, title, description, priority, status, created_at, updated_at,
            execution_mode, progress, max_attempts, idempotency_key, parent_task_id
          ) VALUES (?, ?, ?, ?, ?, 'assigned', ?, ?, 'agent', 0, 3, ?, ?)
        `).run(childId, approval.employeeId, approval.title, approval.description, approval.priority,
          now, now, `approval:${id}`, approval.taskId);
        childTask = this.getTask(childId);
        this.addTaskLog(childId, approval.employeeId, "info", "delegated_task_approved",
          "A user approved this agent hand-off.");
        this.addTaskLog(approval.taskId, null, "info", "delegated_task_created",
          "User approved a delegated task.", { childTaskId: childId, employeeId: approval.employeeId });
      } else {
        this.addTaskLog(approval.taskId, null, "info", "delegation_rejected",
          "User rejected a proposed agent hand-off.", { approvalId: id });
      }
      const stillPending = this.db.prepare(`
        SELECT COUNT(*) AS count FROM approval_requests WHERE task_id = ? AND status = 'pending'
      `).get(approval.taskId) as { count: number };
      if (stillPending.count === 0) {
        this.db.prepare(`
          UPDATE tasks SET status = 'completed', progress = 100, completed_at = ?, updated_at = ?
          WHERE id = ? AND status = 'waiting_approval'
        `).run(now, now, approval.taskId);
        this.addTaskLog(approval.taskId, null, "info", "approval_resolved",
          "All proposed hand-offs were resolved; the manager task is complete.");
      }
      this.db.exec("COMMIT");
      this.emitTask(approval.taskId);
      if (childTask) this.emitTask(childTask.id);
      return {
        approval: this.getApproval(id),
        childTask,
        parentTask: this.getTask(approval.taskId),
      };
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  createReport(employeeId: string, reportType: string, content: string, context: unknown) {
    const report = {
      id: crypto.randomUUID(),
      employeeId,
      reportType,
      content,
      createdAt: new Date().toISOString(),
    };
    this.db.prepare(`
      INSERT INTO reports (id, employee_id, report_type, content, context_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(report.id, report.employeeId, report.reportType, report.content,
      JSON.stringify(context), report.createdAt);
    this.events.emit("report", report);
    return report;
  }

  listReports(limit = 30) {
    return this.db.prepare(`
      SELECT r.id, r.employee_id AS employeeId, e.name AS employeeName,
        r.report_type AS reportType, r.content, r.created_at AS createdAt
      FROM reports r JOIN employees e ON e.id = r.employee_id
      ORDER BY r.created_at DESC LIMIT ?
    `).all(Math.max(1, Math.min(100, limit)));
  }

  getDashboard() {
    const counts = this.db.prepare(`
      SELECT
        COUNT(*) AS total,
        SUM(status IN ('pending', 'assigned', 'running', 'waiting_approval')) AS open,
        SUM(status = 'completed') AS completed,
        SUM(status = 'failed') AS failed,
        SUM(status = 'waiting_approval') AS approvals,
        SUM(status = 'assigned') AS queued,
        SUM(status = 'running') AS running
      FROM tasks
    `).get() as Record<string, number | null>;
    const team = this.db.prepare(`
      SELECT COUNT(*) AS total,
        SUM(CASE WHEN EXISTS (
          SELECT 1 FROM tasks t WHERE t.employee_id = e.id AND t.status IN ('assigned', 'running')
        ) THEN 1 ELSE 0 END) AS busy
      FROM employees e
    `).get() as Record<string, number | null>;
    const socialRow = this.db.prepare(`
      SELECT COUNT(*) AS connected FROM social_accounts WHERE status = 'connected'
    `).get() as { connected: number } | undefined;
    const connectedSocial = Number(socialRow?.connected ?? 0);
    return {
      employees: Number(team.total ?? 0),
      busyEmployees: Number(team.busy ?? 0),
      tasks: {
        total: Number(counts.total ?? 0),
        open: Number(counts.open ?? 0),
        completed: Number(counts.completed ?? 0),
        failed: Number(counts.failed ?? 0),
        approvals: Number(counts.approvals ?? 0),
        queued: Number(counts.queued ?? 0),
        running: Number(counts.running ?? 0),
      },
      socialAccounts: { connected: connectedSocial, status: connectedSocial > 0 ? "connected" : "not_configured" },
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
      recentTaskReports: this.listTasks(20).map((task) => ({
        taskId: task.id,
        employeeId: task.employeeId,
        title: task.title,
        status: task.status,
        summary: task.output?.summary ?? null,
        error: task.status === "failed" ? task.errorDetails : null,
        updatedAt: task.updatedAt,
      })),
      pendingApprovals: this.listApprovals(20).filter((approval) => (approval as { status: string }).status === "pending"),
    };
  }

  close() {
    this.db.close();
  }
}
