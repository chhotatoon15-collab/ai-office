import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { promisify } from "node:util";
import { join } from "node:path";

const execFileAsync = promisify(execFile);

export type MediaToolStatus = {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  ffmpegVersion: string | null;
  ffprobeVersion: string | null;
};

export type SilenceSegment = {
  start: number;
  end: number;
  duration: number;
};

export type VideoAnalysis = {
  toolsAvailable: boolean;
  durationSeconds: number | null;
  resolution: string | null;
  aspectRatio: string | null;
  fps: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  audioChannels: number | null;
  audioSampleRate: number | null;
  bitrateBps: number | null;
  fileSizeBytes: number | null;
  silences: SilenceSegment[];
  blackFrames: SilenceSegment[];
  meanVolumeDb: number | null;
  maxVolumeDb: number | null;
  qualityNotes: string[];
  aiSuggestionsDistinctNote: string;
};

let cachedToolStatus: MediaToolStatus | null = null;

export async function detectMediaTools(force = false): Promise<MediaToolStatus> {
  if (cachedToolStatus && !force) return cachedToolStatus;
  let ffmpegVersion: string | null = null;
  let ffprobeVersion: string | null = null;
  try {
    const { stdout } = await execFileAsync("ffmpeg", ["-version"], { timeout: 4000 });
    ffmpegVersion = stdout.split("\n")[0]?.trim() ?? "available";
  } catch {
    ffmpegVersion = null;
  }
  try {
    const { stdout } = await execFileAsync("ffprobe", ["-version"], { timeout: 4000 });
    ffprobeVersion = stdout.split("\n")[0]?.trim() ?? "available";
  } catch {
    ffprobeVersion = null;
  }
  cachedToolStatus = {
    ffmpegAvailable: Boolean(ffmpegVersion),
    ffprobeAvailable: Boolean(ffprobeVersion),
    ffmpegVersion,
    ffprobeVersion,
  };
  return cachedToolStatus;
}

export async function probeMediaFile(absolutePath: string): Promise<Record<string, unknown>> {
  const tools = await detectMediaTools();
  if (!tools.ffprobeAvailable) {
    throw new Error("FFprobe is not installed on the server. Metadata extraction is unavailable.");
  }
  const { stdout } = await execFileAsync("ffprobe", [
    "-v", "quiet",
    "-print_format", "json",
    "-show_format",
    "-show_streams",
    absolutePath,
  ], { timeout: 20_000, maxBuffer: 5 * 1024 * 1024 });
  return JSON.parse(stdout) as Record<string, unknown>;
}

function parseFps(raw: string | undefined): number | null {
  if (!raw || raw === "0/0") return null;
  const [n, d] = raw.split("/").map(Number);
  if (!n || !d) return null;
  return Math.round((n / d) * 100) / 100;
}

function parseSilences(stderr: string): SilenceSegment[] {
  const segments: SilenceSegment[] = [];
  let currentStart: number | null = null;
  for (const line of stderr.split("\n")) {
    const startMatch = line.match(/silence_start:\s*([0-9.]+)/);
    if (startMatch) currentStart = Number(startMatch[1]);
    const endMatch = line.match(/silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)/);
    if (endMatch && currentStart !== null) {
      segments.push({
        start: Math.round(currentStart * 100) / 100,
        end: Math.round(Number(endMatch[1]) * 100) / 100,
        duration: Math.round(Number(endMatch[2]) * 100) / 100,
      });
      currentStart = null;
    }
  }
  return segments;
}

function parseBlackFrames(stderr: string): SilenceSegment[] {
  const segments: SilenceSegment[] = [];
  for (const line of stderr.split("\n")) {
    const m = line.match(/black_start:([0-9.]+)\s+black_end:([0-9.]+)\s+black_duration:([0-9.]+)/);
    if (m) {
      segments.push({
        start: Math.round(Number(m[1]) * 100) / 100,
        end: Math.round(Number(m[2]) * 100) / 100,
        duration: Math.round(Number(m[3]) * 100) / 100,
      });
    }
  }
  return segments;
}

