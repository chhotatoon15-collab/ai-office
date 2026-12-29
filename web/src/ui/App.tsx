import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, type Dashboard, type Employee, type Integration, type Task } from "../api.js";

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
  const [health, setHealth] = useState<{ ai: string; database: string } | null>(null);
  const [error, setError] = useState("");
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
      setDashboard(dashboardData);
      setEmployees(employeeData);
      setTasks(taskData);
      setIntegrations(integrationData);
      setHealth(healthData);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load office data.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const activePage = useMemo(() => pageItems.find((item) => item.id === page)?.label ?? "Dashboard", [page]);

  async function submitTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    try {
      await api<Task>("/api/tasks", {
        method: "POST",
        body: JSON.stringify({
          employeeId: formData.get("employeeId"),
          title: formData.get("title"),
          description: formData.get("description"),
          priority: formData.get("priority"),
        }),
      });
      setShowTaskForm(false);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Task could not be created.");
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
    { label: "Open tasks", value: dashboard.tasks.open, note: "Across the team", icon: "◷", tone: "violet" },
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
                aiConfigured={health?.ai === "configured"} />}
              {page === "employees" && <EmployeesPage employees={employees} onNewTask={() => setShowTaskForm(true)} />}
              {page === "tasks" && <TasksPage tasks={tasks} employees={employees} onNewTask={() => setShowTaskForm(true)} onUpdate={updateStatus} />}
              {page === "social" && <SocialPage integrations={integrations} />}
              {page === "settings" && <SettingsPage health={health} />}
            </>
          )}
        </div>
      </main>
      {showTaskForm && <TaskModal employees={employees} onClose={() => setShowTaskForm(false)} onSubmit={submitTask} />}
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

function EmployeesPage({ employees, onNewTask }: { employees: Employee[]; onNewTask: () => void }) {
  return <>
    <PageHeading eyebrow="MEET YOUR WORKFORCE" title="Good people, clear responsibilities."
      description="Ten original employee profiles with different roles, strengths, and language preferences."
      action={<button className="button button-primary" onClick={onNewTask}><span>＋</span> Assign a task</button>} />
    <div className="employee-grid">{employees.map((employee, index) => <article className="employee-card" key={employee.id}>
      <div className="employee-card-top"><div className={`avatar employee-avatar large avatar-color-${index % 5}`}>{initials(employee.name)}</div>
        <span className={`work-indicator ${employee.activeTasks ? "busy" : ""}`}><i />{employee.activeTasks ? `${employee.activeTasks} active` : "Available"}</span></div>
      <div className="employee-identity"><h2>{employee.name}</h2><span>{employee.role}</span></div>
      <p className="employee-personality">{employee.personality}.</p>
      <div className="skill-list">{employee.skills.map((skill) => <span key={skill}>{skill}</span>)}</div>
      <div className="employee-card-footer"><span>{employee.voice === "female" ? "♀" : "♂"} {employee.voice} voice profile</span><span>{employee.languages.join(" · ")}</span></div>
    </article>)}</div>
  </>;
}

