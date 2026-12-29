import type { DatabaseSync } from "node:sqlite";
import { recordAudit } from "./schema.js";

export const WORKFLOW_STAGES = [
  { stage: "idea", label: "Idea", employeeId: "aarav" },
  { stage: "script", label: "Script", employeeId: "aditi" },
  { stage: "video", label: "Video", employeeId: "siya" },
  { stage: "thumbnail", label: "Thumbnail", employeeId: "kabir" },
  { stage: "seo", label: "SEO", employeeId: "meera" },
  { stage: "review", label: "Review", employeeId: "ananya" },
  { stage: "approval", label: "Approval", employeeId: "ananya" },
  { stage: "scheduling", label: "Scheduling", employeeId: "kavya" },
  { stage: "publishing", label: "Publishing", employeeId: "kavya" },
  { stage: "analytics", label: "Analytics", employeeId: "vivaan" },
] as const;

export type WorkflowStageName = (typeof WORKFLOW_STAGES)[number]["stage"];
export type WorkflowStageStatus =
  | "not_started"
  | "in_progress"
  | "revision_requested"
  | "approved"
  | "blocked"
  | "skipped";

export function createWorkflowItem(
  db: DatabaseSync,
  input: {
    title: string;
    description?: string;
    priority?: string;
    platform?: string;
    dueAt?: string | null;
  },
) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(`
      INSERT INTO workflow_items (id, title, description, current_stage, priority, platform, due_at, created_at, updated_at)
      VALUES (?, ?, ?, 'idea', ?, ?, ?, ?, ?)
    `).run(id, input.title, input.description ?? "", input.priority ?? "normal", input.platform ?? "youtube", input.dueAt ?? null, now, now);

    const insertStage = db.prepare(`
      INSERT INTO workflow_stages (
        id, workflow_id, stage, stage_order, employee_id, status, output_summary,
        version, history_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, '', 1, '[]', ?)
    `);
    WORKFLOW_STAGES.forEach((def, idx) => {
      insertStage.run(
        crypto.randomUUID(),
        id,
        def.stage,
        idx,
        def.employeeId,
        idx === 0 ? "in_progress" : "not_started",
        now,
      );
    });
    recordAudit(db, "user", "workflow_created", "workflow", id, { title: input.title });
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return getWorkflowItem(db, id)!;
}

export type WorkflowItem = {
  id: string;
  title: string;
  description: string;
  currentStage: string;
  priority: string;
  platform: string;
  dueAt: string | null;
  createdAt: string;
  updatedAt: string;
  stages: ReturnType<typeof listStagesForWorkflow>;
};

export function listWorkflowItems(db: DatabaseSync): WorkflowItem[] {
  const items = db.prepare(`
    SELECT id, title, description, current_stage AS currentStage, priority, platform,
      due_at AS dueAt, created_at AS createdAt, updated_at AS updatedAt
    FROM workflow_items ORDER BY updated_at DESC
  `).all() as Array<Record<string, unknown>>;
  return items.map((item) => ({
    id: item.id as string,
    title: item.title as string,
    description: item.description as string,
    currentStage: item.currentStage as string,
    priority: item.priority as string,
    platform: item.platform as string,
    dueAt: item.dueAt as string | null,
    createdAt: item.createdAt as string,
    updatedAt: item.updatedAt as string,
    stages: listStagesForWorkflow(db, item.id as string),
  }));
}

export function getWorkflowItem(db: DatabaseSync, id: string): WorkflowItem | null {
  const item = db.prepare(`
    SELECT id, title, description, current_stage AS currentStage, priority, platform,
      due_at AS dueAt, created_at AS createdAt, updated_at AS updatedAt
    FROM workflow_items WHERE id = ?
  `).get(id) as Record<string, unknown> | undefined;
  if (!item) return null;
  return {
    id: item.id as string,
    title: item.title as string,
    description: item.description as string,
    currentStage: item.currentStage as string,
    priority: item.priority as string,
    platform: item.platform as string,
    dueAt: item.dueAt as string | null,
    createdAt: item.createdAt as string,
    updatedAt: item.updatedAt as string,
    stages: listStagesForWorkflow(db, id),
  };
}

function listStagesForWorkflow(db: DatabaseSync, workflowId: string) {
  const rows = db.prepare(`
    SELECT s.id, s.workflow_id AS workflowId, s.stage, s.stage_order AS stageOrder,
      s.employee_id AS employeeId, e.name AS employeeName, s.status,
      s.output_summary AS outputSummary, s.asset_id AS assetId, s.version,
      s.history_json AS historyJson, s.revision_note AS revisionNote,
      s.approved_by AS approvedBy, s.approved_at AS approvedAt,
      s.due_at AS dueAt, s.updated_at AS updatedAt
    FROM workflow_stages s
    JOIN employees e ON e.id = s.employee_id
    WHERE s.workflow_id = ?
    ORDER BY s.stage_order ASC
  `).all(workflowId) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: row.id as string,
    workflowId: row.workflowId as string,
    stage: row.stage as WorkflowStageName,
    stageOrder: Number(row.stageOrder),
    employeeId: row.employeeId as string,
    employeeName: row.employeeName as string,
    status: row.status as WorkflowStageStatus,
    outputSummary: row.outputSummary as string,
    assetId: row.assetId as string | null,
    version: Number(row.version),
    history: JSON.parse((row.historyJson as string) || "[]") as Array<Record<string, unknown>>,
    revisionNote: row.revisionNote as string | null,
    approvedBy: row.approvedBy as string | null,
    approvedAt: row.approvedAt as string | null,
    dueAt: row.dueAt as string | null,
    updatedAt: row.updatedAt as string,
  }));
}