export async function analyzeVideoFile(absolutePath: string): Promise<{ ffprobe: Record<string, unknown>; analysis: VideoAnalysis }> {
  const tools = await detectMediaTools();
  if (!tools.ffprobeAvailable || !tools.ffmpegAvailable) {
    throw new Error("FFmpeg/FFprobe are not installed on this server.");
  }
  const ffprobe = await probeMediaFile(absolutePath);
  const streams = (ffprobe.streams as Array<Record<string, unknown>> | undefined) ?? [];
  const format = (ffprobe.format as Record<string, unknown> | undefined) ?? {};
  const video = streams.find((s) => s.codec_type === "video");
  const audio = streams.find((s) => s.codec_type === "audio");

  const width = video ? Number(video.width) : null;
  const height = video ? Number(video.height) : null;
  const durationSeconds = format.duration ? Math.round(Number(format.duration) * 100) / 100 : null;
  const bitrateBps = format.bit_rate ? Number(format.bit_rate) : null;
  const fileSizeBytes = existsSync(absolutePath) ? statSync(absolutePath).size : null;

  let stderr = "";
  try {
    const filter = audio
      ? ["-af", "silencedetect=noise=-35dB:d=0.6,volumedetect"]
      : [];
    const vf = video ? ["-vf", "blackdetect=d=0.5:pix_th=0.10"] : [];
    const result = await execFileAsync("ffmpeg", [
      "-hide_banner",
      "-i", absolutePath,
      ...vf,
      ...filter,
      "-f", "null",
      "-",
    ], { timeout: 60_000, maxBuffer: 5 * 1024 * 1024 });
    stderr = result.stderr;
  } catch (err) {
    stderr = err && typeof err === "object" && "stderr" in err ? String((err as { stderr: unknown }).stderr) : "";
  }

  const silences = audio ? parseSilences(stderr) : [];
  const blackFrames = video ? parseBlackFrames(stderr) : [];
  const meanMatch = stderr.match(/mean_volume:\s*(-?[0-9.]+)\s*dB/);
  const maxMatch = stderr.match(/max_volume:\s*(-?[0-9.]+)\s*dB/);
  const meanVolumeDb = meanMatch ? Number(meanMatch[1]) : null;
  const maxVolumeDb = maxMatch ? Number(maxMatch[1]) : null;

  const qualityNotes: string[] = [];
  if (!audio) qualityNotes.push("No audio stream detected in this file.");
  if (!video) qualityNotes.push("No video stream detected in this file.");
  if (width && height && Math.min(width, height) < 720) {
    qualityNotes.push(`Resolution ${width}x${height} is below 720p HD; consider exporting higher-resolution source footage.`);
  }
  if (meanVolumeDb !== null && meanVolumeDb < -26) {
    qualityNotes.push(`Average audio loudness is low (${meanVolumeDb} dB). Audio normalization (loudnorm) is recommended.`);
  }
  if (maxVolumeDb !== null && maxVolumeDb > -0.5) {
    qualityNotes.push(`Peak audio (${maxVolumeDb} dB) approaches clipping threshold (0 dB).`);
  }
  if (silences.length > 0) {
    const totalSilence = Math.round(silences.reduce((sum, s) => sum + s.duration, 0) * 10) / 10;
    qualityNotes.push(`Detected ${silences.length} silence segment(s) totaling ${totalSilence}s (threshold -35 dB, >= 0.6s).`);
  }
  if (blackFrames.length > 0) {
    qualityNotes.push(`Detected ${blackFrames.length} dark/black frame segment(s).`);
  }
  if (qualityNotes.length === 0) {
    qualityNotes.push("Technical stream checks completed with no automated warnings.");
  }

  const aspectRatio = width && height
    ? (Math.abs(width / height - 16 / 9) < 0.08 ? "16:9"
      : Math.abs(width / height - 9 / 16) < 0.08 ? "9:16"
        : Math.abs(width / height - 1) < 0.08 ? "1:1"
          : `${width}:${height}`)
    : null;

  return {
    ffprobe,
    analysis: {
      toolsAvailable: true,
      durationSeconds,
      resolution: width && height ? `${width}x${height}` : null,
      aspectRatio,
      fps: video ? parseFps(video.r_frame_rate as string | undefined) : null,
      videoCodec: video ? (video.codec_name as string | null) : null,
      audioCodec: audio ? (audio.codec_name as string | null) : null,
      audioChannels: audio ? Number(audio.channels ?? 0) : null,
      audioSampleRate: audio ? Number(audio.sample_rate ?? 0) : null,
      bitrateBps,
      fileSizeBytes,
      silences,
      blackFrames,
      meanVolumeDb,
      maxVolumeDb,
      qualityNotes,
      aiSuggestionsDistinctNote: "Measurements above come directly from FFprobe/FFmpeg. Creative AI suggestions are tracked separately from completed edits.",
    },
  };
}