function TasksPage({ tasks, employees, onNewTask, onUpdate }: {
  tasks: Task[]; employees: Employee[]; onNewTask: () => void;
  onUpdate: (task: Task, status: Task["status"]) => void;
}) {
  const [filter, setFilter] = useState("all");
  const filtered = filter === "all" ? tasks : tasks.filter((task) => task.status === filter);
  return <>
    <PageHeading eyebrow="SHARED WORK QUEUE" title="Tasks & approvals"
      description="Track work transparently. Status changes here are records, not proof of an agent action."
      action={<button className="button button-primary" onClick={onNewTask}><span>＋</span> Create a task</button>} />
    <section className="panel tasks-panel">
      <div className="filter-bar"><div className="filter-tabs">
        {["all", "pending", "running", "waiting_approval", "completed", "failed"].map((item) =>
          <button key={item} className={filter === item ? "filter-active" : ""} onClick={() => setFilter(item)}>{item === "all" ? "All tasks" : taskStatusLabel[item as Task["status"]]}</button>)}
      </div><span className="result-count">{filtered.length} {filtered.length === 1 ? "task" : "tasks"}</span></div>
      {filtered.length ? <div className="table-scroll"><table><thead><tr><th>TASK</th><th>ASSIGNEE</th><th>PRIORITY</th><th>CREATED</th><th>STATUS</th><th>UPDATE</th></tr></thead>
        <tbody>{filtered.map((task) => <tr key={task.id}><td><strong>{task.title}</strong><small>{task.description || "No description"}</small></td>
          <td>{employees.find((employee) => employee.id === task.employeeId)?.name ?? "Unknown"}</td>
          <td><span className={`priority priority-${task.priority}`}>{task.priority}</span></td><td>{formatDate(task.createdAt)}</td>
          <td><span className={`status-pill status-${task.status}`}>{taskStatusLabel[task.status]}</span></td>
          <td><select aria-label={`Update ${task.title} status`} value={task.status} onChange={(event) => onUpdate(task, event.target.value as Task["status"])}>
            {Object.entries(taskStatusLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></td></tr>)}</tbody></table></div> : <EmptyState title={filter === "all" ? "No tasks yet." : `No ${taskStatusLabel[filter as Task["status"]]?.toLowerCase()} tasks.`}
        copy="Add a task to make the team's next piece of work visible." />}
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

function SettingsPage({ health }: { health: { ai: string; database: string } | null }) {
  return <>
    <PageHeading eyebrow="WORKSPACE HEALTH" title="Configuration"
      description="Provider credentials stay on the server. This page reports configuration state without exposing secret values." />
    <section className="panel settings-panel"><div className="panel-heading"><div><div className="eyebrow">SERVICE STATUS</div><h2>Connected services</h2></div></div>
      <div className="setting-row"><div><strong>Workspace database</strong><span>Persistent SQLite store for this instance</span></div><span className={`health-badge ${health?.database === "connected" ? "healthy" : "unhealthy"}`}><i />{health?.database ?? "unknown"}</span></div>
      <div className="setting-row"><div><strong>AI manager provider</strong><span>OpenAI-compatible Chat Completions endpoint</span></div><span className={`health-badge ${health?.ai === "configured" ? "healthy" : "unconfigured"}`}><i />{health?.ai === "configured" ? "Configured" : "Not configured"}</span></div>
      <div className="config-note"><b>To enable manager chat</b><p>Set <code>AI_BASE_URL</code>, <code>AI_API_KEY</code>, and <code>AI_MODEL</code> in the server environment, then restart the API. Secrets are not accepted or stored in the browser.</p></div>
      <div className="setting-row"><div><strong>Social platform OAuth</strong><span>YouTube, Facebook Pages, Instagram Professional</span></div><span className="health-badge unconfigured"><i />Not configured</span></div>
    </section>
  </>;
}

function EmptyState({ title, copy }: { title: string; copy: string }) {
  return <div className="empty-state"><div className="empty-icon">✳</div><strong>{title}</strong><p>{copy}</p></div>;
}

function TaskModal({ employees, onClose, onSubmit }: {
  employees: Employee[]; onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="task-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div className="modal-heading"><div><div className="eyebrow">TEAM WORK QUEUE</div><h2 id="modal-title">Create a task</h2></div><button className="close-button" onClick={onClose} aria-label="Close">×</button></div>
      <p className="modal-description">This creates a tracked task record. It does not run an AI agent yet.</p>
      <form onSubmit={onSubmit}>
        <label>Task title<input name="title" required maxLength={160} placeholder="What needs to get done?" autoFocus /></label>
        <label>Description <span className="optional">Optional</span><textarea name="description" maxLength={2000} rows={3} placeholder="Add context or an expected outcome…" /></label>
        <div className="form-two-col"><label>Assign to<select name="employeeId" required defaultValue="ananya">{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name} · {employee.role}</option>)}</select></label>
          <label>Priority<select name="priority" defaultValue="normal"><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label></div>
        <div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button type="submit" className="button button-primary">Add to task queue <span>→</span></button></div>
      </form>
    </section>
  </div>;
}
