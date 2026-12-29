import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AIProvider } from "../src/ai.js";
import { agentRegistry, getAgent } from "../src/agent-registry.js";
import { AgentOrchestrator } from "../src/orchestrator.js";
import { OfficeStore } from "../src/store.js";

const successfulAgentJson = JSON.stringify({
  summary: "Reviewed the requested inputs.",
  result: "A verified, role-specific response.",
  delegations: [],
});

function providerReturning(content: string, beforeResponse?: (call: number) => Response) {
  let callCount = 0;
  const provider = new AIProvider(
    { baseUrl: "https://llm.example/v1", apiKey: "test-key", model: "test-model" },
    async () => {
      callCount += 1;
      return beforeResponse?.(callCount) ?? new Response(JSON.stringify({
        choices: [{ message: { content } }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  );
  return { provider, getCallCount: () => callCount };
}

async function waitForTask(store: OfficeStore, taskId: string, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const task = store.getTask(taskId);
    if (task && ["completed", "waiting_approval", "failed", "cancelled"].includes(task.status)) return task;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Task ${taskId} did not finish within ${timeoutMs}ms.`);
}

describe("registered AI employee handlers", () => {
  it("registers ten distinct handlers with employee-specific execution instructions", async () => {
    const store = new OfficeStore(":memory:");
    const prompts: string[] = [];
    const { provider } = providerReturning(successfulAgentJson, () => new Response(JSON.stringify({
      choices: [{ message: { content: successfulAgentJson } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    try {
      assert.equal(agentRegistry.length, 10);
      assert.equal(new Set(agentRegistry.map((agent) => agent.handler)).size, 10);
      for (const agent of agentRegistry) {
        const task = store.createTask({
          employeeId: agent.employeeId,
          title: `Prepare ${agent.employeeId} response`,
          description: "Use only the supplied office context.",
          priority: "normal",
        });
        const handlerProvider = new AIProvider(
          { baseUrl: "https://llm.example/v1", apiKey: "test-key", model: "test-model" },
          async (_input, init) => {
            const body = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }> };
            prompts.push(body.messages[0]?.content ?? "");
            return new Response(JSON.stringify({ choices: [{ message: { content: successfulAgentJson } }] }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          },
        );
        const output = await agent.handler(handlerProvider, {
          task,
          officeContext: store.getManagerContext(),
          permissions: agent.permissions,
          allowedDelegateIds: agent.allowedDelegates,
          signal: AbortSignal.timeout(1000),
          reportProgress: () => {},
        });
        assert.equal(output.summary, "Reviewed the requested inputs.");
      }
      assert.equal(prompts.length, 10);
      assert.ok(prompts.some((prompt) => prompt.includes("Specialist objective: Analyze supplied video")));
      assert.ok(prompts.some((prompt) => prompt.includes("Specialist objective: Produce original scripts")));
      assert.ok(provider.isConfigured);
    } finally {
      store.close();
    }
  });

  it("filters and records attempted delegation outside the employee permission set", async () => {
    const store = new OfficeStore(":memory:");
    const deniedDelegation = JSON.stringify({
      summary: "Prepared a channel plan.",
      result: "Use a two-week content cadence.",
      delegations: [{
        employeeId: "ishaan",
        title: "Run an unrelated automation",
        description: "This recipient is not authorized for Aarav.",
        priority: "high",
      }],
    });
    const { provider } = providerReturning(deniedDelegation);
    const task = store.createTask({
      employeeId: "aarav",
      title: "Draft channel plan",
      description: "",
      priority: "normal",
    });
    try {
      const aarav = getAgent("aarav");
      assert.ok(aarav);
      const output = await aarav.handler(provider, {
        task,
        officeContext: store.getManagerContext(),
        permissions: store.getAgentPermissions("aarav"),
        allowedDelegateIds: store.getAllowedDelegates("aarav"),
        signal: AbortSignal.timeout(1000),
        reportProgress: () => {},
      });
      assert.deepEqual(output.delegations, []);
      assert.deepEqual(output.deniedDelegations, ["ishaan"]);
    } finally {
      store.close();
    }
  });
});

describe("durable agent queue", () => {
  it("executes a queued task through its assigned employee and persists progress and output", async () => {
    const store = new OfficeStore(":memory:");
    const { provider } = providerReturning(successfulAgentJson);
    const task = store.createTask({
      employeeId: "meera",
      title: "Prepare metadata advice",
      description: "Review the supplied video brief.",
      priority: "high",
      executionMode: "agent",
    });
    const orchestrator = new AgentOrchestrator(store, provider, {
      pollIntervalMs: 5,
      taskTimeoutMs: 1000,
      leaseMs: 1500,
      retryBaseDelayMs: 5,
    });
    try {
      assert.equal(task.status, "assigned");
      orchestrator.start();
      const finished = await waitForTask(store, task.id);
      assert.equal(finished.status, "completed");
      assert.equal(finished.attemptCount, 1);
      assert.equal(finished.output?.summary, "Reviewed the requested inputs.");
      assert.equal(finished.progress, 100);
      const events = store.listTaskLogs(task.id).map((log) => log.event);
      assert.ok(events.includes("execution_started"));
      assert.ok(events.includes("provider_request"));
      assert.ok(events.includes("execution_completed"));
    } finally {
      await orchestrator.stop();
      store.close();
    }
  });

  it("retries a transient provider failure and completes on the next attempt", async () => {
    const store = new OfficeStore(":memory:");
    const { provider, getCallCount } = providerReturning(successfulAgentJson, (call) =>
      call === 1
        ? new Response("do not expose this provider body", { status: 503 })
        : new Response(JSON.stringify({ choices: [{ message: { content: successfulAgentJson } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }));
    const task = store.createTask({
      employeeId: "siya",
      title: "Review a video brief",
      description: "",
      priority: "normal",
      executionMode: "agent",
      maxAttempts: 2,
    });
    const orchestrator = new AgentOrchestrator(store, provider, {
      pollIntervalMs: 5,
      taskTimeoutMs: 1000,
      leaseMs: 1500,
      retryBaseDelayMs: 10,
    });
    try {
      orchestrator.start();
      const finished = await waitForTask(store, task.id);
      assert.equal(finished.status, "completed");
      assert.equal(finished.attemptCount, 2);
      assert.equal(getCallCount(), 2);
      const logs = store.listTaskLogs(task.id);
      assert.ok(logs.some((log) => log.event === "retry_scheduled"));
      assert.ok(logs.every((log) => !log.message.includes("do not expose")));
    } finally {
      await orchestrator.stop();
      store.close();
    }
  });

  it("waits for user approval before creating a delegated agent task", () => {
    const store = new OfficeStore(":memory:");
    const task = store.createTask({
      employeeId: "ananya",
      title: "Prepare next steps",
      description: "",
      priority: "normal",
      executionMode: "agent",
    });
    try {
      const claimed = store.claimNextTask(5000);
      assert.ok(claimed);
      const completed = store.completeAgentTask(task.id, {
        summary: "Recommended a follow-up.",
        result: "Meera should review metadata.",
        delegations: [{
          employeeId: "meera",
          title: "Review metadata",
          description: "Check the supplied title and description.",
          priority: "normal",
        }],
        deniedDelegations: [],
      });
      assert.equal(completed?.status, "waiting_approval");
      const [approval] = store.listApprovals() as Array<{ id: string; status: string }>;
      assert.equal(approval?.status, "pending");
      const resolved = store.resolveApproval(approval!.id, "approve");
      assert.equal(resolved?.childTask?.status, "assigned");
      assert.equal(resolved?.childTask?.parentTaskId, task.id);
      assert.equal(resolved?.parentTask?.status, "completed");
      assert.equal(store.resolveApproval(approval!.id, "approve"), null);
    } finally {
      store.close();
    }
  });
});