export function updateWorkflowStage(
  db: DatabaseSync,
  workflowId: string,
  stage: WorkflowStageName,
  input: {
    status?: WorkflowStageStatus;
    outputSummary?: string;
    assetId?: string | null;
    revisionNote?: string | null;
    employeeId?: string;
    approvedBy?: string;
    dueAt?: string | null;
  },
) {
  const existing = db.prepare(`
    SELECT * FROM workflow_stages WHERE workflow_id = ? AND stage = ?
  `).get(workflowId, stage) as Record<string, unknown> | undefined;
  if (!existing) return null;

  const now = new Date().toISOString();
  const prevHistory = JSON.parse((existing.history_json as string) || "[]") as Array<Record<string, unknown>>;
  const nextStatus = input.status ?? (existing.status as WorkflowStageStatus);
  const nextSummary = input.outputSummary ?? (existing.output_summary as string);
  const nextAssetId = input.assetId !== undefined ? input.assetId : (existing.asset_id as string | null);
  const nextEmployeeId = input.employeeId ?? (existing.employee_id as string);
  const nextDueAt = input.dueAt !== undefined ? input.dueAt : (existing.due_at as string | null);
  const bumpedVersion = (input.outputSummary !== undefined || input.assetId !== undefined || nextStatus === "revision_requested")
    ? Number(existing.version) + 1
    : Number(existing.version);

  const approvedBy = nextStatus === "approved" ? (input.approvedBy ?? "user") : (existing.approved_by as string | null);
  const approvedAt = nextStatus === "approved" ? now : (existing.approved_at as string | null);
  const revisionNote = input.revisionNote !== undefined ? input.revisionNote : (existing.revision_note as string | null);

  const entry = {
    version: bumpedVersion,
    status: nextStatus,
    outputSummary: nextSummary.slice(0, 500),
    revisionNote,
    actor: input.approvedBy ?? "user",
    at: now,
  };
  const history = [...prevHistory.slice(-24), entry];

  db.prepare(`
    UPDATE workflow_stages SET
      employee_id = ?, status = ?, output_summary = ?, asset_id = ?,
      version = ?, history_json = ?, revision_note = ?,
      approved_by = ?, approved_at = ?, due_at = ?, updated_at = ?
    WHERE workflow_id = ? AND stage = ?
  `).run(
    nextEmployeeId, nextStatus, nextSummary, nextAssetId,
    bumpedVersion, JSON.stringify(history), revisionNote,
    approvedBy, approvedAt, nextDueAt, now,
    workflowId, stage,
  );

  // Advance current_stage pointer to first non-approved/non-skipped stage.
  const stages = listStagesForWorkflow(db, workflowId);
  const active = stages.find((s) => !["approved", "skipped"].includes(s.status)) ?? stages[stages.length - 1];
  if (active && nextStatus === "approved" && active.status === "not_started") {
    db.prepare("UPDATE workflow_stages SET status = 'in_progress', updated_at = ? WHERE id = ?").run(now, active.id);
  }
  db.prepare("UPDATE workflow_items SET current_stage = ?, updated_at = ? WHERE id = ?")
    .run(active?.stage ?? "analytics", now, workflowId);

  recordAudit(db, input.approvedBy ?? "user", `workflow_stage_${nextStatus}`, "workflow_stage", `${workflowId}:${stage}`, {
    version: bumpedVersion,
    revisionNote,
  });
  return getWorkflowItem(db, workflowId);
}

export function detectPipelineDelays(db: DatabaseSync) {
  const now = Date.now();
  const staleThresholdMs = 24 * 3600_000;
  const items = listWorkflowItems(db);
  const alerts: Array<{
    workflowId: string;
    workflowTitle: string;
    stage: string;
    employeeName: string;
    reason: string;
    severity: "high" | "medium";
  }> = [];

  for (const item of items) {
    for (const s of item.stages) {
      if (s.status === "blocked") {
        alerts.push({
          workflowId: item.id as string,
          workflowTitle: item.title as string,
          stage: s.stage,
          employeeName: s.employeeName,
          reason: s.revisionNote || "Stage is marked blocked.",
          severity: "high",
        });
      } else if (s.status === "revision_requested") {
        alerts.push({
          workflowId: item.id as string,
          workflowTitle: item.title as string,
          stage: s.stage,
          employeeName: s.employeeName,
          reason: s.revisionNote || "Revision requested; waiting for update.",
          severity: "medium",
        });
      } else if (s.dueAt && !["approved", "skipped"].includes(s.status) && Date.parse(s.dueAt) < now) {
        alerts.push({
          workflowId: item.id as string,
          workflowTitle: item.title as string,
          stage: s.stage,
          employeeName: s.employeeName,
          reason: `Overdue since ${s.dueAt}.`,
          severity: "high",
        });
      } else if (s.status === "in_progress" && (now - Date.parse(s.updatedAt)) > staleThresholdMs) {
        alerts.push({
          workflowId: item.id as string,
          workflowTitle: item.title as string,
          stage: s.stage,
          employeeName: s.employeeName,
          reason: "In progress for more than 24 hours without an update.",
          severity: "medium",
        });
      }
    }
  }
  return alerts;
}
