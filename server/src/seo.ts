export type SeoScoreItem = {
  criterion: string;
  points: number;
  maxPoints: number;
  passed: boolean;
  detail: string;
};

export type SeoEvaluation = {
  score: number;
  maxScore: number;
  breakdown: SeoScoreItem[];
  completeness: {
    hasTitle: boolean;
    hasDescription: boolean;
    hasTags: boolean;
    hasHashtags: boolean;
    hasChapters: boolean;
    hasTranscript: boolean;
  };
  dataIntegrityNotice: string;
};

export type TranscriptAnalysis = {
  wordCount: number;
  uniqueWords: number;
  estimatedSpeakingMinutes: number;
  fillerWords: Array<{ word: string; count: number }>;
  repeatedPhrases: Array<{ phrase: string; count: number }>;
  suggestedKeywords: Array<{
    term: string;
    occurrences: number;
    searchVolume: null;
    rankingDifficulty: null;
    dataSource: "transcript_frequency_only";
  }>;
};

const FILLER_WORDS = ["um", "uh", "like", "basically", "actually", "literally", "matlab", "toh", "yaar", "acha", "bas"];
const STOP_WORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "your", "have", "will", "about",
  "what", "when", "where", "which", "into", "more", "some", "them", "they", "been",
  "were", "would", "could", "should", "there", "their", "just", "also", "very", "here",
  "hai", "hain", "aur", "mein", "kar", "kiya", "kaise", "kya", "nahi", "tha", "thi", "ke", "ko", "se", "ka", "ki",
]);

export function evaluateSeoMetadata(input: {
  title: string;
  description: string;
  tags: string[];
  hashtags: string[];
  chapters: Array<{ time: string; title: string }>;
  transcript: string;
  targetKeyword?: string;
}): SeoEvaluation {
  const title = input.title.trim();
  const description = input.description.trim();
  const tags = input.tags.map((t) => t.trim()).filter(Boolean);
  const hashtags = input.hashtags.map((h) => h.trim()).filter(Boolean);
  const chapters = input.chapters.filter((c) => c.time.trim() && c.title.trim());
  const transcript = input.transcript.trim();
  const kw = input.targetKeyword?.trim().toLowerCase() ?? "";

  const breakdown: SeoScoreItem[] = [
    {
      criterion: "Title length (35–70 chars optimal for truncation)",
      points: title.length >= 35 && title.length <= 70 ? 20 : title.length >= 15 && title.length <= 95 ? 12 : title.length > 0 ? 5 : 0,
      maxPoints: 20,
      passed: title.length >= 35 && title.length <= 70,
      detail: `${title.length} characters.`,
    },
    {
      criterion: "Primary keyword present in title",
      points: kw ? (title.toLowerCase().includes(kw) ? 10 : 0) : (title.length >= 20 ? 5 : 0),
      maxPoints: 10,
      passed: kw ? title.toLowerCase().includes(kw) : title.length >= 20,
      detail: kw
        ? (title.toLowerCase().includes(kw) ? `Found "${kw}" in title.` : `"${kw}" is not yet in the title.`)
        : "No primary keyword supplied (partial heuristic score).",
    },
    {
      criterion: "Description depth (200+ chars recommended)",
      points: description.length >= 200 ? 20 : description.length >= 80 ? 12 : description.length > 0 ? 5 : 0,
      maxPoints: 20,
      passed: description.length >= 200,
      detail: `${description.length} characters.`,
    },
    {
      criterion: "Tags completeness (5–15 relevant tags)",
      points: tags.length >= 5 && tags.length <= 15 ? 15 : tags.length >= 2 ? 8 : tags.length === 1 ? 3 : 0,
      maxPoints: 15,
      passed: tags.length >= 5 && tags.length <= 15,
      detail: `${tags.length} tag(s) provided.`,
    },
    {
      criterion: "Hashtags (2–5 focused hashtags)",
      points: hashtags.length >= 2 && hashtags.length <= 5 ? 10 : hashtags.length >= 1 ? 6 : 0,
      maxPoints: 10,
      passed: hashtags.length >= 2 && hashtags.length <= 5,
      detail: `${hashtags.length} hashtag(s) provided.`,
    },
    {
      criterion: "Video chapters (3+ timestamps starting at 00:00)",
      points: chapters.length >= 3 && chapters[0]?.time.startsWith("0") ? 15 : chapters.length >= 1 ? 7 : 0,
      maxPoints: 15,
      passed: chapters.length >= 3 && Boolean(chapters[0]?.time.startsWith("0")),
      detail: `${chapters.length} chapter(s) provided.`,
    },
    {
      criterion: "Transcript/subtitles attached for indexing",
      points: transcript.length >= 100 ? 10 : transcript.length > 0 ? 5 : 0,
      maxPoints: 10,
      passed: transcript.length >= 100,
      detail: `${transcript.split(/\s+/).filter(Boolean).length} transcript word(s).`,
    },
  ];

  const score = breakdown.reduce((sum, item) => sum + item.points, 0);
  const maxScore = breakdown.reduce((sum, item) => sum + item.maxPoints, 0);

  return {
    score,
    maxScore,
    breakdown,
    completeness: {
      hasTitle: title.length > 0,
      hasDescription: description.length > 0,
      hasTags: tags.length > 0,
      hasHashtags: hashtags.length > 0,
      hasChapters: chapters.length > 0,
      hasTranscript: transcript.length > 0,
    },
    dataIntegrityNotice: "Score measures metadata completeness using the transparent checklist above. Search volume, competition, and rankings are NOT measured or fabricated.",
  };
}

export function analyzeTranscript(transcript: string): TranscriptAnalysis {
  const words = transcript
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  const unique = new Set(words);
  const counts = new Map<string, number>();
  for (const w of words) {
    if (w.length >= 3 && !STOP_WORDS.has(w)) {
      counts.set(w, (counts.get(w) ?? 0) + 1);
    }
  }
  const fillerMap = new Map<string, number>();
  for (const f of FILLER_WORDS) {
    const c = words.filter((w) => w === f).length;
    if (c > 0) fillerMap.set(f, c);
  }
  const bigrams = new Map<string, number>();
  for (let i = 0; i < words.length - 1; i++) {
    const pair = `${words[i]} ${words[i + 1]}`;
    if (words[i]!.length >= 3 && words[i + 1]!.length >= 3) {
      bigrams.set(pair, (bigrams.get(pair) ?? 0) + 1);
    }
  }
  const repeatedPhrases = [...bigrams.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([phrase, count]) => ({ phrase, count }));

  const suggestedKeywords = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([term, occurrences]) => ({
      term,
      occurrences,
      searchVolume: null,
      rankingDifficulty: null,
      dataSource: "transcript_frequency_only" as const,
    }));

  return {
    wordCount: words.length,
    uniqueWords: unique.size,
    estimatedSpeakingMinutes: Math.round((words.length / 135) * 10) / 10,
    fillerWords: [...fillerMap.entries()].map(([word, count]) => ({ word, count })).sort((a, b) => b.count - a.count),
    repeatedPhrases,
    suggestedKeywords,
  };
}
