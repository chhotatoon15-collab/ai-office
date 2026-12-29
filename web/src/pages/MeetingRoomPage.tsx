import React, { useCallback, useEffect, useRef, useState } from "react";
import { api, type Employee } from "../api.js";
import { EmployeeAvatar, type AvatarState, type VisemeShape } from "../components/Avatar.js";
import {
  createSpeechRecognitionController,
  lipSyncModeLabel,
  playSpeechWithLipSync,
  type PlaybackHandle,
  type VisemeFrame,
} from "../lib/voiceClient.js";

type MeetingActionItem = {
  id: string;
  employeeId: string;
  title: string;
  description: string;
  deadline: string | null;
  approved: boolean;
  taskId: string | null;
};

type MeetingMessage = {
  id: string;
  speakerId: string;
  speakerName: string;
  speakerRole: string;
  content: string;
  language: string;
  ttsProvider: string | null;
  ttsAudioAvailable: boolean;
  lipSyncMode: string | null;
  visemes: VisemeFrame[];
  createdAt: string;
};

type Meeting = {
  id: string;
  title: string;
  topic: string;
  meetingType: "one_on_one" | "group" | "morning" | "evening" | "custom";
  participantIds: string[];
  language: "en" | "hi" | "hinglish";
  status: "scheduled" | "active" | "ended";
  recordingConsent: boolean;
  startedAt: string | null;
  endedAt: string | null;
  durationSeconds: number;
  summary: string | null;
  decisions: string[];
  actionItems: MeetingActionItem[];
  unresolvedIssues: string[];
  employeeReports: Array<{ employeeId: string; note: string }>;
  messages?: MeetingMessage[];
  createdAt: string;
};

