import type { DatabaseSync } from "node:sqlite";
import { AIProvider } from "./ai.js";
import { employees } from "./employees.js";
import { recordAudit } from "./schema.js";
import { approximateVisemesFromText, type VoiceEngine } from "./voice.js";
import type { OfficeStore } from "./store.js";

export type MeetingType = "one_on_one" | "group" | "morning" | "evening" | "custom";
export type MeetingLanguage = "en" | "hi" | "hinglish";

export function selectNextSpeaker(
  message: string,
  participantIds: string[],
  lastSpeakerId: string | null,
): string {
  const lower = message.toLowerCase();
  // Explicit mention takes top priority.
  for (const id of participantIds) {
    const emp = employees.find((e) => e.id === id);
    if (!emp) continue;
    if (lower.includes(emp.id) || lower.includes(emp.name.toLowerCase())) {
      return id;
    }
  }
  // Role/topic matching.
  const topicMap: Array<[RegExp, string]> = [
    [/\b(video|edit|footage|audio|silence|reel|short|clip|ffmpeg)\b/i, "siya"],
    [/\b(thumbnail|design|cover|font|color|frame)\b/i, "kabir"],
    [/\b(seo|keyword|title|tag|hashtag|chapter|rank|search)\b/i, "meera"],
    [/\b(comment|reply|community|inbox|spam|abuse|complaint)\b/i, "rohan"],
    [/\b(publish|schedule|upload|post|calendar|youtube|instagram|facebook)\b/i, "kavya"],
    [/\b(analytic|metric|view|reach|impression|ctr|watch time|growth|data)\b/i, "vivaan"],
    [/\b(script|hook|story|caption|dialogue|write)\b/i, "aditi"],
    [/\b(automat|retry|error|bug|workflow|pipeline|api|oauth|webhook|security)\b/i, "ishaan"],
    [/\b(strategy|trend|topic|audience|plan|content idea)\b/i, "aarav"],
    [/\b(summary|summarize|delay|status|team|report|progress|meeting|namaste|hello|hi)\b/i, "ananya"],
  ];
  for (const [pattern, targetId] of topicMap) {
    if (pattern.test(message) && participantIds.includes(targetId)) {
      return targetId;
    }
  }
  // Default: Ananya coordinates if present, otherwise round-robin.
  if (participantIds.includes("ananya") && lastSpeakerId !== "ananya") return "ananya";
  if (!lastSpeakerId) return participantIds[0] ?? "ananya";
  const idx = participantIds.indexOf(lastSpeakerId);
  return participantIds[(idx + 1) % participantIds.length] ?? participantIds[0] ?? "ananya";
}