export async function extractVideoFrame(
  videoAbsolutePath: string,
  outputDir: string,
  timestampSeconds: number,
  outputFilename: string,
): Promise<string> {
  const tools = await detectMediaTools();
  if (!tools.ffmpegAvailable) throw new Error("FFmpeg is not installed on the server.");
  const outPath = join(outputDir, outputFilename);
  await execFileAsync("ffmpeg", [
    "-y",
    "-ss", String(Math.max(0, timestampSeconds)),
    "-i", videoAbsolutePath,
    "-frames:v", "1",
    "-q:v", "2",
    outPath,
  ], { timeout: 25_000 });
  return outPath;
}

export async function exportEditedVideo(options: {
  inputAbsolutePath: string;
  outputAbsolutePath: string;
  trimStart?: number;
  trimEnd?: number;
  normalizeAudio?: boolean;
  aspectPreset?: "original" | "16:9" | "9:16" | "1:1";
  subtitlePath?: string;
}): Promise<{ appliedOperations: string[] }> {
  const tools = await detectMediaTools();
  if (!tools.ffmpegAvailable) throw new Error("FFmpeg is not installed on the server.");

  const args: string[] = ["-y"];
  const applied: string[] = [];

  if (options.trimStart !== undefined && options.trimStart > 0) {
    args.push("-ss", String(options.trimStart));
    applied.push(`trim_start:${options.trimStart}s`);
  }
  args.push("-i", options.inputAbsolutePath);
  if (options.trimEnd !== undefined && options.trimEnd > 0) {
    const start = options.trimStart ?? 0;
    if (options.trimEnd > start) {
      args.push("-t", String(Math.round((options.trimEnd - start) * 100) / 100));
      applied.push(`trim_end:${options.trimEnd}s`);
    }
  }

  const videoFilters: string[] = [];
  if (options.aspectPreset === "9:16") {
    videoFilters.push("scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2");
    applied.push("preset:9:16_1080x1920");
  } else if (options.aspectPreset === "16:9") {
    videoFilters.push("scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2");
    applied.push("preset:16:9_1280x720");
  } else if (options.aspectPreset === "1:1") {
    videoFilters.push("scale=1080:1080:force_original_aspect_ratio=decrease,pad=1080:1080:(ow-iw)/2:(oh-ih)/2");
    applied.push("preset:1:1_1080x1080");
  }
  if (videoFilters.length > 0) args.push("-vf", videoFilters.join(","));

  if (options.normalizeAudio) {
    args.push("-af", "loudnorm=I=-16:TP=-1.5:LRA=11");
    applied.push("audio_loudnorm:-16LUFS");
  }

  if (options.subtitlePath && existsSync(options.subtitlePath)) {
    args.push("-i", options.subtitlePath, "-c:s", "mov_text");
    applied.push("subtitle_track_muxed");
  }

  args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-c:a", "aac", "-movflags", "+faststart", options.outputAbsolutePath);
  if (applied.length === 0) applied.push("transcode:h264_aac_mp4");

  await execFileAsync("ffmpeg", args, { timeout: 120_000, maxBuffer: 5 * 1024 * 1024 });
  return { appliedOperations: applied };
}
