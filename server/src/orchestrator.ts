import { AIProvider, AIProviderError } from "./ai.js";
import { getAgent } from "./agent-registry.js";
import { OfficeStore, type Task } from "./store.js";

type OrchestratorOptions = {
  pollIntervalMs?: number;
  taskTimeoutMs?: number;
  leaseMs?: number;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
};

export class AgentOrchestrator {
  private readonly pollIntervalMs: number;
  private readonly taskTimeoutMs: number;
  private readonly leaseMs: number;
  private readonly retryBaseDelayMs: number;
  private readonly retryMaxDelayMs: number;
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private controller: AbortController | undefined;
  private activeTaskId: string | undefined;
  private stopped = true;

  constructor(
    private readonly store: OfficeStore,
    private readonly provider: AIProvider,
    options: OrchestratorOptions = {},
  ) {
    this.pollIntervalMs = options.pollIntervalMs ?? 500;
    this.taskTimeoutMs = options.taskTimeoutMs ?? 30_000;
    this.leaseMs = options.leaseMs ?? this.taskTimeoutMs + 5_000;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 1_000;
    this.retryMaxDelayMs = options.retryMaxDelayMs ?? 30_000;
  }

  get isRunning() {
    return !this.stopped;
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.store.recoverExpiredTasks();
    this.timer = setInterval(() => this.pump(), this.pollIntervalMs);
    this.timer.unref();
    this.pump();
  }

  async stop() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.controller?.abort();
    await this.running;
  }

  cancelTask(taskId: string) {
    if (this.activeTaskId === taskId) this.controller?.abort(new Error("Task was cancelled by the user."));
  }

  private pump() {
    if (this.stopped || this.running) return;
    // A lease can expire long after startup (crash followed by a quick restart), so check on every idle tick.
    this.store.recoverExpiredTasks();
    if (!this.provider.isConfigured) return;
    this.running = this.processNextTask().finally(() => {
      this.running = undefined;
    });
  }

  private async processNextTask() {
    let task: Task | null;
    try {
      task = this.store.claimNextTask(this.leaseMs);
    } catch (error) {
      console.error("Could not claim agent task:", error instanceof Error ? error.message : "unknown error");
      return;
    }
    if (!task) return;

    const agent = getAgent(task.employeeId);
    const permissions = this.store.getAgentPermissions(task.employeeId);
    if (!agent || !permissions.includes("read:office") || !permissions.includes("write:own_result")) {
      this.store.failTask(task.id, "The assigned employee is missing required execution permissions.", false, 0);
      return;
    }

    this.activeTaskId = task.id;
    const controller = new AbortController();
    this.controller = controller;
    const timeout = setTimeout(() => controller.abort(new Error("Agent task timeout.")), this.taskTimeoutMs);
    timeout.unref();
    try {
      const result = await agent.handler(this.provider, {
        task,
        parentTask: task.parentTaskId ? this.store.getTask(task.parentTaskId) : null,
        officeContext: this.store.getManagerContext(),
        permissions,
        allowedDelegateIds: permissions.includes("request:delegation")
          ? this.store.getAllowedDelegates(task.employeeId)
          : [],
        signal: controller.signal,
        reportProgress: (progress, event, message) => {
          this.store.updateTaskProgress(task!.id, progress, event, message);
        },
      });
      this.store.completeAgentTask(task.id, result);
    } catch (error) {
      const retryable = error instanceof AIProviderError && error.retryable;
      const message = error instanceof Error ? error.message : "Agent execution failed.";
      const delay = Math.min(this.retryMaxDelayMs, this.retryBaseDelayMs * (2 ** Math.max(0, task.attemptCount - 1)));
      this.store.failTask(task.id, message, retryable, delay);
    } finally {
      clearTimeout(timeout);
      if (this.controller === controller) this.controller = undefined;
      if (this.activeTaskId === task.id) this.activeTaskId = undefined;
    }
  }
}
