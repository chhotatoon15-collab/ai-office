import React, { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";
import { playSpeechWithLipSync } from "../lib/voiceClient.js";

type Capabilities = {
  mediaTools: { ffmpegAvailable: boolean; ffprobeAvailable: boolean; ffmpegVersion: string | null; ffprobeVersion: string | null };
  tokenEncryption: string;
  aiConfigured: boolean;
  aiProvider: string;
  aiModel: string | null;
  voiceProviders: Array<{ id: string; name: string; configured: boolean; serverSide: boolean; requiredEnv: string[]; lipSyncNote: string }>;
  rateLimiting: { enabled: boolean; maxRequestsPerMinute: number };
  uploadLimitsMb: Record<string, number>;
};

type VoiceProfile = {
  employeeId: string;
  name: string;
  role: string;
  provider: "openai" | "elevenlabs" | "browser";
  voiceId: string;
  gender: "female" | "male";
  language: "en" | "hi" | "hinglish";
  speed: number;
  pitch: number;
  volume: number;
  description: string;
};

type AuditLog = {
  id: string;
  actor: string;
  action: string;
  resourceType: string;
  createdAt: string;
};

export function ConfigPage({ health }: { health: { ai: string; database: string; aiProvider?: string; aiModel?: string | null; agentWorker?: string } | null }) {
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [profiles, setProfiles] = useState<VoiceProfile[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const [c, v, a] = await Promise.all([
        api<Capabilities>("/api/system/capabilities"),
        api<{ profiles: VoiceProfile[] }>("/api/voice/status"),
        api<AuditLog[]>("/api/audit-logs?limit=25"),
      ]);
      setCaps(c);
      setProfiles(v.profiles);
      setAuditLogs(a);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load system configuration.");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function saveProfile(p: VoiceProfile) {
    setError("");
    setNotice("");
    try {
      await api(`/api/voice/settings/${p.employeeId}`, {
        method: "PUT",
        body: JSON.stringify(p),
      });
      setNotice(`Saved voice profile for ${p.name}.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save voice settings.");
    }
  }

  async function previewVoice(p: VoiceProfile) {
    setNotice("");
    const text = p.language === "hi"
      ? `नमस्ते! मैं ${p.name} हूँ, Aquantix AI Office से।`
      : p.language === "hinglish"
        ? `Namaste! Main ${p.name} hoon, aapki ${p.role}.`
        : `Hello! I am ${p.name}, your ${p.role} at Aquantix AI Office.`;
    try {
      const res = await api<{ available: boolean; contentType?: string; audioBase64?: string; visemes: []; lipSyncMode: string; notice: string }>("/api/voice/synthesize", {
        method: "POST",
        body: JSON.stringify({ text, employeeId: p.employeeId, provider: p.provider, voiceId: p.voiceId, gender: p.gender, speed: p.speed, language: p.language }),
      });
      setNotice(res.notice);
      playSpeechWithLipSync({
        text,
        language: p.language,
        audioBase64: res.audioBase64,
        contentType: res.contentType,
        visemes: res.visemes,
        lipSyncMode: res.lipSyncMode,
        speed: p.speed,
        pitch: p.pitch,
        volume: p.volume,
        gender: p.gender,
        onViseme: () => {},
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Voice preview failed.");
    }
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">WORKSPACE HEALTH &amp; VOICE ENGINE</div>
          <h1>Configuration</h1>
          <p>Server-side service status, security controls, pluggable TTS voice profiles, and audit trail. Credentials stay server-side.</p>
        </div>
      </div>

      {error && <div className="alert alert-error" role="alert"><span>!</span>{error}<button onClick={() => setError("")}>×</button></div>}
      {notice && <div className="honest-banner" style={{ marginBottom: 14 }}>{notice}</div>}

      <section className="panel settings-panel" style={{ marginBottom: 14 }}>
        <div className="panel-heading"><div><div className="eyebrow">SERVICE STATUS</div><h2>Connected services &amp; security</h2></div></div>
        <div className="setting-row"><div><strong>Workspace database</strong><span>Persistent SQLite store for this instance</span></div><span className={`health-badge ${health?.database === "connected" ? "healthy" : "unhealthy"}`}><i />{health?.database ?? "unknown"}</span></div>
        <div className="setting-row"><div><strong>AI provider</strong><span>{health?.aiProvider ?? "openai-compatible"} · {health?.aiModel ?? "model not selected"} · Worker: {health?.agentWorker ?? "unknown"}</span></div><span className={`health-badge ${health?.ai === "configured" ? "healthy" : "unconfigured"}`}><i />{health?.ai === "configured" ? "Configured" : "Not configured"}</span></div>
        <div className="setting-row"><div><strong>FFmpeg / FFprobe</strong><span>{caps?.mediaTools.ffmpegVersion ?? "Not installed"}</span></div><span className={`health-badge ${caps?.mediaTools.ffmpegAvailable ? "healthy" : "unconfigured"}`}><i />{caps?.mediaTools.ffmpegAvailable ? "Available" : "Missing"}</span></div>
        <div className="setting-row"><div><strong>OAuth token encryption (AES-256-GCM)</strong><span>{caps?.tokenEncryption === "configured" ? "TOKEN_ENCRYPTION_KEY set" : "Using ephemeral dev key — set TOKEN_ENCRYPTION_KEY in production"}</span></div><span className={`health-badge ${caps?.tokenEncryption === "configured" ? "healthy" : "unconfigured"}`}><i />{caps?.tokenEncryption ?? "unknown"}</span></div>
        <div className="setting-row"><div><strong>API rate limiting</strong><span>{caps?.rateLimiting.maxRequestsPerMinute ?? 300} requests/min per IP</span></div><span className="health-badge healthy"><i />Enabled</span></div>
      </section>

      <section className="panel studio-card" style={{ marginBottom: 14 }}>
        <h3>Pluggable Voice Providers</h3>
        <div className="field-grid">
          {(caps?.voiceProviders ?? []).map((vp) => (
            <div key={vp.id} className="setting-row" style={{ minHeight: 54 }}>
              <div>
                <strong>{vp.name} {vp.serverSide ? "(Server-side)" : "(Browser-local fallback)"}</strong>
                <span>{vp.lipSyncNote}</span>
              </div>
              <span className={`chip ${vp.configured ? "chip-good" : "chip-warn"}`}>{vp.configured ? "Ready" : "Env key needed"}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="panel studio-card" style={{ marginBottom: 14 }}>
        <h3>Employee Voice Profiles</h3>
        <div className="field-grid">
          {profiles.map((p) => (
            <div key={p.employeeId} style={{ display: "grid", gridTemplateColumns: "140px 120px 100px 90px 1fr auto auto", gap: 8, alignItems: "center", padding: "8px 0", borderBottom: "1px solid var(--line)" }}>
              <div><strong style={{ fontSize: 11 }}>{p.name}</strong><div style={{ fontSize: 9, color: "#7f92ac" }}>{p.role}</div></div>
              <select className="studio-select" value={p.provider} onChange={(e) => setProfiles((curr) => curr.map((x) => x.employeeId === p.employeeId ? { ...x, provider: e.target.value as VoiceProfile["provider"] } : x))}>
                <option value="browser">Browser TTS</option>
                <option value="openai">OpenAI TTS</option>
                <option value="elevenlabs">ElevenLabs</option>
              </select>
              <select className="studio-select" value={p.language} onChange={(e) => setProfiles((curr) => curr.map((x) => x.employeeId === p.employeeId ? { ...x, language: e.target.value as VoiceProfile["language"] } : x))}>
                <option value="hinglish">Hinglish</option>
                <option value="hi">Hindi</option>
                <option value="en">English</option>
              </select>
              <select className="studio-select" value={p.gender} onChange={(e) => setProfiles((curr) => curr.map((x) => x.employeeId === p.employeeId ? { ...x, gender: e.target.value as VoiceProfile["gender"] } : x))}>
                <option value="female">Female</option>
                <option value="male">Male</option>
              </select>
              <div style={{ display: "flex", gap: 8, fontSize: 9, alignItems: "center" }}>
                <label>Speed {p.speed.toFixed(2)}<input type="range" min="0.6" max="1.6" step="0.05" value={p.speed} onChange={(e) => setProfiles((curr) => curr.map((x) => x.employeeId === p.employeeId ? { ...x, speed: Number(e.target.value) } : x))} /></label>
                <label>Pitch {p.pitch.toFixed(2)}<input type="range" min="0.6" max="1.5" step="0.05" value={p.pitch} onChange={(e) => setProfiles((curr) => curr.map((x) => x.employeeId === p.employeeId ? { ...x, pitch: Number(e.target.value) } : x))} /></label>
              </div>
              <button type="button" className="button button-quiet" onClick={() => void previewVoice(p)}>▶ Preview</button>
              <button type="button" className="button button-primary" onClick={() => void saveProfile(p)}>Save</button>
            </div>
          ))}
        </div>
      </section>

      <section className="panel studio-card">
        <h3>Recent Audit Trail</h3>
        {auditLogs.length === 0 ? (
          <p style={{ fontSize: 10.5, color: "#7f92ac" }}>No audit events recorded yet.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead><tr><th>ACTION</th><th>ACTOR</th><th>RESOURCE</th><th>TIME</th></tr></thead>
              <tbody>
                {auditLogs.map((l) => (
                  <tr key={l.id}>
                    <td><strong>{l.action}</strong></td>
                    <td>{l.actor}</td>
                    <td>{l.resourceType}</td>
                    <td>{new Date(l.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