export function MeetingRoomPage({
  employees,
  aiConfigured,
  initialSetup,
  onClearInitialSetup,
  onTasksChanged,
}: {
  employees: Employee[];
  aiConfigured: boolean;
  initialSetup: { participantIds: string[]; type: "one_on_one" | "morning" | "group" } | null;
  onClearInitialSetup: () => void;
  onTasksChanged: () => void;
}) {
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [active, setActive] = useState<Meeting | null>(null);
  const [title, setTitle] = useState("Morning AI Office Sync");
  const [topic, setTopic] = useState("Review task progress, blockers, and next content steps.");
  const [meetingType, setMeetingType] = useState<Meeting["meetingType"]>("morning");
  const [language, setLanguage] = useState<Meeting["language"]>("hinglish");
  const [selectedIds, setSelectedIds] = useState<string[]>(["ananya", "aarav", "siya", "kabir", "meera"]);
  const [recordingConsent, setRecordingConsent] = useState(false);

  const [input, setInput] = useState("");
  const [interim, setInterim] = useState("");
  const [listening, setListening] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [targetSpeaker, setTargetSpeaker] = useState<string>("");
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [currentViseme, setCurrentViseme] = useState<VisemeShape>("closed");
  const [lipSyncMode, setLipSyncMode] = useState<string>("");
  const [latestCaption, setLatestCaption] = useState<string>("");
  const [notice, setNotice] = useState<string>("");

  const playbackRef = useRef<PlaybackHandle | null>(null);
  const sttRef = useRef(createSpeechRecognitionController());

  const loadMeetings = useCallback(async () => {
    try {
      const list = await api<Meeting[]>("/api/meetings");
      setMeetings(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load meeting history.");
    }
  }, []);

  useEffect(() => {
    void loadMeetings();
    return () => {
      playbackRef.current?.stop();
      sttRef.current.stop();
    };
  }, [loadMeetings]);

  useEffect(() => {
    if (!initialSetup) return;
    setSelectedIds(initialSetup.participantIds);
    setMeetingType(initialSetup.type);
    setTitle(initialSetup.type === "one_on_one"
      ? `1:1 with ${employees.find((e) => e.id === initialSetup.participantIds[0])?.name ?? "Employee"}`
      : initialSetup.type === "morning" ? "Morning Standup Meeting" : "Team Strategy Meeting");
    onClearInitialSetup();
  }, [initialSetup, employees, onClearInitialSetup]);

  const toggleParticipant = (id: string) => {
    setSelectedIds((curr) => curr.includes(id) ? curr.filter((x) => x !== id) : [...curr, id]);
  };

  async function startMeeting() {
    setError("");
    if (selectedIds.length === 0) {
      setError("Select at least one AI employee to invite.");
      return;
    }
    try {
      const m = await api<Meeting>("/api/meetings", {
        method: "POST",
        body: JSON.stringify({ title, topic, meetingType, participantIds: selectedIds, language, recordingConsent }),
      });
      setActive({ ...m, messages: [] });
      setLatestCaption(`Meeting "${m.title}" started. Ask a question or press the mic to speak.`);
      await loadMeetings();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start meeting.");
    }
  }

  async function openMeeting(id: string) {
    try {
      const m = await api<Meeting>(`/api/meetings/${id}`);
      setActive(m);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load meeting.");
    }
  }

  function interruptSpeech() {
    playbackRef.current?.stop();
    playbackRef.current = null;
    setSpeakingId(null);
    setCurrentViseme("closed");
  }

  async function sendTurn(text: string, overrideSpeaker?: string) {
    if (!active || active.status !== "active" || !text.trim() || busy) return;
    interruptSpeech();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api<{
        userMessage: MeetingMessage;
        replyMessage: MeetingMessage;
        tts: { available: boolean; provider: string; contentType?: string; audioBase64?: string; lipSyncMode: string; visemes: VisemeFrame[]; notice: string };
      }>(`/api/meetings/${active.id}/messages`, {
        method: "POST",
        body: JSON.stringify({
          message: text.trim(),
          speakerId: overrideSpeaker || targetSpeaker || undefined,
          language,
        }),
      });
      setInput("");
      setActive((curr) => curr ? {
        ...curr,
        messages: [...(curr.messages ?? []), result.userMessage, result.replyMessage],
      } : curr);
      setLatestCaption(`${result.replyMessage.speakerName}: ${result.replyMessage.content}`);
      setNotice(result.tts.notice);
      setSpeakingId(result.replyMessage.speakerId);
      const speakerEmp = employees.find((e) => e.id === result.replyMessage.speakerId);
      playbackRef.current = playSpeechWithLipSync({
        text: result.replyMessage.content,
        language,
        audioBase64: result.tts.audioBase64,
        contentType: result.tts.contentType,
        visemes: result.tts.visemes ?? [],
        lipSyncMode: result.tts.lipSyncMode,
        gender: speakerEmp?.voice === "male" ? "male" : "female",
        onViseme: setCurrentViseme,
        onStart: (mode) => setLipSyncMode(mode),
        onEnd: () => {
          setSpeakingId(null);
          setCurrentViseme("closed");
        },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send message.");
    } finally {
      setBusy(false);
    }
  }

  function toggleListening() {
    if (micMuted) {
      setError("Microphone is muted. Unmute before starting voice capture.");
      return;
    }
    if (listening) {
      sttRef.current.stop();
      setListening(false);
      setInterim("");
      return;
    }
    interruptSpeech();
    setError("");
    setListening(true);
    const langCode = language === "hi" ? "hi-IN" : "en-IN";
    sttRef.current.start({
      lang: langCode,
      onInterim: setInterim,
      onFinal: (finalText) => {
        setInterim("");
        setInput((curr) => `${curr}${curr ? " " : ""}${finalText}`);
      },
      onError: (msg) => {
        setError(msg);
        setListening(false);
        setInterim("");
      },
      onEnd: () => setListening(false),
    });
  }

  async function endMeeting() {
    if (!active) return;
    interruptSpeech();
    setBusy(true);
    try {
      const ended = await api<Meeting>(`/api/meetings/${active.id}/end`, { method: "POST" });
      setActive(ended);
      await loadMeetings();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not end meeting.");
    } finally {
      setBusy(false);
    }
  }

  async function approveActionItem(item: MeetingActionItem) {
    if (!active) return;
    try {
      await api(`/api/meetings/${active.id}/action-items/${item.id}/approve`, {
        method: "POST",
        body: JSON.stringify({ title: item.title, description: item.description, employeeId: item.employeeId }),
      });
      await openMeeting(active.id);
      onTasksChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not approve action item.");
    }
  }

  const spotlightId = speakingId || active?.participantIds[0] || "ananya";
  const spotlightEmp = employees.find((e) => e.id === spotlightId);
  const spotlightState: AvatarState = speakingId === spotlightId
    ? "speaking"
    : listening ? "listening"
      : busy ? "thinking" : "idle";

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">LIVE VOICE &amp; TURN-TAKING</div>
          <h1>AI Meeting Room</h1>
          <p>Run 1:1 or group meetings with real turn-taking, live captions, audio-driven lip-sync, and approval-gated action items.</p>
        </div>
        {active && (
          <div style={{ display: "flex", gap: 8 }}>
            <button className="button button-quiet" onClick={() => { interruptSpeech(); setActive(null); }}>
              ← Meeting lobby
            </button>
            {active.status === "active" && (
              <button className="button button-primary" onClick={() => void endMeeting()} disabled={busy}>
                End &amp; summarize
              </button>
            )}
          </div>
        )}
      </div>

      {!aiConfigured && (
        <div className="honest-banner" style={{ marginBottom: 14 }}>
          AI provider is not configured on the server. You can create/end meetings and record transcripts, but live employee replies require <code>AI_API_KEY</code> and <code>AI_MODEL</code>.
        </div>
      )}
      {error && <div className="alert alert-error" role="alert"><span>!</span>{error}<button onClick={() => setError("")}>×</button></div>}

      {!active ? (
        <div className="studio-grid">
          <section className="panel studio-card">
            <h3>Start a new meeting</h3>
            <div className="field-grid">
              <label>Meeting title
                <input className="studio-input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} />
              </label>
              <label>Topic / agenda
                <textarea className="studio-textarea" value={topic} onChange={(e) => setTopic(e.target.value)} />
              </label>
              <div className="form-two-col">
                <label>Meeting type
                  <select className="studio-select" value={meetingType} onChange={(e) => setMeetingType(e.target.value as Meeting["meetingType"])}>
                    <option value="one_on_one">One-to-One</option>
                    <option value="morning">Morning Standup</option>
                    <option value="evening">Evening Review</option>
                    <option value="group">Group Meeting</option>
                    <option value="custom">Custom Topic</option>
                  </select>
                </label>
                <label>Language
                  <select className="studio-select" value={language} onChange={(e) => setLanguage(e.target.value as Meeting["language"])}>
                    <option value="hinglish">Hinglish</option>
                    <option value="hi">Hindi (हिन्दी)</option>
                    <option value="en">English</option>
                  </select>
                </label>
              </div>
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <span style={{ fontSize: 10, color: "#b4c4d8", fontWeight: 600 }}>Invite AI employees ({selectedIds.length})</span>
                  <button type="button" className="text-button" onClick={() => setSelectedIds(employees.map((e) => e.id))}>Invite all 10</button>
                </div>
                <div className="participants-strip">
                  {employees.map((emp) => (
                    <button
                      type="button"
                      key={emp.id}
                      className={`participant-chip ${selectedIds.includes(emp.id) ? "active" : ""}`}
                      onClick={() => toggleParticipant(emp.id)}
                    >
                      <EmployeeAvatar employeeId={emp.id} name={emp.name} size={26} />
                      <span>{emp.name}</span>
                    </button>
                  ))}
                </div>
              </div>
              <label style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input type="checkbox" checked={recordingConsent} onChange={(e) => setRecordingConsent(e.target.checked)} />
                <span>I explicitly consent to saving this meeting’s transcript and notes.</span>
              </label>
              <button className="button button-primary" onClick={() => void startMeeting()}>
                Start live meeting →
              </button>
            </div>
          </section>

          <section className="panel studio-card">
            <h3>Meeting history</h3>
            {meetings.length === 0 ? (
              <p style={{ fontSize: 11, color: "#8093ad" }}>No meetings recorded yet. Start a standup or 1:1 to begin.</p>
            ) : (
              <div className="field-grid">
                {meetings.map((m) => (
                  <button key={m.id} type="button" className="desk-card" onClick={() => void openMeeting(m.id)}>
                    <div className="desk-info">
                      <strong>{m.title}</strong>
                      <span>{m.meetingType.replace("_", " ")} · {m.language} · {m.participantIds.length} participants</span>
                      <small>{m.status.toUpperCase()} · {m.durationSeconds}s</small>
                    </div>
                    <span className={`chip ${m.status === "active" ? "chip-good" : ""}`}>{m.status}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : (
        <div className="meeting-layout">
          <section className="panel meeting-stage">
            <div className="speaker-spotlight">
              <EmployeeAvatar
                employeeId={spotlightId}
                name={spotlightEmp?.name ?? "Ananya"}
                state={spotlightState}
                viseme={speakingId === spotlightId ? currentViseme : "closed"}
                size={112}
                showLabel
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="badge-row">
                  <span className="chip chip-info">{spotlightEmp?.name ?? "Ananya"} · {spotlightEmp?.role}</span>
                  <span className="chip">{active.language}</span>
                  <span className="chip">{lipSyncModeLabel(lipSyncMode)}</span>
                </div>
                <p className="spotlight-caption">{latestCaption || active.topic || "Ready to discuss."}</p>
                {notice && <small style={{ fontSize: 9.5, color: "#8ca2bd" }}>{notice}</small>}
              </div>
            </div>

            <div>
              <div className="zone-badge">
                <span>Participants — click to ask directly</span>
                <span>{listening ? "● Listening…" : micMuted ? "Mic muted" : "Mic ready"}</span>
              </div>
              <div className="participants-strip">
                {active.participantIds.map((pid) => {
                  const emp = employees.find((e) => e.id === pid);
                  if (!emp) return null;
                  return (
                    <button
                      type="button"
                      key={pid}
                      className={`participant-chip ${targetSpeaker === pid || speakingId === pid ? "active" : ""}`}
                      onClick={() => setTargetSpeaker((curr) => curr === pid ? "" : pid)}
                    >
                      <EmployeeAvatar
                        employeeId={emp.id}
                        name={emp.name}
                        state={speakingId === pid ? "speaking" : "idle"}
                        viseme={speakingId === pid ? currentViseme : "closed"}
                        size={30}
                      />
                      <span>{emp.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {active.status === "active" && (
              <>
                {interim && <div className="chip chip-info">Hearing: “{interim}”</div>}
                <form className="chat-input-row" style={{ marginTop: 0 }} onSubmit={(e) => { e.preventDefault(); void sendTurn(input); }}>
                  <input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={targetSpeaker ? `Speak to ${employees.find((e) => e.id === targetSpeaker)?.name}…` : "Speak or type to the meeting…"}
                  />
                  <button type="submit" className="send-button" disabled={busy || !input.trim()}>{busy ? <span className="spinner" /> : "↑"}</button>
                </form>
                <div className="meeting-controls">
                  <button type="button" className={`button ${listening ? "button-primary" : "button-quiet"}`} onClick={toggleListening}>
                    {listening ? "■ Stop listening" : "🎙 Speak (STT)"}
                  </button>
                  <button type="button" className="button button-quiet" onClick={() => { if (!micMuted) { sttRef.current.stop(); setListening(false); } setMicMuted((m) => !m); }}>
                    {micMuted ? "Unmute mic" : "Mute mic"}
                  </button>
                  {speakingId && (
                    <button type="button" className="button button-quiet" onClick={interruptSpeech}>
                      ✋ Interrupt speaker
                    </button>
                  )}
                  <button type="button" className="button button-quiet" onClick={() => void sendTurn("Ananya, please summarize our current status and next steps.", "ananya")} disabled={busy}>
                    Ask Ananya to summarize
                  </button>
                </div>
              </>
            )}

            {active.status === "ended" && (
              <div className="field-grid" style={{ borderTop: "1px solid var(--line)", paddingTop: 14 }}>
                <h3>Meeting Intelligence</h3>
                <p style={{ fontSize: 11, color: "#cbd8ea", lineHeight: 1.6, margin: 0 }}>{active.summary}</p>
                {active.decisions.length > 0 && (
                  <div>
                    <strong style={{ fontSize: 10, color: "#7ee8be" }}>Agreed Decisions</strong>
                    <ul style={{ fontSize: 10.5, color: "#cedaeb", margin: "4px 0" }}>
                      {active.decisions.map((d, i) => <li key={i}>{d}</li>)}
                    </ul>
                  </div>
                )}
                {active.unresolvedIssues.length > 0 && (
                  <div>
                    <strong style={{ fontSize: 10, color: "#f8d084" }}>Unresolved Issues</strong>
                    <ul style={{ fontSize: 10.5, color: "#cedaeb", margin: "4px 0" }}>
                      {active.unresolvedIssues.map((u, i) => <li key={i}>{u}</li>)}
                    </ul>
                  </div>
                )}
                <div>
                  <strong style={{ fontSize: 10, color: "#82d7df" }}>Extracted Action Items (Approval required before queueing)</strong>
                  {active.actionItems.length === 0 ? (
                    <p style={{ fontSize: 10, color: "#7f92ac" }}>No action items extracted from this meeting.</p>
                  ) : (
                    <div className="field-grid" style={{ marginTop: 6 }}>
                      {active.actionItems.map((item) => (
                        <div key={item.id} className="approval-card" style={{ padding: 10 }}>
                          <div>
                            <h3 style={{ fontSize: 11, margin: 0 }}>{item.title}</h3>
                            <p style={{ fontSize: 9.5, margin: "4px 0" }}>{item.description}</p>
                            <span>Owner: {employees.find((e) => e.id === item.employeeId)?.name ?? item.employeeId}{item.deadline ? ` · Due ${item.deadline}` : ""}</span>
                          </div>
                          {item.approved ? (
                            <span className="chip chip-good">Added to queue</span>
                          ) : (
                            <button className="button button-primary" onClick={() => void approveActionItem(item)}>Approve &amp; queue</button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>

          <section className="panel transcript-panel">
            <h3>Live Transcript</h3>
            <div className="transcript-list">
              {(active.messages ?? []).length === 0 ? (
                <p style={{ fontSize: 10.5, color: "#7d90aa" }}>No messages yet. Say namaste to start the discussion.</p>
              ) : (active.messages ?? []).map((msg) => (
                <article key={msg.id} className={`transcript-item ${msg.speakerId === "user" ? "speaker-user" : ""}`}>
                  <header>
                    <strong>{msg.speakerName}</strong>
                    <span>{msg.speakerRole}</span>
                  </header>
                  <p>{msg.content}</p>
                </article>
              ))}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
