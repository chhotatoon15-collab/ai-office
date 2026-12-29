import express, { type Request, type Response } from "express";
import { employees } from "./employees.js";
import { askManager, ProviderNotConfiguredError } from "./ai.js";
import { OfficeStore, type TaskPriority, type TaskStatus } from "./store.js";

const priorities = new Set<TaskPriority>(["low", "normal", "high", "urgent"]);
const statuses = new Set<TaskStatus>([
  "pending", "assigned", "running", "waiting_approval", "completed", "failed", "cancelled",
]);
const maxBodyBytes = 1_000_000;

export function createApp(options: {
  store: OfficeStore;
  ai?: { baseUrl?: string; apiKey?: string; model?: string };
  webDist?: string;
}) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: maxBodyBytes }));

  app.get("/api/health", (_req, res) => {
    try {
      options.store.db.prepare("SELECT 1").get();
      res.json({ status: "ok", database: "connected", ai: options.ai?.baseUrl && options.ai?.apiKey && options.ai?.model ? "configured" : "not_configured" });
    } catch {
      res.status(503).json({ status: "error", database: "unavailable" });
    }
  });

  app.get("/api/employees", (_req, res) => res.json(options.store.listEmployees()));
  app.get("/api/dashboard", (_req, res) => res.json(options.store.getDashboard()));
  app.get("/api/tasks", (req, res) => {
    const employeeId = typeof req.query.employeeId === "string" ? req.query.employeeId : null;
    const tasks = options.store.listTasks();
    res.json(employeeId ? tasks.filter((task) => task.employeeId === employeeId) : tasks);
  });

  app.post("/api/tasks", (req, res) => {
    const body = req.body as Record<string, unknown>;
    const employeeId = typeof body.employeeId === "string" ? body.employeeId.trim() : "";
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";
    const priority = body.priority;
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
    const task = options.store.createTask({ employeeId, title, description, priority: priority as TaskPriority });
    res.status(201).json(task);
  });

  app.patch("/api/tasks/:id", (req, res) => {
    const status = (req.body as Record<string, unknown>).status;
    const errorDetails = (req.body as Record<string, unknown>).errorDetails;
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

  app.post("/api/manager/chat", async (req, res) => {
    const message = (req.body as Record<string, unknown>).message;
    if (typeof message !== "string" || !message.trim() || message.length > 5000) {
      res.status(400).json({ error: "Message must be between 1 and 5000 characters." });
      return;
    }
    try {
      res.json({ answer: await askManager(message.trim(), options.store, options.ai ?? {}) });
    } catch (error) {
      if (error instanceof ProviderNotConfiguredError) {
        res.status(503).json({ error: error.message, code: "ai_not_configured" });
        return;
      }
      const message = error instanceof Error ? error.message : "Manager request failed.";
      res.status(message.startsWith("AI provider returned HTTP") ? 502 : 503)
        .json({ error: message, code: "ai_request_failed" });
    }
  });

  app.get("/api/integrations", (_req, res) => {
    res.json([
      { id: "youtube", name: "YouTube", status: "not_configured", capabilities: [] },
      { id: "facebook", name: "Facebook Pages", status: "not_configured", capabilities: [] },
      { id: "instagram", name: "Instagram Professional", status: "not_configured", capabilities: [] },
    ]);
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
      res.status(413).json({ error: "Request body exceeds the 1 MB limit." });
      return;
    }
    console.error("Unhandled API error:", error instanceof Error ? error.message : "unknown");
    res.status(500).json({ error: "Unexpected server error." });
  });
  return app;
}