export function createMeeting(
  db: DatabaseSync,
  input: {
    title: string;
    topic?: string;
    meetingType: MeetingType;
    participantIds: string[];
    language: MeetingLanguage;
    recordingConsent?: boolean;
  },
) {
  const validParticipants = [...new Set(input.participantIds.filter((id) => employees.some((e) => e.id === id)))];
  if (validParticipants.length === 0) validParticipants.push("ananya");
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO meetings (
      id, title, topic, meeting_type, participant_ids_json, language, status,
      recording_consent, started_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
  `).run(
    id,
    input.title.trim().slice(0, 160),
    (input.topic ?? "").trim().slice(0, 1000),
    input.meetingType,
    JSON.stringify(validParticipants),
    input.language,
    input.recordingConsent ? 1 : 0,
    now,
    now,
  );
  recordAudit(db, "user", "meeting_started", "meeting", id, {
    meetingType: input.meetingType,
    participantIds: validParticipants,
    recordingConsent: Boolean(input.recordingConsent),
  });
  return getMeeting(db, id)!;
}

export function listMeetings(db: DatabaseSync, limit = 30) {
  const rows = db.prepare(`
    SELECT * FROM meetings ORDER BY created_at DESC LIMIT ?
  `).all(Math.max(1, Math.min(100, limit))) as Array<Record<string, unknown>>;
  return rows.map(mapMeeting);
}

export function getMeeting(db: DatabaseSync, id: string) {
  const row = db.prepare("SELECT * FROM meetings WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  const messages = db.prepare(`
    SELECT id, meeting_id AS meetingId, speaker_id AS speakerId, speaker_name AS speakerName,
      speaker_role AS speakerRole, content, language, tts_provider AS ttsProvider,
      tts_audio_available AS ttsAudioAvailable, visemes_json AS visemesJson,
      lip_sync_mode AS lipSyncMode, created_at AS createdAt
    FROM meeting_messages WHERE meeting_id = ? ORDER BY created_at ASC
  `).all(id) as Array<Record<string, unknown>>;
  return {
    ...mapMeeting(row),
    messages: messages.map((m) => ({
      id: m.id as string,
      meetingId: m.meetingId as string,
      speakerId: m.speakerId as string,
      speakerName: m.speakerName as string,
      speakerRole: m.speakerRole as string,
      content: m.content as string,
      language: m.language as string,
      ttsProvider: m.ttsProvider as string | null,
      ttsAudioAvailable: Boolean(m.ttsAudioAvailable),
      visemes: m.visemesJson ? JSON.parse(m.visemesJson as string) : [],
      lipSyncMode: m.lipSyncMode as string | null,
      createdAt: m.createdAt as string,
    })),
  };
}

function mapMeeting(row: Record<string, unknown>) {
  return {
    id: row.id as string,
    title: row.title as string,
    topic: row.topic as string,
    meetingType: row.meeting_type as MeetingType,
    participantIds: JSON.parse((row.participant_ids_json as string) || "[]") as string[],
    language: row.language as MeetingLanguage,
    status: row.status as "scheduled" | "active" | "ended",
    recordingConsent: Boolean(row.recording_consent),
    recordingAssetId: row.recording_asset_id as string | null,
    startedAt: row.started_at as string | null,
    endedAt: row.ended_at as string | null,
    durationSeconds: Number(row.duration_seconds ?? 0),
    summary: row.summary as string | null,
    decisions: JSON.parse((row.decisions_json as string) || "[]") as string[],
    actionItems: JSON.parse((row.action_items_json as string) || "[]") as Array<{
      id: string;
      employeeId: string;
      title: string;
      description: string;
      deadline: string | null;
      approved: boolean;
      taskId: string | null;
    }>,
    unresolvedIssues: JSON.parse((row.unresolved_issues_json as string) || "[]") as string[],
    employeeReports: JSON.parse((row.employee_reports_json as string) || "[]") as Array<{ employeeId: string; note: string }>,
    createdAt: row.created_at as string,
  };
}

export function addMeetingMessage(
  db: DatabaseSync,
  input: {
    meetingId: string;
    speakerId: string;
    speakerName: string;
    speakerRole: string;
    content: string;
    language: string;
    ttsProvider?: string | null;
    ttsAudioAvailable?: boolean;
    visemes?: unknown[];
    lipSyncMode?: string | null;
  },
) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO meeting_messages (
      id, meeting_id, speaker_id, speaker_name, speaker_role, content,
      language, tts_provider, tts_audio_available, visemes_json, lip_sync_mode, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, input.meetingId, input.speakerId, input.speakerName, input.speakerRole,
    input.content, input.language, input.ttsProvider ?? null,
    input.ttsAudioAvailable ? 1 : 0,
    input.visemes ? JSON.stringify(input.visemes) : null,
    input.lipSyncMode ?? null,
    now,
  );
  return { id, ...input, createdAt: now };
}

export async function generateMeetingTurn(options: {
  store: OfficeStore;
  provider: AIProvider;
  voiceEngine: VoiceEngine;
  meetingId: string;
  userMessage: string;
  preferredSpeakerId?: string;
  language?: MeetingLanguage;
}) {
  const meeting = getMeeting(options.store.db, options.meetingId);
  if (!meeting) throw new Error("Meeting not found.");
  if (meeting.status !== "active") throw new Error("Meeting has already ended.");

  const lang = options.language ?? meeting.language;
  const userMsg = addMeetingMessage(options.store.db, {
    meetingId: meeting.id,
    speakerId: "user",
    speakerName: "You",
    speakerRole: "Workspace Administrator",
    content: options.userMessage,
    language: lang,
  });

  const lastAiMsg = [...meeting.messages].reverse().find((m) => m.speakerId !== "user");
  const speakerId = options.preferredSpeakerId && meeting.participantIds.includes(options.preferredSpeakerId)
    ? options.preferredSpeakerId
    : selectNextSpeaker(options.userMessage, meeting.participantIds, lastAiMsg ? String(lastAiMsg.speakerId) : null);

  const employee = employees.find((e) => e.id === speakerId) ?? employees[0]!;
  const officeContext = options.store.getManagerContext();
  const recentTranscript = meeting.messages.slice(-10).map((m) => `${m.speakerName}: ${m.content}`).join("\n");

  const languageDirective = lang === "hi"
    ? "Respond in natural, clear Hindi (Devanagari script)."
    : lang === "hinglish"
      ? "Respond in natural, warm Hinglish (Roman script mixing Hindi and English smoothly)."
      : "Respond in clear, professional English.";

  const systemPrompt = `${employee.personality}. You are ${employee.name}, ${employee.role} at Aquantix AI Office.
${employee.systemInstruction}
You are in a live ${meeting.meetingType.replace("_", " ")} meeting ("${meeting.title}"). Topic: ${meeting.topic || "General office check-in"}.
Participants present: ${meeting.participantIds.map((id) => employees.find((e) => e.id === id)?.name ?? id).join(", ")}.
${languageDirective}
Rules:
- Keep your spoken reply concise (2–4 sentences) so it feels natural in a live meeting.
- If the user seems frustrated or stressed, acknowledge it warmly and practically without claiming to be human or encouraging emotional dependency.
- Use ONLY verified office context below. Never invent analytics, completed videos, published posts, or tasks.
- Only one employee speaks per turn; do not script replies for other employees.

Verified Office Context (JSON):
${JSON.stringify(officeContext)}

Recent transcript:
${recentTranscript}`;

  const replyText = await options.provider.complete(systemPrompt, options.userMessage);
  const voiceProfile = options.voiceEngine.getProfile(employee.id);
  const savedVoice = options.store.db.prepare("SELECT * FROM voice_settings WHERE scope_id = ?").get(employee.id) as Record<string, unknown> | undefined;
  const effectiveSpeed = savedVoice ? Number(savedVoice.speed) : voiceProfile.speed;
  const effectiveProvider = savedVoice ? (savedVoice.provider as typeof voiceProfile.provider) : voiceProfile.provider;
  const effectiveVoiceId = savedVoice ? String(savedVoice.voice_id) : voiceProfile.voiceId;

  let tts: import("./voice.js").TTSResult = {
    available: false,
    provider: effectiveProvider,
    lipSyncMode: "text_timing_approximation",
    visemes: approximateVisemesFromText(replyText, effectiveSpeed).visemes,
    estimatedDurationMs: approximateVisemesFromText(replyText, effectiveSpeed).estimatedDurationMs,
    notice: "Browser Web Speech fallback with approximate text-timing visemes.",
  };

  if (effectiveProvider === "openai" || effectiveProvider === "elevenlabs") {
    try {
      const synth = await options.voiceEngine.synthesize({
        text: replyText,
        provider: effectiveProvider,
        voiceId: effectiveVoiceId,
        gender: employee.voice,
        speed: effectiveSpeed,
        language: lang,
      });
      tts = { ...tts, ...synth };
    } catch {
      // Keep honest unavailable notice if remote TTS fails
    }
  }

  const aiMsg = addMeetingMessage(options.store.db, {
    meetingId: meeting.id,
    speakerId: employee.id,
    speakerName: employee.name,
    speakerRole: employee.role,
    content: replyText,
    language: lang,
    ttsProvider: tts.provider,
    ttsAudioAvailable: tts.available,
    visemes: tts.visemes,
    lipSyncMode: tts.lipSyncMode,
  });

  return { userMessage: userMsg, replyMessage: aiMsg, tts };
}

export async function endMeetingWithIntelligence(
  store: OfficeStore,
  provider: AIProvider,
  meetingId: string,
) {
  const meeting = getMeeting(store.db, meetingId);
  if (!meeting) throw new Error("Meeting not found.");
  // Ending again must not overwrite the summary or reset approved action items.
  if (meeting.status === "ended") return meeting;
  const now = new Date();
  const startedMs = meeting.startedAt ? Date.parse(meeting.startedAt) : now.getTime();
  const durationSeconds = Math.max(0, Math.round((now.getTime() - startedMs) / 1000));
  const transcript = meeting.messages.map((m) => `${m.speakerName} (${m.speakerRole}): ${m.content}`).join("\n");

  let summary = "Meeting ended. No AI provider was configured to generate an automated summary; the full transcript is saved.";
  let decisions: string[] = [];
  let actionItems: Array<{ id: string; employeeId: string; title: string; description: string; deadline: string | null; approved: boolean; taskId: string | null }> = [];
  let unresolvedIssues: string[] = [];
  let employeeReports: Array<{ employeeId: string; note: string }> = [];

  if (provider.isConfigured && meeting.messages.length > 0) {
    try {
      const raw = await provider.complete(
        `You are Ananya, the AI Manager summarizing a completed meeting.
Return ONLY valid JSON with this exact shape:
{
  "summary": "concise factual summary of what was discussed",
  "decisions": ["only decisions explicitly agreed in the transcript"],
  "actionItems": [{"employeeId": "registered id", "title": "short task title", "description": "specific agreed task", "deadline": "YYYY-MM-DD or null"}],
  "unresolvedIssues": ["open blockers or unanswered questions"],
  "employeeReports": [{"employeeId": "registered id", "note": "brief note on what this employee reported"}]
}
NEVER invent action items or decisions that were not explicitly discussed and agreed upon in the transcript.`,
        transcript,
        { json: true },
      );
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (typeof parsed.summary === "string") summary = parsed.summary;
      if (Array.isArray(parsed.decisions)) decisions = parsed.decisions.filter((d): d is string => typeof d === "string");
      if (Array.isArray(parsed.unresolvedIssues)) unresolvedIssues = parsed.unresolvedIssues.filter((i): i is string => typeof i === "string");
      if (Array.isArray(parsed.employeeReports)) {
        employeeReports = parsed.employeeReports
          .filter((r): r is { employeeId: string; note: string } => Boolean(r && typeof r === "object" && typeof (r as { employeeId: unknown }).employeeId === "string" && typeof (r as { note: unknown }).note === "string"));
      }
      if (Array.isArray(parsed.actionItems)) {
        actionItems = parsed.actionItems
          .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === "object" && typeof a.title === "string"))
          .map((a) => ({
            id: crypto.randomUUID(),
            employeeId: typeof a.employeeId === "string" && employees.some((e) => e.id === a.employeeId) ? a.employeeId : "ananya",
            title: String(a.title).slice(0, 160),
            description: typeof a.description === "string" ? a.description.slice(0, 2000) : "",
            deadline: typeof a.deadline === "string" ? a.deadline : null,
            approved: false,
            taskId: null,
          }));
      }
    } catch {
      summary = "Meeting ended. Automated summary generation failed; the transcript is preserved safely.";
    }
  }

  store.db.prepare(`
    UPDATE meetings SET status = 'ended', ended_at = ?, duration_seconds = ?,
      summary = ?, decisions_json = ?, action_items_json = ?,
      unresolved_issues_json = ?, employee_reports_json = ?
    WHERE id = ? AND status != 'ended'
  `).run(
    now.toISOString(), durationSeconds, summary,
    JSON.stringify(decisions), JSON.stringify(actionItems),
    JSON.stringify(unresolvedIssues), JSON.stringify(employeeReports),
    meetingId,
  );
  recordAudit(store.db, "user", "meeting_ended", "meeting", meetingId, { durationSeconds, actionItemCount: actionItems.length });
  return getMeeting(store.db, meetingId)!;
}
