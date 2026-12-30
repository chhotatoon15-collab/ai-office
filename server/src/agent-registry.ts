import { AIProvider, AIProviderError } from "./ai.js";
import type { AgentDefinition, AgentExecutionContext, AgentResult } from "./agent-types.js";
import { employees } from "./employees.js";
import type { TaskPriority } from "./store.js";

const priorities = new Set<TaskPriority>(["low", "normal", "high", "urgent"]);
const delegatedTo: Record<string, string[]> = {
  ananya: ["aarav", "siya", "kabir", "meera", "rohan", "kavya", "vivaan", "aditi", "ishaan"],
  aarav: ["meera", "aditi"],
  siya: ["kabir", "aditi"],
  kabir: ["meera"],
  meera: ["aditi"],
  rohan: ["ananya"],
  kavya: ["siya", "kabir", "meera"],
  vivaan: ["aarav", "meera"],
  aditi: ["siya", "kabir"],
  ishaan: ["ananya", "kavya", "vivaan"],
};

function handlerFor(employeeId: string, objective: string) {
  return async (provider: AIProvider, context: AgentExecutionContext): Promise<AgentResult> => {
    const employee = employees.find((candidate) => candidate.id === employeeId);
    if (!employee) throw new Error(`Employee ${employeeId} is not registered.`);

    context.reportProgress(35, "provider_request", `Sending task to ${employee.name}'s configured AI handler.`);
    const response = await provider.complete(
      `${employee.personality}. You are ${employee.name}, ${employee.role}. ${employee.systemInstruction}

Specialist objective: ${objective}
You may only read the supplied office/task context, produce your assigned result, and request internal task delegations listed in your allowed permissions. You cannot publish, message, modify accounts, or claim work not evidenced in context.

Return only a JSON object with this shape:
{"summary":"brief factual outcome","result":"useful task output","delegations":[{"employeeId":"registered id","title":"task title","description":"specific delegated work","priority":"low|normal|high|urgent"}]}
Use an empty delegations array unless another specialist is genuinely needed. Do not include markdown fences.`,
      JSON.stringify({
        task: {
          id: context.task.id,
          title: context.task.title,
          description: context.task.description,
          priority: context.task.priority,
          attempt: context.task.attemptCount,
        },
        parentTask: context.parentTask
          ? {
              employeeId: context.parentTask.employeeId,
              title: context.parentTask.title,
              description: context.parentTask.description,
              result: context.parentTask.output?.result ?? null,
            }
          : null,
        verifiedOfficeContext: context.officeContext,
        permissions: context.permissions,
        allowedDelegateIds: context.allowedDelegateIds,
      }),
      { signal: context.signal, json: true },
    );
    context.reportProgress(78, "validating_result", "Checking the agent result and requested hand-offs.");
    return parseResult(response, context.allowedDelegateIds);
  };
}

function parseResult(response: string, allowedDelegates: string[]): AgentResult {
  let value: unknown;
  try {
    value = JSON.parse(response);
  } catch {
    throw new AIProviderError("Agent response was not valid JSON.", false);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AIProviderError("Agent response did not match the required result shape.", false);
  }
  const record = value as Record<string, unknown>;
  if (typeof record.summary !== "string" || !record.summary.trim() || record.summary.length > 1000) {
    throw new AIProviderError("Agent response is missing a valid summary.", false);
  }
  if (typeof record.result !== "string" || !record.result.trim() || record.result.length > 20_000) {
    throw new AIProviderError("Agent response is missing a valid result.", false);
  }
  if (!Array.isArray(record.delegations) || record.delegations.length > 3) {
    throw new AIProviderError("Agent response contains an invalid delegation list.", false);
  }
  const delegations: AgentResult["delegations"] = [];
  const deniedDelegations: string[] = [];
  for (const raw of record.delegations) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new AIProviderError("Agent response contains an invalid delegation request.", false);
    }
    const item = raw as Record<string, unknown>;
    if (typeof item.employeeId !== "string" || typeof item.title !== "string" || typeof item.description !== "string") {
      throw new AIProviderError("Agent delegation is missing required fields.", false);
    }
    if (!allowedDelegates.includes(item.employeeId)) {
      deniedDelegations.push(item.employeeId);
      continue;
    }
    if (!employees.some((employee) => employee.id === item.employeeId)
      || !item.title.trim() || item.title.length > 160
      || item.description.length > 2000) {
      throw new AIProviderError("Agent delegation contains invalid task details.", false);
    }
    const priority = typeof item.priority === "string" && priorities.has(item.priority as TaskPriority)
      ? item.priority as TaskPriority
      : "normal";
    delegations.push({
      employeeId: item.employeeId,
      title: item.title.trim(),
      description: item.description.trim(),
      priority,
    });
  }
  return {
    summary: record.summary.trim(),
    result: record.result.trim(),
    delegations,
    deniedDelegations,
  };
}

const objectives: Record<string, string> = {
  ananya: "Coordinate the office using task records and verified specialist outputs; explain blockers and propose the smallest useful next step.",
  aarav: "Translate the request into an audience-aware, platform-conscious strategy; label assumptions and identify measurable inputs still needed.",
  siya: "Analyze supplied video facts or a user brief, then produce a practical editing or video-review plan. Do not claim to have edited media.",
  kabir: "Create an original thumbnail design brief with composition, hierarchy, readable copy, and honest visual direction. Do not claim an image was rendered.",
  meera: "Prepare transparent metadata and discoverability recommendations from supplied content. Do not invent search volume or ranking data.",
  rohan: "Classify supplied community context and draft a respectful response or moderation recommendation. Never send or delete content.",
  kavya: "Create a publishing checklist or schedule proposal. Publishing is not available in this milestone; do not claim a post was published.",
  vivaan: "Interpret only supplied analytics values, identify missing metrics, and separate measured values from calculations or assumptions.",
  aditi: "Produce original scripts, hooks, captions, or dialogue matching the supplied audience, language, tone, and format.",
  ishaan: "Design a safe, auditable automation or diagnose a supplied failure. Do not execute external side effects.",
};

const handlers: Record<string, AgentDefinition["handler"]> = {
  ananya: handlerFor("ananya", objectives.ananya!),
  aarav: handlerFor("aarav", objectives.aarav!),
  siya: handlerFor("siya", objectives.siya!),
  kabir: handlerFor("kabir", objectives.kabir!),
  meera: handlerFor("meera", objectives.meera!),
  rohan: handlerFor("rohan", objectives.rohan!),
  kavya: handlerFor("kavya", objectives.kavya!),
  vivaan: handlerFor("vivaan", objectives.vivaan!),
  aditi: handlerFor("aditi", objectives.aditi!),
  ishaan: handlerFor("ishaan", objectives.ishaan!),
};

export const agentRegistry: AgentDefinition[] = employees.map((employee) => {
  const canDelegate = (delegatedTo[employee.id] ?? []).length > 0;
  const handler = handlers[employee.id];
  if (!handler) throw new Error(`Agent handler is missing for ${employee.id}.`);
  return {
    employeeId: employee.id,
    permissions: ["read:office", "write:own_result", ...(canDelegate ? ["request:delegation"] : [])],
    allowedDelegates: delegatedTo[employee.id] ?? [],
    handler,
  };
});

export function getAgent(employeeId: string): AgentDefinition | undefined {
  return agentRegistry.find((agent) => agent.employeeId === employeeId);
}

export type { AgentExecutionContext, AgentResult };
