import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  api,
  type Approval,
  type Dashboard,
  type Employee,
  type Integration,
  type ManagerReport,
  type Task,
  type TaskLog,
} from "../api.js";

type Page = "dashboard" | "employees" | "tasks" | "social" | "settings";
const pageItems: Array<{ id: Page; label: string; icon: string }> = [
  { id: "dashboard", label: "Dashboard", icon: "⌂" },
  { id: "employees", label: "AI employees", icon: "✳" },
  { id: "tasks", label: "Tasks & approvals", icon: "✓" },
  { id: "social", label: "Social accounts", icon: "◉" },
  { id: "settings", label: "Configuration", icon: "⚙" },
];
const taskStatusLabel: Record<Task["status"], string> = {
  pending: "Pending",
  assigned: "Assigned",
  running: "Running",
  waiting_approval: "Waiting approval",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
};

function initials(name: string) {
  return `${name[0] ?? ""}${name.at(-1) ?? ""}`.toUpperCase();
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    .format(new Date(value));
}

export function App() {
  const [page, setPage] = useState<Page>("dashboard");
  const [mobileNav, setMobileNav] = useState(false);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [integrations, setIntegrations] = useState<Integration[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [activity, setActivity] = useState<TaskLog[]>([]);
  const [reports, setReports] = useState<ManagerReport[]>([]);
  const [selectedTask, setSelectedTask] = useState<Task | null>(null);
  const [taskLogs, setTaskLogs] = useState<TaskLog[]>([]);
  const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);
  const [health, setHealth] = useState<{ ai: string; database: string } | null>(null);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [reportError, setReportError] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const [busy, setBusy] = useState(true);
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [chatText, setChatText] = useState("");
  const [chatAnswer, setChatAnswer] = useState("");
  const [chatError, setChatError] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);

  const refresh = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const [dashboardData, employeeData, taskData, integrationData, healthData] = await Promise.all([
        api<Dashboard>("/api/dashboard"),
        api<Employee[]>("/api/employees"),
        api<Task[]>("/api/tasks"),
        api<Integration[]>("/api/integrations"),
        api<{ ai: string; database: string }>("/api/health"),
      ]);
      const [approvalData, activityData, reportData] = await Promise.all([
        api<Approval[]>("/api/approvals"),
        api<TaskLog[]>("/api/activity"),
        api<ManagerReport[]>("/api/manager/reports"),
      ]);
      setDashboard(dashboardData);
      setEmployees(employeeData);
      setTasks(taskData);
      setIntegrations(integrationData);
      setApprovals(approvalData);
      setActivity(activityData);
      setReports(reportData);
      setHealth(healthData);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load office data.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const stream = new EventSource("/api/events");
    stream.addEventListener("task", () => { void refresh(); });
    stream.addEventListener("task-log", (event) => {
      try {
        const log = JSON.parse((event as MessageEvent<string>).data) as TaskLog;
        setActivity((current) => [log, ...current.filter((item) => item.id !== log.id)].slice(0, 30));
      } catch {
        setError("A live activity update could not be read. Refresh the office to reload task records.");
      }
    });
    stream.addEventListener("report", () => { void refresh(); });
    return () => stream.close();
  }, [refresh]);

  const activePage = useMemo(() => pageItems.find((item) => item.id === page)?.label ?? "Dashboard", [page]);

  async function submitTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    setFormError("");
    try {
      await api<Task>("/api/tasks", {
        method: "POST",
        headers: { "Idempotency-Key": String(formData.get("idempotencyKey")) },
        body: JSON.stringify({
          employeeId: formData.get("employeeId"),
          title: formData.get("title"),
          description: formData.get("description"),
          priority: formData.get("priority"),
          executionMode: formData.get("executionMode"),
        }),
      });
      setShowTaskForm(false);
      await refresh();
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : "Task could not be created.");
    }
  }

  async function updateStatus(task: Task, status: Task["status"]) {
    try {
      await api<Task>(`/api/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Task status could not be updated.");
    }
  }

  async function retryTask(task: Task) {
    try {
      await api<Task>(`/api/tasks/${task.id}/retry`, { method: "POST" });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Task could not be retried.");
    }
  }

  async function cancelTask(task: Task) {
    try {
      await api<Task>(`/api/tasks/${task.id}/cancel`, { method: "POST" });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Task could not be cancelled.");
    }
  }

  async function resolveApproval(approval: Approval, action: "approve" | "reject") {
    try {
      await api(`/api/approvals/${approval.id}`, {
        method: "POST",
        body: JSON.stringify({ action }),
      });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Approval could not be updated.");
    }
  }

  async function openTaskDetails(task: Task) {
    setSelectedTask(task);
    try {
      setTaskLogs(await api<TaskLog[]>(`/api/tasks/${task.id}/logs`));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Task history could not be loaded.");
      setTaskLogs([]);
    }
  }

  async function generateReport(type: string) {
    setReportBusy(true);
    setReportError("");
    try {
      await api<ManagerReport>("/api/manager/reports", {
        method: "POST",
        body: JSON.stringify({ type }),
      });
      await refresh();
    } catch (cause) {
      setReportError(cause instanceof Error ? cause.message : "Ananya's report could not be generated.");
    } finally {
      setReportBusy(false);
    }
  }

  async function sendChat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!chatText.trim() || chatBusy) return;
    setChatBusy(true);
    setChatError("");
    setChatAnswer("");
    try {
      const result = await api<{ answer: string }>("/api/manager/chat", {
        method: "POST",
        body: JSON.stringify({ message: chatText }),
      });
      setChatAnswer(result.answer);
      if ("speechSynthesis" in window) {
        const utterance = new SpeechSynthesisUtterance(result.answer);
        utterance.lang = /[\u0900-\u097f]/.test(result.answer) ? "hi-IN" : "en-IN";
        utterance.onstart = () => setSpeaking(true);
        utterance.onend = () => setSpeaking(false);
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(utterance);
      }
    } catch (cause) {
      setChatError(cause instanceof Error ? cause.message : "Ananya's chat is unavailable.");
    } finally {
      setChatBusy(false);
    }
  }

  function toggleVoiceInput() {
    type Recognition = {
      lang: string;
      interimResults: boolean;
      onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
    };
    const speechWindow = window as Window & {
      SpeechRecognition?: new () => Recognition;
      webkitSpeechRecognition?: new () => Recognition;
    };
    const Constructor = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Constructor) {
      setChatError("Speech recognition is not available in this browser. You can still type to Ananya.");
      return;
    }
    if (listening) {
      recognitionRef?.stop();
      setListening(false);
      return;
    }
    const recognition = new Constructor();
    recognition.lang = "hi-IN";
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript;
      if (transcript) setChatText((current) => `${current}${current ? " " : ""}${transcript}`);
    };
    recognition.onend = () => setListening(false);
    recognitionRef = recognition;
    setChatError("");
    setListening(true);
    try {
      recognition.start();
    } catch {
      setListening(false);
      setChatError("Could not start speech recognition. Check microphone permission and try again.");
    }
  }

  function stopSpeech() {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setSpeaking(false);
  }

  const employeeForTask = (id: string) => employees.find((employee) => employee.id === id);
  const stats = dashboard ? [
    { label: "Team members", value: dashboard.employees, note: `${dashboard.busyEmployees} currently assigned`, icon: "✳", tone: "cyan" },
    { label: "Open tasks", value: dashboard.tasks.open, note: `${dashboard.tasks.queued} queued · ${dashboard.tasks.running} running`, icon: "◷", tone: "violet" },
    { label: "Completed", value: dashboard.tasks.completed, note: "Marked complete", icon: "✓", tone: "green" },
    { label: "Needs attention", value: dashboard.tasks.failed + dashboard.tasks.approvals, note: `${dashboard.tasks.failed} failed · ${dashboard.tasks.approvals} approvals`, icon: "!", tone: "amber" },
  ] : [];

  return (
    <div className="app-shell">
      {mobileNav && <button className="scrim" onClick={() => setMobileNav(false)} aria-label="Close navigation" />}
      <aside className={`sidebar ${mobileNav ? "sidebar-open" : ""}`}>
        <div className="brand-lockup">
          <div className="brand-mark"><span /></div>
          <div><strong>AQUANTIX</strong><small>AI OFFICE</small></div>
          <button className="sidebar-close" onClick={() => setMobileNav(false)} aria-label="Close navigation">×</button>
        </div>
        <div className="workspace-label">WORKSPACE</div>
        <nav className="primary-nav" aria-label="Primary navigation">
          {pageItems.map((item) => (
            <button key={item.id} className={`nav-item ${page === item.id ? "nav-active" : ""}`}
              onClick={() => { setPage(item.id); setMobileNav(false); }}>
              <span className="nav-icon">{item.icon}</span><span>{item.label}</span>
              {item.id === "tasks" && dashboard?.tasks.approvals ? <b className="nav-count">{dashboard.tasks.approvals}</b> : null}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="manager-mini">
            <div className={`avatar avatar-ananya ${speaking ? "avatar-speaking" : ""}`}>A</div>
            <div className="manager-mini-copy"><strong>Ananya</strong><span>AI Manager</span></div>
            <span className={`online-dot ${health?.ai === "configured" ? "online" : ""}`} title={health?.ai === "configured" ? "AI provider configured" : "AI provider not configured"} />
          </div>
          <div className="sidebar-footnote"><span className="status-dot" /> {health?.database === "connected" ? "Workspace online" : "Connecting…"}</div>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <button className="mobile-menu" onClick={() => setMobileNav(true)} aria-label="Open navigation">☰</button>
          <div className="breadcrumb"><span>Workspace</span><i>/</i><strong>{activePage}</strong></div>
          <div className="topbar-actions">
            <div className="date-chip"><span className="calendar-icon">▦</span>{new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(new Date())}</div>
            <div className="connection-chip"><i />{dashboard?.socialAccounts.connected ?? 0} connected</div>
            <div className="profile-button"><div className="profile-avatar">U</div><div><strong>Workspace</strong><small>Administrator</small></div><span className="chevron">⌄</span></div>
          </div>
        </header>

        <div className="page-content">
          {error && <div className="alert alert-error" role="alert"><span>!</span>{error}<button onClick={() => setError("")} aria-label="Dismiss">×</button></div>}
          {busy && !dashboard ? <LoadingState /> : (
            <>
              {page === "dashboard" && <DashboardPage stats={stats} tasks={dashboard?.recentTasks ?? []}
                employees={employees} employeeForTask={employeeForTask} onNewTask={() => setShowTaskForm(true)}
                onOpenEmployees={() => setPage("employees")} onOpenTasks={() => setPage("tasks")}
                chatText={chatText} setChatText={setChatText} chatAnswer={chatAnswer} chatError={chatError}
                chatBusy={chatBusy} listening={listening} speaking={speaking} onSendChat={sendChat}
                onToggleVoice={toggleVoiceInput} onStopSpeech={stopSpeech}
                aiConfigured={health?.ai === "configured"} activity={activity} reports={reports}
                reportError={reportError} reportBusy={reportBusy} onGenerateReport={generateReport}
                onTaskDetails={openTaskDetails} />}
              {page === "employees" && <EmployeesPage employees={employees} onNewTask={() => setShowTaskForm(true)} onSelect={setSelectedEmployee} />}
              {page === "tasks" && <TasksPage tasks={tasks} employees={employees} approvals={approvals} onNewTask={() => setShowTaskForm(true)}
                onUpdate={updateStatus} onRetry={retryTask} onCancel={cancelTask} onDetails={openTaskDetails}
                onDecision={resolveApproval} aiConfigured={health?.ai === "configured"} />}
              {page === "social" && <SocialPage integrations={integrations} />}
              {page === "settings" && <SettingsPage health={health} />}
            </>
          )}
        </div>
      </main>
      {showTaskForm && <TaskModal employees={employees} aiConfigured={health?.ai === "configured"}
        error={formError} onClose={() => { setShowTaskForm(false); setFormError(""); }} onSubmit={submitTask} />}
      {selectedTask && <TaskDetailsModal task={selectedTask} logs={taskLogs} onClose={() => setSelectedTask(null)} />}
      {selectedEmployee && <EmployeeDetailsModal employee={selectedEmployee} tasks={tasks.filter((task) => task.employeeId === selectedEmployee.id)}
        onClose={() => setSelectedEmployee(null)} onTask={(task) => { setSelectedEmployee(null); void openTaskDetails(task); }} />}
    </div>
  );
}

let recognitionRef: { stop: () => void } | null = null;

function LoadingState() {
  return <div className="loading-view"><div className="loading-mark" /><span>Opening your office…</span></div>;
}

function PageHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: React.ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{action}</div>;
}

function DashboardPage(props: {
  stats: Array<{ label: string; value: number; note: string; icon: string; tone: string }>;
  tasks: Task[];
  employees: Employee[];
  employeeForTask: (id: string) => Employee | undefined;
  onNewTask: () => void;
  onOpenEmployees: () => void;
  onOpenTasks: () => void;
  chatText: string;
  setChatText: (value: string) => void;
  chatAnswer: string;
  chatError: string;
  chatBusy: boolean;
  listening: boolean;
  speaking: boolean;
  aiConfigured: boolean;
  onSendChat: (event: FormEvent<HTMLFormElement>) => void;
  onToggleVoice: () => void;
  onStopSpeech: () => void;
  activity: TaskLog[];
  reports: ManagerReport[];
  reportError: string;
  reportBusy: boolean;
  onGenerateReport: (type: string) => void;
  onTaskDetails: (task: Task) => void;
}) {
  const { stats, tasks, employees, employeeForTask } = props;
  const ananya = employees.find((employee) => employee.id === "ananya");
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(new Date()).toUpperCase();
  return <>
    <PageHeading eyebrow={`${weekday} · TEAM OVERVIEW`} title={`${greeting}, welcome back.`}
      description="Your office at a glance. Every number here is backed by workspace records."
      action={<button className="button button-primary" onClick={props.onNewTask}><span>＋</span> Create a task</button>} />
    <section className="manager-banner">
      <div className="banner-orbit orbit-one" /><div className="banner-orbit orbit-two" />
      <div className={`banner-avatar ${props.speaking ? "avatar-speaking" : ""}`}><div className="avatar-core">A</div><span className="sparkle">✦</span></div>
      <div className="banner-copy">
        <div className="banner-kicker"><span className="pulse-dot" /> YOUR AI MANAGER</div>
        <h2>Namaste! I’m Ananya.</h2>
        <p>I’m here to help you keep the work clear and moving. Ask me about your team or start with a task.</p>
        <div className="banner-meta"><span><i className={props.aiConfigured ? "status-dot" : "status-dot status-dot-muted"} />{props.aiConfigured ? "AI provider configured" : "Provider setup needed"}</span><span className="meta-divider" /><span>{ananya?.languages.join(" · ") ?? "Hindi · Hinglish · English"}</span></div>
      </div>
      <div className="banner-decoration"><span>आ</span><i>✧</i><b>✳</b></div>
    </section>
    <section className="stats-grid" aria-label="Office metrics">
      {stats.map((stat) => <article className={`stat-card stat-${stat.tone}`} key={stat.label}>
        <div className="stat-top"><span>{stat.label}</span><span className="stat-icon">{stat.icon}</span></div>
        <div className="stat-value">{stat.value}</div><div className="stat-note">{stat.note}</div>
      </article>)}
    </section>
    <div className="dashboard-columns">
      <section className="panel recent-panel">
        <div className="panel-heading"><div><div className="eyebrow">KEEP THINGS MOVING</div><h2>Recent tasks</h2></div>
          <button className="text-button" onClick={props.onOpenTasks}>View all <span>→</span></button></div>
        {tasks.length ? <div className="task-list compact-list">{tasks.slice(0, 5).map((task) => {
          const owner = employeeForTask(task.employeeId);
          return <div className="task-row" key={task.id}>
            <div className={`task-check ${task.status === "completed" ? "checked" : ""}`}>{task.status === "completed" ? "✓" : ""}</div>
            <div className="task-row-main"><strong>{task.title}</strong><span>{owner?.name ?? "Unknown"} · {formatDate(task.createdAt)}</span></div>
            <span className={`status-pill status-${task.status}`}>{taskStatusLabel[task.status]}</span>
            <button className="row-detail-button" onClick={() => void props.onTaskDetails(task)} aria-label={`View ${task.title} details`}>↗</button>
          </div>;
        })}</div> : <EmptyState title="A clear desk." copy="Create a task to give your team a place to start." />}
      </section>
      <section className="panel team-panel">
        <div className="panel-heading"><div><div className="eyebrow">YOUR DIGITAL WORKFORCE</div><h2>Meet the team</h2></div>
          <button className="text-button" onClick={props.onOpenEmployees}>All employees <span>→</span></button></div>
        <div className="team-preview">{employees.slice(0, 5).map((employee, index) => <div className="team-preview-row" key={employee.id}>
          <div className={`avatar employee-avatar avatar-color-${index % 5}`}>{initials(employee.name)}</div>
          <div className="team-preview-copy"><strong>{employee.name}</strong><span>{employee.role}</span></div>
          <span className={employee.activeTasks ? "work-indicator busy" : "work-indicator"} title={employee.activeTasks ? "Has assigned tasks" : "No active tasks"}>{employee.activeTasks ? "Working" : "Available"}</span>
        </div>)}</div>
        <button className="team-footer" onClick={props.onOpenEmployees}>Explore your AI office <span>↗</span></button>
      </section>
    </div>
    <div className="dashboard-columns lower-columns">
      <section className="panel activity-panel">
        <div className="panel-heading"><div><div className="eyebrow">LIVE OFFICE RECORD</div><h2>Activity feed</h2></div><span className="live-label"><i /> Live</span></div>
        {props.activity.length ? <div className="activity-list">{props.activity.slice(0, 7).map((item) => {
          const employee = employees.find((candidate) => candidate.id === item.employeeId);
          const task = tasks.find((candidate) => candidate.id === item.taskId);
          return <div className="activity-row" key={item.id}>
            <div className={`activity-mark level-${item.level}`}>{item.level === "error" ? "!" : item.level === "warning" ? "·" : "✓"}</div>
            <div><strong>{item.employeeName ?? employee?.name ?? "Office"} · {item.taskTitle ?? task?.title ?? "Task"}</strong><span>{item.message}</span></div>
            <time>{formatDate(item.createdAt)}</time>
          </div>;
        })}</div> : <EmptyState title="No activity recorded." copy="Queued work and agent execution events will appear here." />}
      </section>
      <section className="panel report-panel">
        <div className="panel-heading"><div><div className="eyebrow">ANANYA · VERIFIED WORK DATA</div><h2>Manager reports</h2></div></div>
        <p className="report-explainer">Generate a report from stored task results, failures, and approvals. No platform analytics are included.</p>
        <div className="report-actions">{["daily", "morning", "evening"].map((type) =>
          <button className="button button-quiet" key={type} disabled={props.reportBusy || !props.aiConfigured}
            onClick={() => props.onGenerateReport(type)}>{props.reportBusy ? "Working…" : `${type[0]?.toUpperCase()}${type.slice(1)} report`}</button>)}</div>
        {!props.aiConfigured && <div className="config-inline-note">Set the server-side AI provider to enable verified reports.</div>}
        {props.reportError && <div className="chat-error" role="alert">{props.reportError}</div>}
        {props.reports[0] && <article className="latest-report"><div><span>{props.reports[0].reportType.toUpperCase()} · {formatDate(props.reports[0].createdAt)}</span><strong>{props.reports[0].employeeName}</strong></div><p>{props.reports[0].content}</p></article>}
        {!props.reports.length && <EmptyState title="No reports yet." copy="Reports are created only after a real configured provider responds." />}
      </section>
    </div>
    <section className="panel manager-chat-panel">
      <div className="chat-intro">
        <div className={`chat-avatar ${props.speaking ? "avatar-speaking" : ""}`}>A</div>
        <div><div className="eyebrow">A MOMENT WITH ANANYA</div><h2>What’s on your mind?</h2><p>Her answers require your configured AI provider and use verified office records.</p></div>
      </div>
      {props.chatAnswer && <div className="chat-answer"><div className="answer-label">ANANYA <span>· manager</span></div><p>{props.chatAnswer}</p>{props.speaking && <button className="text-button" onClick={props.onStopSpeech}>Stop voice</button>}</div>}
      {props.chatError && <div className="chat-error" role="alert">{props.chatError}</div>}
      <form className="chat-input-row" onSubmit={props.onSendChat}>
        <input aria-label="Message Ananya" value={props.chatText} onChange={(event) => props.setChatText(event.target.value)} placeholder="Ask about your team, tasks, or next steps…" maxLength={5000} />
        <button type="button" className={`voice-button ${props.listening ? "listening" : ""}`} aria-label={props.listening ? "Stop voice input" : "Use voice input"} onClick={props.onToggleVoice}>⌁</button>
        <button type="submit" className="send-button" disabled={props.chatBusy || !props.chatText.trim()}>{props.chatBusy ? <span className="spinner" /> : "↑"}</button>
      </form>
      <div className="chat-footnote"><span>✦</span> Responses come from your configured AI provider, not a scripted demo.</div>
    </section>
  </>;
}

function EmployeesPage({ employees, onNewTask, onSelect }: {
  employees: Employee[];
  onNewTask: () => void;
  onSelect: (employee: Employee) => void;
}) {
  return <>
    <PageHeading eyebrow="MEET YOUR WORKFORCE" title="Good people, clear responsibilities."
      description="Ten original employee profiles with different roles, strengths, and language preferences."
      action={<button className="button button-primary" onClick={onNewTask}><span>＋</span> Assign a task</button>} />
    <div className="employee-grid">{employees.map((employee, index) => <article className="employee-card" key={employee.id}>
      <div className="employee-card-top"><div className={`avatar employee-avatar large avatar-color-${index % 5}`}>{initials(employee.name)}</div>
        <span className={`work-indicator ${employee.state === "working" ? "busy" : ""}`}><i />{employee.state === "working" ? "Working" : employee.state === "queued" ? "Queued" : "Idle"}</span></div>
      <div className="employee-identity"><h2>{employee.name}</h2><span>{employee.role}</span></div>
      <p className="employee-personality">{employee.personality}.</p>
      <div className="skill-list">{employee.skills.map((skill) => <span key={skill}>{skill}</span>)}</div>
      <div className="employee-card-footer"><span>{employee.voice === "female" ? "♀" : "♂"} {employee.voice} voice profile</span><span>{employee.languages.join(" · ")}</span></div>
      <div className="employee-actions"><span className={employee.executionAvailable ? "agent-ready" : "agent-unconfigured"}>{employee.executionAvailable ? "AI execution ready" : "Provider not configured"}</span>
        <button className="text-button" onClick={() => onSelect(employee)}>Task history <span>→</span></button></div>
    </article>)}</div>
  </>;
}

function TasksPage({ tasks, employees, approvals, onNewTask, onUpdate, onRetry, onCancel, onDetails, onDecision, aiConfigured }: {
  tasks: Task[];
  employees: Employee[];
  approvals: Approval[];
  onNewTask: () => void;
  onUpdate: (task: Task, status: Task["status"]) => void;
  onRetry: (task: Task) => void;
  onCancel: (task: Task) => void;
  onDetails: (task: Task) => void;
  onDecision: (approval: Approval, action: "approve" | "reject") => void;
  aiConfigured: boolean;
}) {
  const [filter, setFilter] = useState("all");
  const filtered = filter === "all" ? tasks : tasks.filter((task) => task.status === filter);
  const pendingApprovals = approvals.filter((approval) => approval.status === "pending");
  return <>
    <PageHeading eyebrow="SHARED WORK QUEUE" title="Tasks & approvals"
      description="Agent status and results come from executed jobs. Manual status changes stay labeled as manual tracking."
      action={<button className="button button-primary" onClick={onNewTask}><span>＋</span> Create a task</button>} />
    <section className="panel tasks-panel">
      <div className="filter-bar"><div className="filter-tabs">
        {["all", "approvals", "pending", "assigned", "running", "waiting_approval", "completed", "failed"].map((item) =>
          <button key={item} className={filter === item ? "filter-active" : ""} onClick={() => setFilter(item)}>
            {item === "all" ? "All tasks" : item === "approvals" ? `Approvals (${pendingApprovals.length})` : taskStatusLabel[item as Task["status"]]}
          </button>)}
      </div><span className="result-count">{filter === "approvals" ? pendingApprovals.length : filtered.length} {filter === "approvals" ? "approvals" : "tasks"}</span></div>
      {filter === "approvals" ? (pendingApprovals.length ? <div className="approval-list">{pendingApprovals.map((approval) => <article className="approval-card" key={approval.id}>
        <div><div className="eyebrow">INTERNAL DELEGATION PROPOSAL</div><h3>{approval.title}</h3><p>{approval.description}</p>
          <span>Proposed for {approval.employeeName} · from {tasks.find((task) => task.id === approval.taskId)?.title ?? "manager task"}</span></div>
        <div className="approval-actions"><button className="button button-quiet" onClick={() => onDecision(approval, "reject")}>Reject</button>
          <button className="button button-primary" disabled={!aiConfigured} onClick={() => onDecision(approval, "approve")}>Approve & queue</button></div>
      </article>)}</div> : <EmptyState title="No approvals waiting." copy="Agent-proposed hand-offs appear here and require your approval before they become queued work." />) :
      filtered.length ? <div className="table-scroll"><table><thead><tr><th>TASK</th><th>ASSIGNEE</th><th>MODE</th><th>STATUS / PROGRESS</th><th>ACTIONS</th></tr></thead>
        <tbody>{filtered.map((task) => <tr key={task.id}>
          <td><button className="task-title-button" onClick={() => onDetails(task)}>{task.title}</button><small>{task.output?.summary ?? task.description ?? "No description"}</small></td>
          <td>{employees.find((employee) => employee.id === task.employeeId)?.name ?? "Unknown"}</td>
          <td><span className={`mode-label mode-${task.executionMode}`}>{task.executionMode === "agent" ? "AI agent" : "Manual"}</span><br /><span className={`priority priority-${task.priority}`}>{task.priority}</span></td>
          <td><span className={`status-pill status-${task.status}`}>{taskStatusLabel[task.status]}</span>
            {task.executionMode === "agent" && ["assigned", "running"].includes(task.status) && <div className="task-progress"><span style={{ width: `${task.progress}%` }} /></div>}
            {task.errorDetails && <small className="task-error-text">{task.errorDetails}</small>}
            <small>{task.attemptCount}/{task.maxAttempts} attempts</small></td>
          <td><div className="task-actions"><button className="text-button" onClick={() => onDetails(task)}>Details</button>
            {task.executionMode === "manual" ? <select aria-label={`Update ${task.title} status`} value={task.status} onChange={(event) => onUpdate(task, event.target.value as Task["status"])}>
              {Object.entries(taskStatusLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select> : <>
              {task.status === "failed" && <button className="text-button" disabled={!aiConfigured} onClick={() => onRetry(task)}>Retry</button>}
              {["assigned", "running"].includes(task.status) && <button className="text-button text-danger" onClick={() => onCancel(task)}>Stop</button>}
            </>}
          </div></td></tr>)}</tbody></table></div> : <EmptyState title={filter === "all" ? "No tasks yet." : `No ${taskStatusLabel[filter as Task["status"]]?.toLowerCase()} tasks.`}
        copy="Add a task to create a tracked record or queue it for an AI employee." />}
    </section>
  </>;
}

function SocialPage({ integrations }: { integrations: Integration[] }) {
  return <>
    <PageHeading eyebrow="OFFICIAL PLATFORM CONNECTIONS" title="Social accounts"
      description="Connect through approved platform OAuth flows. No account is considered connected until an authorized flow confirms it." />
    <div className="integration-grid">{integrations.map((integration) => <article className="integration-card" key={integration.id}>
      <div className={`platform-symbol platform-${integration.id}`}>{integration.id === "youtube" ? "▶" : integration.id === "instagram" ? "◎" : "f"}</div>
      <div className="integration-copy"><h2>{integration.name}</h2><p>Connection setup is not configured in this release.</p></div>
      <span className="connection-state"><i /> Not connected</span>
      <div className="integration-note">OAuth credentials and a registered callback URL are required before connecting accounts.</div>
    </article>)}</div>
  </>;
}

function SettingsPage({ health }: { health: { ai: string; database: string; aiProvider?: string; aiModel?: string | null; agentWorker?: string } | null }) {
  return <>
    <PageHeading eyebrow="WORKSPACE HEALTH" title="Configuration"
      description="Provider credentials stay on the server. This page reports configuration state without exposing secret values." />
    <section className="panel settings-panel"><div className="panel-heading"><div><div className="eyebrow">SERVICE STATUS</div><h2>Connected services</h2></div></div>
      <div className="setting-row"><div><strong>Workspace database</strong><span>Persistent SQLite store for this instance</span></div><span className={`health-badge ${health?.database === "connected" ? "healthy" : "unhealthy"}`}><i />{health?.database ?? "unknown"}</span></div>
      <div className="setting-row"><div><strong>AI provider</strong><span>{health?.aiProvider ?? "openai-compatible"} · {health?.aiModel ?? "model not selected"} · Worker: {health?.agentWorker ?? "unknown"}</span></div><span className={`health-badge ${health?.ai === "configured" ? "healthy" : health?.ai === "invalid_config" ? "unhealthy" : "unconfigured"}`}><i />{health?.ai === "configured" ? "Configured" : health?.ai === "invalid_config" ? "Invalid configuration" : "Not configured"}</span></div>
      <div className="config-note"><b>To enable agent execution and manager chat</b><p>Set <code>AI_PROVIDER</code>, <code>AI_BASE_URL</code> when using a compatible endpoint, <code>AI_API_KEY</code>, and <code>AI_MODEL</code> in the server environment, then restart the API. Keys remain server-side; non-local endpoints require HTTPS.</p></div>
      <div className="setting-row"><div><strong>Social platform OAuth</strong><span>YouTube, Facebook Pages, Instagram Professional</span></div><span className="health-badge unconfigured"><i />Not configured</span></div>
    </section>
  </>;
}

function EmptyState({ title, copy }: { title: string; copy: string }) {
  return <div className="empty-state"><div className="empty-icon">✳</div><strong>{title}</strong><p>{copy}</p></div>;
}

function TaskModal({ employees, aiConfigured, error, onClose, onSubmit }: {
  employees: Employee[];
  aiConfigured: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}) {
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [submitting, setSubmitting] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    setSubmitting(true);
    await onSubmit(event);
    setSubmitting(false);
  }
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="task-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div className="modal-heading"><div><div className="eyebrow">TEAM WORK QUEUE</div><h2 id="modal-title">Create a task</h2></div><button className="close-button" onClick={onClose} aria-label="Close">×</button></div>
      <p className="modal-description">Choose manual tracking or ask the selected employee to execute this task using your configured provider.</p>
      {error && <div className="modal-error" role="alert">{error}</div>}
      <form onSubmit={(event) => { void submit(event); }}>
        <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
        <label>Task title<input name="title" required maxLength={160} placeholder="What needs to get done?" autoFocus /></label>
        <label>Description <span className="optional">Optional</span><textarea name="description" maxLength={2000} rows={3} placeholder="Add context or an expected outcome…" /></label>
        <div className="form-two-col"><label>Assign to<select name="employeeId" required defaultValue="ananya">{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name} · {employee.role}</option>)}</select></label>
          <label>Priority<select name="priority" defaultValue="normal"><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label></div>
        <label>Execution mode<select name="executionMode" defaultValue={aiConfigured ? "agent" : "manual"}>
          <option value="manual">Manual tracking — no agent run</option>
          <option value="agent" disabled={!aiConfigured}>Run with AI employee{aiConfigured ? "" : " — configure provider first"}</option>
        </select></label>
        <div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button type="submit" className="button button-primary" disabled={submitting}>{submitting ? "Saving…" : "Add to task queue"} <span>→</span></button></div>
      </form>
    </section>
  </div>;
}

function TaskDetailsModal({ task, logs, onClose }: { task: Task; logs: TaskLog[]; onClose: () => void }) {
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="task-modal details-modal" role="dialog" aria-modal="true" aria-labelledby="task-details-title">
      <div className="modal-heading"><div><div className="eyebrow">{task.executionMode === "agent" ? "AI EXECUTION RECORD" : "MANUAL TASK RECORD"}</div><h2 id="task-details-title">{task.title}</h2></div><button className="close-button" onClick={onClose} aria-label="Close">×</button></div>
      <div className="detail-meta"><span className={`status-pill status-${task.status}`}>{taskStatusLabel[task.status]}</span><span>{task.attemptCount}/{task.maxAttempts} attempts</span><span>{formatDate(task.updatedAt)}</span></div>
      <p className="modal-description">{task.description || "No description provided."}</p>
      {task.progress > 0 && <div className="details-progress"><span style={{ width: `${task.progress}%` }} /></div>}
      {task.errorDetails && <div className="task-detail-error"><strong>Latest error</strong><p>{task.errorDetails}</p></div>}
      {task.output && <section className="agent-result"><div className="eyebrow">PROVIDER RESULT</div><h3>{task.output.summary}</h3><p>{task.output.result}</p></section>}
      <div className="activity-heading"><div className="eyebrow">EXECUTION HISTORY</div><span>{logs.length} events</span></div>
      {logs.length ? <div className="execution-history">{logs.map((log) => <div className={`history-row level-${log.level}`} key={log.id}>
        <i /><div><strong>{log.event.replaceAll("_", " ")}</strong><p>{log.message}</p><time>{formatDate(log.createdAt)}</time></div>
      </div>)}</div> : <EmptyState title="No execution history." copy="This record has not produced any agent events." />}
      <div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Close</button></div>
    </section>
  </div>;
}

function EmployeeDetailsModal({ employee, tasks, onClose, onTask }: {
  employee: Employee;
  tasks: Task[];
  onClose: () => void;
  onTask: (task: Task) => void;
}) {
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="task-modal details-modal" role="dialog" aria-modal="true" aria-labelledby="employee-details-title">
      <div className="modal-heading"><div><div className="eyebrow">EMPLOYEE PROFILE & TASK HISTORY</div><h2 id="employee-details-title">{employee.name} · {employee.role}</h2></div><button className="close-button" onClick={onClose} aria-label="Close">×</button></div>
      <p className="modal-description">{employee.personality}. Current state: {employee.state}. {employee.executionAvailable ? "AI task execution is configured." : "AI provider credentials are not configured."}</p>
      <div className="skill-list">{employee.skills.map((skill) => <span key={skill}>{skill}</span>)}</div>
      <div className="activity-heading"><div className="eyebrow">ASSIGNED TASK HISTORY</div><span>{tasks.length} records</span></div>
      {tasks.length ? <div className="employee-task-history">{tasks.map((task) => <button key={task.id} onClick={() => onTask(task)}>
        <span><strong>{task.title}</strong><small>{task.executionMode === "agent" ? "AI execution" : "Manual record"} · {formatDate(task.updatedAt)}</small></span>
        <span className={`status-pill status-${task.status}`}>{taskStatusLabel[task.status]}</span>
      </button>)}</div> : <EmptyState title="No assigned work yet." copy="Tasks assigned to this employee will be listed here." />}
      <div className="activity-heading"><div className="eyebrow">EXECUTION PERMISSIONS</div></div>
      <div className="skill-list">{employee.permissions.map((permission) => <span key={permission}>{permission}</span>)}</div>
      <div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Close</button></div>
    </section>
  </div>;
}
