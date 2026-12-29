import { employees } from "./employees.js";

export type VoiceProviderId = "openai" | "elevenlabs" | "browser" | "unavailable";

export type EmployeeVoiceProfile = {
  scopeId: string;
  provider: VoiceProviderId;
  voiceId: string;
  gender: "female" | "male";
  language: "en" | "hi" | "hinglish";
  speed: number;
  pitch: number;
  volume: number;
  description: string;
};

export type VisemeFrame = {
  t: number; // ms offset from start
  d: number; // ms duration
  v: "closed" | "aa" | "ee" | "oo" | "fv" | "mbp" | "l";
};

export type TTSResult = {
  available: boolean;
  provider: VoiceProviderId;
  contentType?: string;
  audioBase64?: string;
  lipSyncMode: "viseme_timing" | "audio_amplitude_approximation" | "text_timing_approximation" | "none";
  visemes: VisemeFrame[];
  estimatedDurationMs: number;
  notice: string;
};

export const defaultVoiceProfiles: Record<string, EmployeeVoiceProfile> = {
  ananya: { scopeId: "ananya", provider: "browser", voiceId: "nova", gender: "female", language: "hinglish", speed: 0.98, pitch: 1.05, volume: 1.0, description: "Warm, reassuring Indian office manager voice" },
  aarav: { scopeId: "aarav", provider: "browser", voiceId: "onyx", gender: "male", language: "hinglish", speed: 1.03, pitch: 0.96, volume: 1.0, description: "Energetic, analytical strategist voice" },
  siya: { scopeId: "siya", provider: "browser", voiceId: "shimmer", gender: "female", language: "hinglish", speed: 1.02, pitch: 1.08, volume: 1.0, description: "Expressive, creative video director voice" },
  kabir: { scopeId: "kabir", provider: "browser", voiceId: "echo", gender: "male", language: "hinglish", speed: 1.0, pitch: 0.98, volume: 1.0, description: "Calm, visual designer voice" },
  meera: { scopeId: "meera", provider: "browser", voiceId: "alloy", gender: "female", language: "en", speed: 0.97, pitch: 1.03, volume: 1.0, description: "Crisp, clear SEO analyst voice" },
  rohan: { scopeId: "rohan", provider: "browser", voiceId: "fable", gender: "male", language: "hinglish", speed: 0.96, pitch: 0.94, volume: 1.0, description: "Patient, courteous community manager voice" },
  kavya: { scopeId: "kavya", provider: "browser", voiceId: "nova", gender: "female", language: "en", speed: 1.0, pitch: 1.02, volume: 1.0, description: "Organized, steady publishing manager voice" },
  vivaan: { scopeId: "vivaan", provider: "browser", voiceId: "onyx", gender: "male", language: "en", speed: 0.95, pitch: 0.92, volume: 1.0, description: "Measured, evidence-focused analytics voice" },
  aditi: { scopeId: "aditi", provider: "browser", voiceId: "shimmer", gender: "female", language: "hinglish", speed: 1.04, pitch: 1.1, volume: 1.0, description: "Lively, storytelling scriptwriter voice" },
  ishaan: { scopeId: "ishaan", provider: "browser", voiceId: "echo", gender: "male", language: "en", speed: 0.99, pitch: 0.95, volume: 1.0, description: "Methodical, systems-minded engineer voice" },
};

/**
 * Generates documented approximate viseme timings from spoken text.
 * Clearly labeled as "text_timing_approximation" — never misrepresented as
 * acoustic phoneme alignment.
 */
export function approximateVisemesFromText(text: string, speed = 1.0): { visemes: VisemeFrame[]; estimatedDurationMs: number } {
  const safeSpeed = Math.max(0.5, Math.min(2.0, speed));
  const msPerChar = 58 / safeSpeed;
  const visemes: VisemeFrame[] = [];
  let cursor = 0;

  for (const ch of text.toLowerCase()) {
    let v: VisemeFrame["v"] = "closed";
    let d = msPerChar;

    if ("aआअा".includes(ch)) v = "aa";
    else if ("eiइईएऐेैीि".includes(ch)) v = "ee";
    else if ("ouउऊओऔोौुू".includes(ch)) v = "oo";
    else if ("fvफव".includes(ch)) v = "fv";
    else if ("mbpमबपभ".includes(ch)) v = "mbp";
    else if ("lrtdnलरतदधननटड".includes(ch)) v = "l";
    else if (".,!?।;:\n".includes(ch)) {
      v = "closed";
      d = msPerChar * 3.2;
    } else if (ch === " ") {
      v = "closed";
      d = msPerChar * 0.7;
    } else if (/[a-z\u0900-\u097f]/.test(ch)) {
      v = cursor % 2 === 0 ? "aa" : "ee";
    } else {
      continue;
    }

    const prev = visemes[visemes.length - 1];
    if (prev && prev.v === v) {
      prev.d = Math.round(prev.d + d);
    } else {
      visemes.push({ t: Math.round(cursor), d: Math.round(d), v });
    }
    cursor += d;
  }

  visemes.push({ t: Math.round(cursor), d: 80, v: "closed" });
  return { visemes: visemes.slice(0, 600), estimatedDurationMs: Math.round(cursor + 80) };
}

