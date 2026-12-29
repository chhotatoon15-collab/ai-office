import React, { useState } from "react";
import type { Employee, Task } from "../api.js";
import { EmployeeAvatar, type AvatarState } from "../components/Avatar.js";

export function VirtualOfficePage({
  employees,
  tasks,
  aiConfigured,
  onStartMeeting,
  onAssignTask,
}: {
  employees: Employee[];
  tasks: Task[];
  aiConfigured: boolean;
  onStartMeeting: (participantIds: string[], type: "one_on_one" | "morning" | "group") => void;
  onAssignTask: () => void;
}) {
  const [selected, setSelected] = useState<Employee | null>(null);
  const ananya = employees.find((e) => e.id === "ananya");
  const team = employees.filter((e) => e.id !== "ananya");

  const getAvatarState = (emp: Employee): AvatarState => {
    if (!aiConfigured && emp.activeTasks === 0) return "idle";
    if (emp.state === "working") return "working";
    if (emp.state === "queued") return "queued";
    return "idle";
  };

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">AQUANTIX WORKPLACE · LIVE FLOOR</div>
          <h1>Virtual AI Office</h1>
          <p>Ten distinct AI employees across Ananya’s cabin, the central meeting room, and specialist workstations. States reflect live workspace records.</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="button button-quiet" onClick={() => onStartMeeting(employees.map((e) => e.id), "morning")}>
            ☀ Morning standup
          </button>
          <button className="button button-primary" onClick={() => onStartMeeting(["ananya"], "one_on_one")}>
            ◉ Enter meeting room
          </button>
        </div>
      </div>

      <section className="office-floor" aria-label="Interactive Virtual Office Floor Plan">
        <div className="office-top-zones">
          {/* Ananya's Manager Cabin */}
          <div className="office-zone">
            <div className="zone-badge">
              <span>Manager’s Cabin</span>
              <span>{aiConfigured ? "Online" : "Provider Setup Needed"}</span>
            </div>
            {ananya && (
              <div className="cabin-card" onClick={() => setSelected(ananya)} role="button" tabIndex={0}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setSelected(ananya); }}>
                <EmployeeAvatar employeeId={ananya.id} name={ananya.name} state={getAvatarState(ananya)} size={96} />
                <div className="cabin-copy">
                  <h3>{ananya.name}</h3>
                  <p>{ananya.role} · {ananya.personality}.</p>
                  <div className="badge-row">
                    <span className="chip chip-info">{ananya.languages.join(" · ")}</span>
                    <span className={`chip ${ananya.activeTasks > 0 ? "chip-good" : ""}`}>
                      {ananya.activeTasks} active task(s)
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Central Meeting Room */}
          <div className="office-zone meeting-zone-card">
            <div>
              <div className="zone-badge">
                <span>Central Meeting Room</span>
                <span>Voice &amp; Live Captions</span>
              </div>
              <div className="conference-table">
                {employees.slice(0, 6).map((emp) => (
                  <EmployeeAvatar key={emp.id} employeeId={emp.id} name={emp.name} state={getAvatarState(emp)} size={48} />
                ))}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 10.5, color: "#9eb3cc" }}>
                One-to-one, group standups, Hindi / Hinglish / English turn-taking.
              </span>
              <button className="button button-primary" onClick={() => onStartMeeting(employees.map((e) => e.id), "group")}>
                Start live meeting →
              </button>
            </div>
          </div>
        </div>

        {/* Specialist Workstations */}
        <div>
          <div className="zone-badge" style={{ marginBottom: 10 }}>
            <span>Specialist Workstations (9)</span>
            <span>Click any employee to inspect tasks &amp; start a 1:1</span>
          </div>
          <div className="desk-pods-grid">
            {team.map((emp) => {
              const state = getAvatarState(emp);
              return (
                <button
                  key={emp.id}
                  type="button"
                  className="desk-card"
                  onClick={() => setSelected(emp)}
                >
                  <EmployeeAvatar employeeId={emp.id} name={emp.name} state={state} size={62} />
                  <div className="desk-info">
                    <strong>{emp.name}</strong>
                    <span>{emp.role}</span>
                    <small>{emp.skills.slice(0, 2).join(" · ")}</small>
                    <div className="badge-row" style={{ marginTop: 4 }}>
                      <span className={`avatar-state-chip st-${state}`}>{state}</span>
                      <span className="chip">{emp.activeTasks} active</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {selected && (
        <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelected(null); }}>
          <section className="task-modal details-modal" role="dialog" aria-modal="true" aria-labelledby="office-emp-title">
            <div className="modal-heading">
              <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <EmployeeAvatar employeeId={selected.id} name={selected.name} state={getAvatarState(selected)} size={68} />
                <div>
                  <div className="eyebrow">{selected.role.toUpperCase()}</div>
                  <h2 id="office-emp-title">{selected.name}</h2>
                </div>
              </div>
              <button className="close-button" onClick={() => setSelected(null)} aria-label="Close">×</button>
            </div>
            <p className="modal-description">{selected.personality}. Speaks {selected.languages.join(", ")}.</p>
            <div className="skill-list">{selected.skills.map((s) => <span key={s}>{s}</span>)}</div>
            <div className="activity-heading">
              <div className="eyebrow">ASSIGNED TASKS</div>
              <span>{tasks.filter((t) => t.employeeId === selected.id).length} total</span>
            </div>
            <div className="employee-task-history">
              {tasks.filter((t) => t.employeeId === selected.id).slice(0, 6).map((task) => (
                <div key={task.id} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid var(--line)", fontSize: 10 }}>
                  <span>{task.title}</span>
                  <span className={`status-pill status-${task.status}`}>{task.status}</span>
                </div>
              ))}
              {tasks.filter((t) => t.employeeId === selected.id).length === 0 && (
                <p style={{ fontSize: 10, color: "#7f92ac" }}>No tasks assigned to {selected.name} yet.</p>
              )}
            </div>
            <div className="modal-actions" style={{ marginTop: 14 }}>
              <button className="button button-quiet" onClick={onAssignTask}>Assign task</button>
              <button className="button button-primary" onClick={() => { onStartMeeting([selected.id], "one_on_one"); setSelected(null); }}>
                Start 1:1 meeting with {selected.name}
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
