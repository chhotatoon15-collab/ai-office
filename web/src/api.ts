export type Employee = {
  id: string;
  name: string;
  role: string;
  personality: string;
  voice: string;
  languages: string[];
  skills: string[];
  activeTasks: number;
};

export type Task = {
  id: string;
  employeeId: string;
  title: string;
  description: string;
  priority: "low" | "normal" | "high" | "urgent";
  status: "pending" | "assigned" | "running" | "waiting_approval" | "completed" | "failed" | "cancelled";
  createdAt: string;
  updatedAt: string;
  errorDetails: string | null;
};

export type Dashboard = {
  employees: number;
  busyEmployees: number;
  tasks: { total: number; open: number; completed: number; failed: number; approvals: number };
  socialAccounts: { connected: number; status: string };
  recentTasks: Task[];
};

export type Integration = { id: string; name: string; status: string; capabilities: string[] };

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status})`);
  return data;
}