export class VoiceEngine {
  readonly openAiKey: string | undefined;
  readonly openAiBaseUrl: string;
  readonly openAiTtsModel: string;
  readonly elevenLabsKey: string | undefined;
  readonly fetcher: typeof fetch;

  constructor(env: NodeJS.ProcessEnv = process.env, fetcher: typeof fetch = fetch) {
    this.openAiKey = env.TTS_OPENAI_API_KEY?.trim() || env.OPENAI_API_KEY?.trim() || undefined;
    this.openAiBaseUrl = (env.TTS_OPENAI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/+$/, "");
    this.openAiTtsModel = env.TTS_OPENAI_MODEL?.trim() || "tts-1";
    this.elevenLabsKey = env.ELEVENLABS_API_KEY?.trim() || undefined;
    this.fetcher = fetcher;
  }

  getProviderStatuses() {
    return [
      {
        id: "openai" as VoiceProviderId,
        name: "OpenAI TTS",
        configured: Boolean(this.openAiKey),
        serverSide: true,
        supportsLanguages: ["en", "hi", "hinglish"],
        supportsPitch: false,
        supportsPhonemeTimings: false,
        lipSyncNote: "Uses Web Audio API amplitude analysis (approximate) when playing returned MP3.",
        requiredEnv: ["TTS_OPENAI_API_KEY (or OPENAI_API_KEY)"],
      },
      {
        id: "elevenlabs" as VoiceProviderId,
        name: "ElevenLabs TTS",
        configured: Boolean(this.elevenLabsKey),
        serverSide: true,
        supportsLanguages: ["en", "hi", "hinglish"],
        supportsPitch: false,
        supportsPhonemeTimings: true,
        lipSyncNote: "Uses character alignment endpoint when configured; otherwise audio amplitude approximation.",
        requiredEnv: ["ELEVENLABS_API_KEY"],
      },
      {
        id: "browser" as VoiceProviderId,
        name: "Browser Web Speech API",
        configured: true,
        serverSide: false,
        supportsLanguages: ["en", "hi", "hinglish"],
        supportsPitch: true,
        supportsPhonemeTimings: false,
        lipSyncNote: "Browser-local fallback using speech boundary/text-timing approximation. Not a server TTS provider.",
        requiredEnv: [],
      },
    ];
  }

  getProfile(employeeId: string): EmployeeVoiceProfile {
    return defaultVoiceProfiles[employeeId] ?? {
      scopeId: employeeId,
      provider: "browser",
      voiceId: "nova",
      gender: employees.find((e) => e.id === employeeId)?.voice ?? "female",
      language: "hinglish",
      speed: 1.0,
      pitch: 1.0,
      volume: 1.0,
      description: "Default voice profile",
    };
  }

