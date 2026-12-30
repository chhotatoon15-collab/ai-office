export type Employee = {
  id: string;
  name: string;
  role: string;
  personality: string;
  voice: string;
  languages: string[];
  skills: string[];
  activeTasks: number;
  state: "idle" | "queued" | "working";
  permissions: string[];
  allowedDelegates: string[];
  executionAvailable: boolean;
};

export type Task = {
  id: string;
  employeeId: string;
  title: string;
  description: string;
  priority: "low" | "normal" | "high" | "urgent";
  status: "pending" | "assigned" | "running" | "waiting_approval" | "completed" | "failed" | "cancelled";
  executionMode: "manual" | "agent";
  createdAt: string;
  updatedAt: string;
  progress: number;
  attemptCount: number;
  maxAttempts: number;
  output: { summary: string; result: string; delegations: Array<{ employeeId: string; title: string; description: string; priority: string }>; deniedDelegations: string[] } | null;
  errorDetails: string | null;
  parentTaskId: string | null;
  startedAt: string | null;
  completedAt: string | null;
  nextAttemptAt: string | null;
};

export type Dashboard = {
  employees: number;
  busyEmployees: number;
  tasks: { total: number; open: number; completed: number; failed: number; approvals: number; queued: number; running: number };
  socialAccounts: { connected: number; status: string };
  recentTasks: Task[];
};

export type Integration = { id: string; name: string; status: string; capabilities: string[] };
export type Approval = {
  id: string;
  taskId: string;
  employeeId: string;
  employeeName: string;
  title: string;
  description: string;
  priority: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  updatedAt: string;
};
export type TaskLog = {
  id: string;
  taskId: string;
  employeeId: string | null;
  employeeName?: string | null;
  taskTitle?: string;
  level: string;
  event: string;
  message: string;
  metadata: unknown;
  createdAt: string;
};
export type ManagerReport = {
  id: string;
  employeeId: string;
  employeeName: string;
  reportType: string;
  content: string;
  createdAt: string;
};

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (response.status === 401) window.dispatchEvent(new Event("aquantix:unauthorized"));
  if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status})`);
  return data;
}
