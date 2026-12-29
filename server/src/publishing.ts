import type { SocialPlatform } from "./social.js";

export type PlatformValidationCheck = {
  rule: string;
  passed: boolean;
  level: "error" | "warning" | "info";
  detail: string;
};

export type MediaValidationResult = {
  platform: SocialPlatform;
  ready: boolean;
  checks: PlatformValidationCheck[];
};

const PLATFORM_LIMITS: Record<SocialPlatform, {
  maxTitle: number;
  maxDescription: number;
  maxCaption: number;
  maxFileBytes: number;
  allowedVideoMimes: string[];
  allowedImageMimes: string[];
}> = {
  youtube: {
    maxTitle: 100,
    maxDescription: 5000,
    maxCaption: 5000,
    maxFileBytes: 256 * 1024 * 1024 * 1024, // 256 GB official limit (upload route enforces app cap)
    allowedVideoMimes: ["video/mp4", "video/quicktime", "video/webm", "video/x-matroska", "video/x-msvideo"],
    allowedImageMimes: ["image/jpeg", "image/png"],
  },
  facebook: {
    maxTitle: 255,
    maxDescription: 63206,
    maxCaption: 63206,
    maxFileBytes: 10 * 1024 * 1024 * 1024,
    allowedVideoMimes: ["video/mp4", "video/quicktime"],
    allowedImageMimes: ["image/jpeg", "image/png", "image/webp"],
  },
  instagram: {
    maxTitle: 150,
    maxDescription: 2200,
    maxCaption: 2200,
    maxFileBytes: 1 * 1024 * 1024 * 1024,
    allowedVideoMimes: ["video/mp4", "video/quicktime"],
    allowedImageMimes: ["image/jpeg", "image/png"],
  },
};

export function validatePublishingJob(input: {
  platform: SocialPlatform;
  title: string;
  caption: string;
  description: string;
  tags: string[];
  accountStatus: string | null;
  assetMime: string | null;
  assetSizeBytes: number | null;
  thumbnailMime: string | null;
  thumbnailSizeBytes: number | null;
}): MediaValidationResult {
  const limits = PLATFORM_LIMITS[input.platform];
  const checks: PlatformValidationCheck[] = [];

  checks.push({
    rule: "Connected authorized account",
    passed: input.accountStatus === "connected",
    level: "error",
    detail: input.accountStatus === "connected"
      ? "Account is connected via OAuth."
      : `Account status is "${input.accountStatus ?? "not_selected"}". Connect an authorized ${input.platform} account before external publishing.`,
  });

  checks.push({
    rule: "Title / headline present & within limit",
    passed: input.title.trim().length > 0 && input.title.length <= limits.maxTitle,
    level: "error",
    detail: `${input.title.trim().length}/${limits.maxTitle} characters.`,
  });

  const textBody = input.platform === "youtube" ? input.description : input.caption;
  const maxBody = input.platform === "youtube" ? limits.maxDescription : limits.maxCaption;
  checks.push({
    rule: input.platform === "youtube" ? "Description length" : "Caption length",
    passed: textBody.length <= maxBody,
    level: "error",
    detail: `${textBody.length}/${maxBody} characters.`,
  });

  if (input.assetMime && input.assetSizeBytes !== null) {
    const allowedMimes = [...limits.allowedVideoMimes, ...limits.allowedImageMimes];
    checks.push({
      rule: "Media format supported by platform",
      passed: allowedMimes.includes(input.assetMime),
      level: "error",
      detail: allowedMimes.includes(input.assetMime)
        ? `${input.assetMime} is supported.`
        : `${input.assetMime} is not in ${input.platform}'s allowed list (${allowedMimes.join(", ")}).`,
    });
    checks.push({
      rule: "Media file size limit",
      passed: input.assetSizeBytes <= limits.maxFileBytes,
      level: "error",
      detail: `${(input.assetSizeBytes / (1024 * 1024)).toFixed(2)} MB.`,
    });
  } else {
    checks.push({
      rule: "Media asset attached",
      passed: input.platform === "facebook",
      level: input.platform === "facebook" ? "warning" : "error",
      detail: input.platform === "facebook"
        ? "Text-only Facebook Page posts are allowed, though media improves engagement."
        : `${input.platform} requires a video or image asset to publish.`,
    });
  }

  if (input.platform === "youtube" && input.thumbnailMime) {
    checks.push({
      rule: "Custom thumbnail format & size (YouTube <= 2 MB)",
      passed: limits.allowedImageMimes.includes(input.thumbnailMime) && (input.thumbnailSizeBytes ?? 0) <= 2 * 1024 * 1024,
      level: "warning",
      detail: `${input.thumbnailMime}, ${((input.thumbnailSizeBytes ?? 0) / 1024).toFixed(0)} KB.`,
    });
  }

  if (input.platform === "instagram") {
    const hashtagCount = (input.caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).length;
    checks.push({
      rule: "Instagram hashtag count (<= 30)",
      passed: hashtagCount <= 30,
      level: "warning",
      detail: `${hashtagCount}/30 hashtags detected.`,
    });
    checks.push({
      rule: "Instagram container URL requirement",
      passed: false,
      level: "info",
      detail: "Meta Graph API requires a publicly reachable HTTPS media URL when publishing to Instagram Professional.",
    });
  }

  const ready = checks.every((c) => c.level !== "error" || c.passed);
  return { platform: input.platform, ready, checks };
}
