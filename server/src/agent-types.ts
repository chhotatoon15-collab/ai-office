import type { Task, TaskPriority } from "./store.js";
import type { AIProvider } from "./ai.js";

export type DelegationRequest = {
  employeeId: string;
  title: string;
  description: string;
  priority: TaskPriority;
};

export type AgentResult = {
  summary: string;
  result: string;
  delegations: DelegationRequest[];
  deniedDelegations: string[];
};

export type AgentExecutionContext = {
  task: Task;
  parentTask?: Task | null;
  officeContext: unknown;
  permissions: string[];
  allowedDelegateIds: string[];
  signal: AbortSignal;
  reportProgress: (progress: number, event: string, message: string) => void;
};

export type AgentHandler = (provider: AIProvider, context: AgentExecutionContext) => Promise<AgentResult>;

export type AgentDefinition = {
  employeeId: string;
  permissions: string[];
  allowedDelegates: string[];
  handler: AgentHandler;
};
