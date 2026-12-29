import React, { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";

type Stage = {
  id: string;
  stage: string;
  employeeId: string;
  employeeName: string;
  status: string;
  outputSummary: string;
  version: number;
  revisionNote: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
};

type WorkflowItem = {
  id: string;
  title: string;
  description: string;
  currentStage: string;
  priority: string;
  platform: string;
  dueAt: string | null;
  stages: Stage[];
};

type DelayAlert = {
  workflowId: string;
  workflowTitle: string;
  stage: string;
  employeeName: string;
  reason: string;
  severity: "high" | "medium";
};

export function WorkflowPage() {
  const [items, setItems] = useState<WorkflowItem[]>([]);
  const [delays, setDelays] = useState<DelayAlert[]>([]);
  const [title, setTitle] = useState("");
  const [platform, setPlatform] = useState("youtube");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const [noteByStage, setNoteByStage] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const res = await api<{ items: WorkflowItem[]; delays: DelayAlert[] }>("/api/workflows");
      setItems(res.items);
      setDelays(res.delays);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load content workflow.");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function createItem(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setError("");
    try {
      await api("/api/workflows", {
        method: "POST",
        body: JSON.stringify({ title: title.trim(), platform, description: description.trim() }),
      });
      setTitle("");
      setDescription("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create workflow item.");
    }
  }

  async function updateStage(workflowId: string, stage: string, status: string, outputSummary?: string, revisionNote?: string) {
    setError("");
    try {
      await api(`/api/workflows/${workflowId}/stages/${stage}`, {
        method: "PATCH",
        body: JSON.stringify({ status, outputSummary, revisionNote, approvedBy: "user" }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update workflow stage.");
    }
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">END-TO-END CONTENT PIPELINE</div>
          <h1>Approval Workflow</h1>
          <p>Idea → Script → Video → Thumbnail → SEO → Review → Approval → Scheduling → Publishing → Analytics, monitored by Ananya.</p>
        </div>
      </div>

      {error && <div className="alert alert-error" role="alert"><span>!</span>{error}<button onClick={() => setError("")}>×</button></div>}

      {delays.length > 0 && (
        <section className="panel studio-card" style={{ marginBottom: 14, borderColor: "rgba(245,189,102,0.4)" }}>
          <h3>Ananya’s Pipeline Delay &amp; Blocker Alerts ({delays.length})</h3>
          <div className="field-grid">
            {delays.map((d, i) => (
              <div key={i} className="honest-banner">
                <strong>{d.workflowTitle} · {d.stage.toUpperCase()}</strong> ({d.employeeName}) — {d.reason}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="panel studio-card" style={{ marginBottom: 14 }}>
        <h3>Start a new content pipeline item</h3>
        <form onSubmit={(e) => void createItem(e)} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input className="studio-input" style={{ flex: 2, minWidth: 200 }} placeholder="Video or campaign title…" value={title} onChange={(e) => setTitle(e.target.value)} required />
          <select className="studio-select" style={{ width: 150 }} value={platform} onChange={(e) => setPlatform(e.target.value)}>
            <option value="youtube">YouTube</option>
            <option value="instagram">Instagram</option>
            <option value="facebook">Facebook</option>
          </select>
          <input className="studio-input" style={{ flex: 2, minWidth: 180 }} placeholder="Brief / goal (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
          <button type="submit" className="button button-primary">Create pipeline →</button>
        </form>
      </section>

      {items.length === 0 ? (
        <section className="panel studio-card">
          <p style={{ fontSize: 11, color: "#7f92ac", margin: 0 }}>No content items in the pipeline yet. Create one above to track all 10 stages with version history and approvals.</p>
        </section>
      ) : (
        <div className="field-grid">
          {items.map((item) => (
            <section className="panel studio-card" key={item.id}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <div>
                  <h3 style={{ margin: 0 }}>{item.title}</h3>
                  <small style={{ color: "#8093ad", fontSize: 10 }}>{item.platform.toUpperCase()} · Current stage: <strong>{item.currentStage}</strong></small>
                </div>
                <span className="chip chip-info">{item.stages.filter((s) => s.status === "approved").length}/10 approved</span>
              </div>
              <div className="pipeline-stages">
                {item.stages.map((s) => {
                  const key = `${item.id}:${s.stage}`;
                  return (
                    <div key={s.id} className={`stage-card st-${s.status}`}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <strong style={{ fontSize: 10.5, textTransform: "capitalize" }}>{s.stage}</strong>
                        <span className="chip" style={{ fontSize: 8 }}>v{s.version}</span>
                      </div>
                      <small style={{ fontSize: 9, color: "#82d7df" }}>{s.employeeName}</small>
                      <span className={`chip ${s.status === "approved" ? "chip-good" : s.status === "blocked" ? "chip-danger" : s.status === "revision_requested" ? "chip-warn" : ""}`}>
                        {s.status.replace("_", " ")}
                      </span>
                      {s.revisionNote && <small style={{ fontSize: 8.5, color: "#f8d084" }}>Note: {s.revisionNote}</small>}
                      <input
                        className="studio-input"
                        style={{ padding: "5px 7px", fontSize: 9 }}
                        placeholder="Output / revision note"
                        value={noteByStage[key] ?? ""}
                        onChange={(e) => setNoteByStage((c) => ({ ...c, [key]: e.target.value }))}
                      />
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                        <button type="button" className="text-button" style={{ fontSize: 9 }}
                          onClick={() => void updateStage(item.id, s.stage, "approved", noteByStage[key] || s.outputSummary)}>
                          ✓ Approve
                        </button>
                        <button type="button" className="text-button" style={{ fontSize: 9, color: "#f8d084" }}
                          onClick={() => void updateStage(item.id, s.stage, "revision_requested", undefined, noteByStage[key] || "Please revise")}>
                          ↺ Revise
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
