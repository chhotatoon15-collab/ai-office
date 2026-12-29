import type { VisemeShape } from "../components/Avatar.js";

export type VisemeFrame = { t: number; d: number; v: VisemeShape };

export type PlaybackHandle = {
  stop: () => void;
};

/**
 * Plays server-generated TTS audio using Web Audio API AnalyserNode so mouth
 * movement tracks real audio amplitude, or falls back transparently to
 * Browser SpeechSynthesis synchronized with the documented approximate viseme
 * timeline (never mislabeled as acoustic phoneme alignment).
 */
export function playSpeechWithLipSync(options: {
  text: string;
  language: "en" | "hi" | "hinglish";
  audioBase64?: string;
  contentType?: string;
  visemes: VisemeFrame[];
  lipSyncMode: string;
  speed?: number;
  pitch?: number;
  volume?: number;
  gender?: "female" | "male";
  onViseme: (viseme: VisemeShape) => void;
  onStart?: (actualMode: string) => void;
  onEnd?: () => void;
}): PlaybackHandle {
  let stopped = false;
  let rafId = 0;
  let audioCtx: AudioContext | null = null;
  let audioEl: HTMLAudioElement | null = null;
  let visemeTimer: number | null = null;

  const finish = () => {
    if (stopped) return;
    stopped = true;
    if (rafId) cancelAnimationFrame(rafId);
    if (visemeTimer) window.clearInterval(visemeTimer);
    if (audioEl) {
      audioEl.pause();
      audioEl.src = "";
      audioEl = null;
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    options.onViseme("closed");
    options.onEnd?.();
  };

  // Path 1: Real server-generated audio buffer (OpenAI / ElevenLabs)
  if (options.audioBase64 && options.contentType) {
    try {
      const binary = atob(options.audioBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: options.contentType });
      const url = URL.createObjectURL(blob);
      audioEl = new Audio(url);
      audioEl.volume = Math.max(0, Math.min(1, options.volume ?? 1));

      const AudioCtx = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        audioCtx = new AudioCtx();
        const source = audioCtx.createMediaElementSource(audioEl);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        analyser.connect(audioCtx.destination);
        const freqData = new Uint8Array(analyser.frequencyBinCount);

        const hasExactVisemes = options.lipSyncMode === "viseme_timing" && options.visemes.length > 0;
        const tick = () => {
          if (stopped || !audioEl) return;
          if (hasExactVisemes) {
            const elapsedMs = audioEl.currentTime * 1000;
            const frame = options.visemes.find((f) => elapsedMs >= f.t && elapsedMs < f.t + f.d);
            options.onViseme(frame ? frame.v : "closed");
          } else {
            analyser.getByteFrequencyData(freqData);
            let sum = 0;
            let high = 0;
            for (let i = 2; i < 28; i++) sum += freqData[i] ?? 0;
            for (let i = 28; i < 64; i++) high += freqData[i] ?? 0;
            const avg = sum / 26;
            const highAvg = high / 36;
            if (avg < 18) options.onViseme("closed");
            else if (avg > 110) options.onViseme("aa");
            else if (highAvg > avg * 0.72) options.onViseme("ee");
            else if (avg > 60) options.onViseme("oo");
            else options.onViseme("l");
          }
          rafId = requestAnimationFrame(tick);
        };
        audioEl.onplay = () => {
          options.onStart?.(hasExactVisemes ? "viseme_timing" : "audio_amplitude_approximation");
          rafId = requestAnimationFrame(tick);
        };
      } else {
        audioEl.onplay = () => options.onStart?.("audio_no_analyser");
      }

      audioEl.onended = () => {
        URL.revokeObjectURL(url);
        finish();
      };
      audioEl.onerror = () => {
        URL.revokeObjectURL(url);
        finish();
      };
      void audioEl.play().catch(() => finish());
      return {
        stop: () => {
          URL.revokeObjectURL(url);
          finish();
        },
      };
    } catch {
      // Fall through to browser speech synthesis if audio decoding fails
    }
  }

  // Path 2: Browser Web Speech API fallback (clearly labeled)
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(options.text);
    const hasDevanagari = /[\u0900-\u097f]/.test(options.text);
    utterance.lang = options.language === "hi" || hasDevanagari ? "hi-IN" : "en-IN";
    utterance.rate = Math.max(0.5, Math.min(2.0, options.speed ?? 1));
    utterance.pitch = Math.max(0.5, Math.min(2.0, options.pitch ?? 1));
    utterance.volume = Math.max(0, Math.min(1, options.volume ?? 1));

    const voices = window.speechSynthesis.getVoices();
    const preferred = voices.find((v) =>
      v.lang.toLowerCase().startsWith(utterance.lang.slice(0, 2).toLowerCase())
      && (options.gender === "female" ? /female|woman|zira|heera|kalpana|samantha|lekha/i.test(v.name) : /male|man|ravi|david|prabhat|alex/i.test(v.name)),
    ) ?? voices.find((v) => v.lang.toLowerCase().startsWith(utterance.lang.slice(0, 2).toLowerCase()));
    if (preferred) utterance.voice = preferred;

    const startTime = Date.now();
    utterance.onstart = () => {
      options.onStart?.("browser_text_timing_approximation");
      visemeTimer = window.setInterval(() => {
        if (stopped) return;
        const elapsed = Date.now() - startTime;
        const frame = options.visemes.find((f) => elapsed >= f.t && elapsed < f.t + f.d);
        options.onViseme(frame ? frame.v : "closed");
      }, 45);
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    window.speechSynthesis.speak(utterance);
    return {
      stop: () => {
        window.speechSynthesis.cancel();
        finish();
      },
    };
  }

  options.onStart?.("none");
  globalThis.setTimeout(finish, 150);
  return { stop: finish };
}