  async synthesize(options: {
    text: string;
    provider?: VoiceProviderId;
    voiceId?: string;
    gender?: "female" | "male";
    speed?: number;
    language?: "en" | "hi" | "hinglish";
  }): Promise<TTSResult> {
    const cleanText = options.text.trim().slice(0, 2000);
    const speed = Math.max(0.5, Math.min(2.0, options.speed ?? 1.0));
    const approx = approximateVisemesFromText(cleanText, speed);
    const chosenProvider = options.provider ?? (this.openAiKey ? "openai" : this.elevenLabsKey ? "elevenlabs" : "unavailable");

    if (chosenProvider === "browser") {
      return {
        available: false,
        provider: "browser",
        lipSyncMode: "text_timing_approximation",
        visemes: approx.visemes,
        estimatedDurationMs: approx.estimatedDurationMs,
        notice: "No server-side audio generated. Client should use Browser Web Speech API with approximate text-timing lip-sync.",
      };
    }

    if (chosenProvider === "openai" && this.openAiKey) {
      const voice = ["alloy", "echo", "fable", "onyx", "nova", "shimmer"].includes(options.voiceId ?? "")
        ? options.voiceId!
        : options.gender === "male" ? "onyx" : "nova";
      const response = await this.fetcher(`${this.openAiBaseUrl}/audio/speech`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.openAiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: this.openAiTtsModel,
          input: cleanText,
          voice,
          speed,
          response_format: "mp3",
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!response.ok) {
        return {
          available: false,
          provider: "openai",
          lipSyncMode: "none",
          visemes: [],
          estimatedDurationMs: approx.estimatedDurationMs,
          notice: `OpenAI TTS returned HTTP ${response.status}. No voice audio was generated.`,
        };
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      return {
        available: true,
        provider: "openai",
        contentType: "audio/mpeg",
        audioBase64: bytes.toString("base64"),
        lipSyncMode: "audio_amplitude_approximation",
        visemes: approx.visemes,
        estimatedDurationMs: approx.estimatedDurationMs,
        notice: "Audio generated via OpenAI TTS. Lip-sync uses Web Audio amplitude analysis (approximate).",
      };
    }

    if (chosenProvider === "elevenlabs" && this.elevenLabsKey) {
      const voiceId = options.voiceId && options.voiceId.length > 10
        ? options.voiceId
        : options.gender === "male" ? "pNInz6obpgDQGcFmaJgB" : "21m00Tcm4TlvDq8ikWAM";
      const response = await this.fetcher(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps`, {
        method: "POST",
        headers: {
          "xi-api-key": this.elevenLabsKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: cleanText,
          model_id: "eleven_multilingual_v2",
          voice_settings: { stability: 0.5, similarity_boost: 0.75, speed },
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!response.ok) {
        return {
          available: false,
          provider: "elevenlabs",
          lipSyncMode: "none",
          visemes: [],
          estimatedDurationMs: approx.estimatedDurationMs,
          notice: `ElevenLabs TTS returned HTTP ${response.status}. No voice audio was generated.`,
        };
      }
      const data = await response.json() as {
        audio_base64?: string;
        alignment?: { characters?: string[]; character_start_times_seconds?: number[]; character_end_times_seconds?: number[] };
      };
      let visemes = approx.visemes;
      let lipSyncMode: TTSResult["lipSyncMode"] = "audio_amplitude_approximation";
      if (data.alignment?.characters && data.alignment.character_start_times_seconds && data.alignment.character_end_times_seconds) {
        visemes = data.alignment.characters.slice(0, 600).map((ch, idx) => {
          const startMs = Math.round((data.alignment!.character_start_times_seconds![idx] ?? 0) * 1000);
          const endMs = Math.round((data.alignment!.character_end_times_seconds![idx] ?? 0) * 1000);
          const lower = ch.toLowerCase();
          const v: VisemeFrame["v"] = "aआअा".includes(lower) ? "aa"
            : "eiइईएऐ".includes(lower) ? "ee"
              : "ouउऊओऔ".includes(lower) ? "oo"
                : "fvफव".includes(lower) ? "fv"
                  : "mbpमबप".includes(lower) ? "mbp"
                    : "lrtnd".includes(lower) ? "l" : "closed";
          return { t: startMs, d: Math.max(20, endMs - startMs), v };
        });
        lipSyncMode = "viseme_timing";
      }
      return {
        available: Boolean(data.audio_base64),
        provider: "elevenlabs",
        contentType: "audio/mpeg",
        audioBase64: data.audio_base64,
        lipSyncMode,
        visemes,
        estimatedDurationMs: approx.estimatedDurationMs,
        notice: lipSyncMode === "viseme_timing"
          ? "Audio generated via ElevenLabs with character-level timing alignment."
          : "Audio generated via ElevenLabs. Lip-sync uses approximate amplitude analysis.",
      };
    }

    return {
      available: false,
      provider: "unavailable",
      lipSyncMode: "text_timing_approximation",
      visemes: approx.visemes,
      estimatedDurationMs: approx.estimatedDurationMs,
      notice: "No server-side TTS provider is configured (set TTS_OPENAI_API_KEY or ELEVENLABS_API_KEY). Never claiming server voice was generated.",
    };
  }
}
