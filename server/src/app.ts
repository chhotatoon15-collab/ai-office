import { createHash } from "node:crypto";
import express, { type Request, type Response } from "express";
import { AIProvider, AIProviderError, ProviderNotConfiguredError, askManager } from "./ai.js";
import { getAgent } from "./agent-registry.js";
import { AgentOrchestrator } from "./orchestrator.js";
import { employees } from "./employees.js";
import { registerAuth } from "./auth.js";
import { registerExtendedRoutes } from "./routes.js";
import { StorageManager, TokenCipher } from "./security.js";
import { SocialService } from "./social.js";
import { VoiceEngine } from "./voice.js";
import { OfficeStore, type TaskExecutionMode, type TaskPriority, type TaskStatus } from "./store.js";

const priorities = new Set<TaskPriority>(["low", "normal", "high", "urgent"]);
const statuses = new Set<TaskStatus>([
  "pending", "assigned", "running", "waiting_approval", "completed", "failed", "cancelled",
]);
const executionModes = new Set<TaskExecutionMode>(["manual", "agent"]);
const reportTypes = new Set(["daily", "morning", "evening"]);
const maxBodyBytes = 10_000_000;

function bodyRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function createApp(options: {
  store: OfficeStore;
  ai?: { baseUrl?: string; apiKey?: string; model?: string };
  provider?: AIProvider;
  orchestrator?: AgentOrchestrator;
  agentMaxAttempts?: number;
  webDist?: string;
  cipher?: TokenCipher;
  storage?: StorageManager;
  social?: SocialService;
  voiceEngine?: VoiceEngine;
  adminPassword?: string;
  secureCookies?: boolean;
}) {
  const app = express();
  const provider = options.provider ?? new AIProvider(options.ai ?? {});
  const cipher = options.cipher ?? new TokenCipher(process.env.TOKEN_ENCRYPTION_KEY);
  const storage = options.storage ?? new StorageManager(process.env.STORAGE_DIR);
  const social = options.social ?? new SocialService({ db: options.store.db, cipher });
  const voiceEngine = options.voiceEngine ?? new VoiceEngine();
  app.disable("x-powered-by");
  // Auth runs before body parsing so anonymous requests never get a large body buffered.
  registerAuth(app, { db: options.store.db, password: options.adminPassword, secureCookies: options.secureCookies });
  app.use(express.json({ limit: maxBodyBytes }));

  app.get("/api/health", (_req, res) => {
    try {
      options.store.db.prepare("SELECT 1").get();
      res.json({
        status: "ok",
        database: "connected",
        ai: provider.configurationStatus,
        aiProvider: provider.provider,
        aiModel: provider.model ?? null,
        tokenEncryption: cipher.status,
        agentWorker: !options.orchestrator?.isRunning
          ? "stopped"
          : provider.isConfigured ? "running" : "waiting_for_provider",
      });
    } catch {
      res.status(503).json({ status: "error", database: "unavailable" });
    }
  });

  app.get("/api/events", (req, res) => {
    res.status(200).set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    res.write(`event: ready\ndata: ${JSON.stringify({ connected: true })}\n\n`);
    const sendTask = (task: unknown) => res.write(`event: task\ndata: ${JSON.stringify(task)}\n\n`);
    const sendLog = (log: unknown) => res.write(`event: task-log\ndata: ${JSON.stringify(log)}\n\n`);
    const sendReport = (report: unknown) => res.write(`event: report\ndata: ${JSON.stringify(report)}\n\n`);
    const sendSocial = (data: unknown) => res.write(`event: social\ndata: ${JSON.stringify(data)}\n\n`);
    const sendWorkflow = (data: unknown) => res.write(`event: workflow\ndata: ${JSON.stringify(data)}\n\n`);
    const sendMeeting = (data: unknown) => res.write(`event: meeting\ndata: ${JSON.stringify(data)}\n\n`);
    const sendMeetingMsg = (data: unknown) => res.write(`event: meeting-message\ndata: ${JSON.stringify(data)}\n\n`);
    options.store.events.on("task", sendTask);
    options.store.events.on("task-log", sendLog);
    options.store.events.on("report", sendReport);
    options.store.events.on("social", sendSocial);
    options.store.events.on("workflow", sendWorkflow);
    options.store.events.on("meeting", sendMeeting);
    options.store.events.on("meeting-message", sendMeetingMsg);
    const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), 20_000);
    res.on("close", () => {
      clearInterval(heartbeat);
      options.store.events.off("task", sendTask);
      options.store.events.off("task-log", sendLog);
      options.store.events.off("report", sendReport);
      options.store.events.off("social", sendSocial);
      options.store.events.off("workflow", sendWorkflow);
      options.store.events.off("meeting", sendMeeting);
      options.store.events.off("meeting-message", sendMeetingMsg);
    });
  });

  registerExtendedRoutes(app, { store: options.store, provider, cipher, storage, social, voiceEngine });

  app.get("/api/employees", (_req, res) => {
    res.json(options.store.listEmployees().map((employee) => {
      const agent = getAgent(employee.id);
      return {
        ...employee,
        permissions: options.store.getAgentPermissions(employee.id),
        allowedDelegates: options.store.getAllowedDelegates(employee.id),
        executionAvailable: Boolean(agent && provider.isConfigured),
      };
    }));
  });
  app.get("/api/dashboard", (_req, res) => res.json(options.store.getDashboard()));
  app.get("/api/tasks", (req, res) => {
    const employeeId = typeof req.query.employeeId === "string" ? req.query.employeeId : undefined;
    if (employeeId && !employees.some((employee) => employee.id === employeeId)) {
      res.status(400).json({ error: "Unknown employee." });
      return;
    }
    const limit = typeof req.query.limit === "string" && /^\d+$/.test(req.query.limit)
      ? Number(req.query.limit)
      : 100;
    res.json(options.store.listTasks(limit, employeeId));
  });
  app.get("/api/activity", (_req, res) => res.json(options.store.listActivity()));
  app.get("/api/tasks/:id", (req, res) => {
    const task = options.store.getTask(req.params.id);
    if (!task) {
      res.status(404).json({ error: "Task not found." });
      return;
    }
    res.json(task);
  });
  app.get("/api/tasks/:id/logs", (req, res) => {
    if (!options.store.getTask(req.params.id)) {
      res.status(404).json({ error: "Task not found." });
      return;
    }
    res.json(options.store.listTaskLogs(req.params.id));
  });

  app.post("/api/tasks", (req, res) => {
    const body = bodyRecord(req.body);
    const employeeId = typeof body.employeeId === "string" ? body.employeeId.trim() : "";
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";
    const priority = body.priority;
    const executionMode = body.executionMode === undefined ? "manual" : body.executionMode;
    const idempotencyKey = req.get("Idempotency-Key")?.trim() || null;
    if (!employees.some((employee) => employee.id === employeeId)) {
      res.status(400).json({ error: "Select a registered employee." });
      return;
    }
    if (!title || title.length > 160) {
      res.status(400).json({ error: "Task title must be between 1 and 160 characters." });
      return;
    }
    if (description.length > 2000) {
      res.status(400).json({ error: "Task description must be 2000 characters or fewer." });
      return;
    }
    if (typeof priority !== "string" || !priorities.has(priority as TaskPriority)) {
      res.status(400).json({ error: "Choose a valid task priority." });
      return;
    }
    if (typeof executionMode !== "string" || !executionModes.has(executionMode as TaskExecutionMode)) {
      res.status(400).json({ error: "Choose manual tracking or agent execution." });
      return;
    }
    if (idempotencyKey && (idempotencyKey.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(idempotencyKey))) {
      res.status(400).json({ error: "Idempotency-Key must use 1–128 letters, digits, dot, underscore, colon, or hyphen." });
      return;
    }
    if (executionMode === "agent" && !provider.isConfigured) {
      res.status(503).json({
        error: "Agent execution is unavailable. Configure AI_BASE_URL, AI_API_KEY, and AI_MODEL on the server.",
        code: "ai_not_configured",
      });
      return;
    }

    const normalized = {
      employeeId,
      title,
      description,
      priority: priority as TaskPriority,
      executionMode: executionMode as TaskExecutionMode,
    };
    const requestHash = createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
    if (idempotencyKey) {
      const existing = options.store.findTaskByIdempotencyKey(idempotencyKey);
      if (existing) {
        const existingHash = options.store.getTaskRequestHash(idempotencyKey);
        if (existingHash !== requestHash) {
          res.status(409).json({ error: "This Idempotency-Key was already used for a different task." });
          return;
        }
        res.setHeader("Idempotent-Replay", "true");
        res.status(200).json(existing);
        return;
      }
    }
    const task = options.store.createTask({
      ...normalized,
      idempotencyKey,
      requestHash,
      maxAttempts: options.agentMaxAttempts,
    });
    res.status(201).json(task);
  });

  app.patch("/api/tasks/:id", (req, res) => {
    const existing = options.store.getTask(req.params.id);
    if (!existing) {
      res.status(404).json({ error: "Task not found." });
      return;
    }
    if (existing.executionMode === "agent") {
      res.status(409).json({ error: "Agent task status is controlled by execution. Use retry or cancel actions instead." });
      return;
    }
    const body = bodyRecord(req.body);
    const status = body.status;
    const errorDetails = body.errorDetails;
    if (typeof status !== "string" || !statuses.has(status as TaskStatus)) {
      res.status(400).json({ error: "Choose a valid task status." });
      return;
    }
    if (errorDetails !== undefined && errorDetails !== null && typeof errorDetails !== "string") {
      res.status(400).json({ error: "Error details must be text." });
      return;
    }
    const task = options.store.updateTaskStatus(
      req.params.id,
      status as TaskStatus,
      typeof errorDetails === "string" ? errorDetails.slice(0, 2000) : null,
    );
    if (!task) {
      res.status(404).json({ error: "Task not found." });
      return;
    }
    res.json(task);
  });

  app.post("/api/tasks/:id/retry", (req, res) => {
    if (!provider.isConfigured) {
      res.status(503).json({ error: "Cannot retry without an AI provider.", code: "ai_not_configured" });
      return;
    }
    const task = options.store.retryFailedTask(req.params.id);
    if (!task) {
      res.status(409).json({ error: "Only failed agent tasks can be retried." });
      return;
    }
    res.json(task);
  });

  app.post("/api/tasks/:id/cancel", (req, res) => {
    const task = options.store.cancelAgentTask(req.params.id);
    if (!task) {
      res.status(409).json({ error: "Only queued or running agent tasks can be cancelled." });
      return;
    }
    options.orchestrator?.cancelTask(task.id);
    res.json(task);
  });

  app.get("/api/approvals", (_req, res) => res.json(options.store.listApprovals()));
  app.post("/api/approvals/:id", (req, res) => {
    const action = bodyRecord(req.body).action;
    if (action !== "approve" && action !== "reject") {
      res.status(400).json({ error: "Choose approve or reject." });
      return;
    }
    const approval = options.store.getApproval(req.params.id);
    if (!approval) {
      res.status(404).json({ error: "Approval request not found." });
      return;
    }
    if (approval.status !== "pending") {
      res.status(409).json({ error: "This approval request has already been resolved." });
      return;
    }
    if (action === "approve") {
      if (!provider.isConfigured) {
        res.status(503).json({ error: "Cannot queue approved work without an AI provider.", code: "ai_not_configured" });
        return;
      }
      const parent = options.store.getTask(approval.taskId);
      const allowed = parent && options.store.getAllowedDelegates(parent.employeeId).includes(approval.employeeId);
      if (!allowed) {
        res.status(403).json({ error: "The proposing agent is not authorized to delegate to this employee." });
        return;
      }
    }
    const resolved = options.store.resolveApproval(req.params.id, action);
    if (!resolved) {
      res.status(409).json({ error: "Approval was resolved by another request." });
      return;
    }
    res.json(resolved);
  });

  app.get("/api/manager/reports", (_req, res) => res.json(options.store.listReports()));
  app.post("/api/manager/reports", async (req, res) => {
    const reportType = bodyRecord(req.body).type;
    if (typeof reportType !== "string" || !reportTypes.has(reportType)) {
      res.status(400).json({ error: "Choose a daily, morning, or evening report." });
      return;
    }
    if (!provider.isConfigured) {
      res.status(503).json({ error: "Manager reports need a configured AI provider.", code: "ai_not_configured" });
      return;
    }
    const context = options.store.getManagerContext();
    const employee = employees.find((candidate) => candidate.id === "ananya")!;
    try {
      const content = await provider.complete(
        `${employee.systemInstruction}
Write a ${reportType} office report using only the verified task and employee data in the supplied context. Mention pending approvals, retries, and failures explicitly. Do not invent activity, analytics, employee statements, or completions.`,
        JSON.stringify(context),
      );
      res.status(201).json(options.store.createReport("ananya", reportType, content, context));
    } catch (error) {
      sendAIError(res, error);
    }
  });

  app.post("/api/manager/chat", async (req, res) => {
    const message = bodyRecord(req.body).message;
    if (typeof message !== "string" || !message.trim() || message.length > 5000) {
      res.status(400).json({ error: "Message must be between 1 and 5000 characters." });
      return;
    }
    try {
      res.json({ answer: await askManager(message.trim(), options.store, provider) });
    } catch (error) {
      sendAIError(res, error);
    }
  });

  app.get("/api/integrations", (_req, res) => {
    res.json(social.getPlatformConfigs().map((p) => ({
      id: p.id,
      name: p.name,
      status: p.status,
      capabilities: p.capabilities,
      configured: p.configured,
      requiredEnv: p.requiredEnv,
      limitations: p.limitations,
    })));
  });

  if (options.webDist) {
    app.use(express.static(options.webDist));
    app.get("*path", (req, res, next) => {
      if (req.path.startsWith("/api/")) return next();
      res.sendFile("index.html", { root: options.webDist }, (error) => {
        if (error) next(error);
      });
    });
  }

  app.use((error: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    if (error instanceof SyntaxError) {
      res.status(400).json({ error: "Request body contains invalid JSON." });
      return;
    }
    if (error instanceof Error && error.message.includes("request entity too large")) {
      res.status(413).json({ error: "Request body is too large." });
      return;
    }
    if (error instanceof AIProviderError || error instanceof ProviderNotConfiguredError) {
      sendAIError(res, error);
      return;
    }
    console.error("Unhandled API error:", error instanceof Error ? error.message : "unknown");
    res.status(500).json({ error: "Unexpected server error." });
  });
  return app;
}

function sendAIError(res: Response, error: unknown) {
  if (error instanceof ProviderNotConfiguredError) {
    res.status(503).json({ error: error.message, code: "ai_not_configured" });
    return;
  }
  if (error instanceof AIProviderError) {
    res.status(error.status === 429 ? 429 : error.status && error.status >= 500 ? 502 : 503)
      .json({ error: error.message, code: error.retryable ? "ai_provider_retryable" : "ai_provider_error" });
    return;
  }
  res.status(503).json({
    error: error instanceof Error ? error.message : "Manager request failed.",
    code: "ai_request_failed",
  });
}