export function lipSyncModeLabel(mode: string | null | undefined): string {
  switch (mode) {
    case "viseme_timing":
      return "Character/Viseme timing (server)";
    case "audio_amplitude_approximation":
      return "Audio amplitude sync (approx.)";
    case "browser_text_timing_approximation":
    case "text_timing_approximation":
      return "Browser voice · text-timing approx.";
    default:
      return "Visual idle (no audio)";
  }
}

export type SpeechRecognitionController = {
  supported: boolean;
  start: (options: {
    lang: "hi-IN" | "en-IN" | "en-US";
    onInterim: (text: string) => void;
    onFinal: (text: string) => void;
    onError: (message: string) => void;
    onEnd: () => void;
  }) => void;
  stop: () => void;
};

export function createSpeechRecognitionController(): SpeechRecognitionController {
  type Rec = {
    lang: string;
    interimResults: boolean;
    continuous: boolean;
    onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
    onerror: ((e: { error: string }) => void) | null;
    onend: (() => void) | null;
    start: () => void;
    stop: () => void;
  };
  const win = window as Window & {
    SpeechRecognition?: new () => Rec;
    webkitSpeechRecognition?: new () => Rec;
  };
  const Ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
  let active: Rec | null = null;

  return {
    supported: Boolean(Ctor),
    start: ({ lang, onInterim, onFinal, onError, onEnd }) => {
      if (!Ctor) {
        onError("Speech recognition is not supported in this browser. Type your message instead.");
        return;
      }
      try {
        active?.stop();
      } catch {
        // ignore
      }
      const rec = new Ctor();
      rec.lang = lang;
      rec.interimResults = true;
      rec.continuous = false;
      rec.onresult = (event) => {
        let interim = "";
        let finalText = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const item = event.results[i];
          if (!item) continue;
          if (item.isFinal) finalText += item[0].transcript;
          else interim += item[0].transcript;
        }
        if (interim) onInterim(interim);
        if (finalText.trim()) onFinal(finalText.trim());
      };
      rec.onerror = (e) => {
        const msg = e.error === "not-allowed"
          ? "Microphone permission was denied. Enable mic access in browser settings."
          : e.error === "no-speech"
            ? "No speech detected. Try speaking closer to your microphone."
            : `Speech recognition error: ${e.error}`;
        onError(msg);
      };
      rec.onend = () => {
        active = null;
        onEnd();
      };
      active = rec;
      try {
        rec.start();
      } catch {
        active = null;
        onError("Could not start microphone listening.");
      }
    },
    stop: () => {
      try {
        active?.stop();
      } catch {
        // ignore
      }
      active = null;
    },
  };
}
