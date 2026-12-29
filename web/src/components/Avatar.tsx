import React, { useEffect, useState } from "react";

export type AvatarState = "idle" | "working" | "queued" | "listening" | "thinking" | "speaking" | "unavailable";
export type VisemeShape = "closed" | "aa" | "ee" | "oo" | "fv" | "mbp" | "l";

type CharacterDesign = {
  skin: string;
  skinShadow: string;
  hair: string;
  hairStyle: "bun" | "short_fade" | "side_swept" | "curly_top" | "sleek_bob" | "neat_part" | "wavy_long" | "quiff" | "shoulder_part" | "spiky_tech";
  outfit: string;
  outfitAccent: string;
  shirt: string;
  ringColor: string;
  bgA: string;
  bgB: string;
  glasses?: "round" | "rect" | "none";
  beard?: "stubble" | "trimmed" | "none";
  bindi?: boolean;
  earrings?: boolean;
  headset?: boolean;
  scarf?: boolean;
  faceWidth: number;
};

export const CHARACTER_DESIGNS: Record<string, CharacterDesign> = {
  ananya: {
    skin: "#d8a47f", skinShadow: "#be865f", hair: "#1e1a24", hairStyle: "shoulder_part",
    outfit: "#3f2e6b", outfitAccent: "#9a78f5", shirt: "#f0eaff", ringColor: "#9a78f5",
    bgA: "#2a2050", bgB: "#183354", glasses: "none", beard: "none", bindi: true, earrings: true, faceWidth: 27,
  },
  aarav: {
    skin: "#c9926c", skinShadow: "#ab7550", hair: "#1a1c22", hairStyle: "quiff",
    outfit: "#1f3d59", outfitAccent: "#4bd5e1", shirt: "#e4f2f8", ringColor: "#4bd5e1",
    bgA: "#16354d", bgB: "#142742", glasses: "none", beard: "stubble", faceWidth: 28,
  },
  siya: {
    skin: "#e0b18e", skinShadow: "#c4926f", hair: "#2b1d1c", hairStyle: "bun",
    outfit: "#5f2c48", outfitAccent: "#f48bb4", shirt: "#fcecf2", ringColor: "#f48bb4",
    bgA: "#3d1e37", bgB: "#202c4d", glasses: "none", beard: "none", scarf: true, earrings: true, faceWidth: 26,
  },
  kabir: {
    skin: "#bd845e", skinShadow: "#9d6844", hair: "#1c1816", hairStyle: "curly_top",
    outfit: "#2d3b2d", outfitAccent: "#57d5a2", shirt: "#e7f5ee", ringColor: "#57d5a2",
    bgA: "#1b3a30", bgB: "#152b40", glasses: "round", beard: "trimmed", faceWidth: 28,
  },
  meera: {
    skin: "#d5a07a", skinShadow: "#b7815b", hair: "#231a21", hairStyle: "sleek_bob",
    outfit: "#1d3b4d", outfitAccent: "#52b2f5", shirt: "#ebf5ff", ringColor: "#52b2f5",
    bgA: "#15304a", bgB: "#1f2a4d", glasses: "rect", beard: "none", earrings: true, faceWidth: 26,
  },
  rohan: {
    skin: "#c58f69", skinShadow: "#a7724d", hair: "#211d1b", hairStyle: "short_fade",
    outfit: "#3d3326", outfitAccent: "#f5bd66", shirt: "#fff4e2", ringColor: "#f5bd66",
    bgA: "#3b2c19", bgB: "#192d42", glasses: "none", beard: "stubble", faceWidth: 29,
  },
  kavya: {
    skin: "#ddb08c", skinShadow: "#c0916d", hair: "#1f191a", hairStyle: "side_swept",
    outfit: "#253e47", outfitAccent: "#4ed6b8", shirt: "#e9faf5", ringColor: "#4ed6b8",
    bgA: "#18373e", bgB: "#172540", glasses: "none", beard: "none", bindi: true, faceWidth: 26,
  },
  vivaan: {
    skin: "#be8863", skinShadow: "#a06d4a", hair: "#191c24", hairStyle: "neat_part",
    outfit: "#28324a", outfitAccent: "#7899f5", shirt: "#eef2ff", ringColor: "#7899f5",
    bgA: "#1d2645", bgB: "#132940", glasses: "rect", beard: "none", faceWidth: 27,
  },
  aditi: {
    skin: "#dfb18f", skinShadow: "#c29270", hair: "#291c1e", hairStyle: "wavy_long",
    outfit: "#4c2c42", outfitAccent: "#e091f5", shirt: "#f9ecff", ringColor: "#e091f5",
    bgA: "#361e3f", bgB: "#1a2845", glasses: "none", beard: "none", earrings: true, faceWidth: 26,
  },
  ishaan: {
    skin: "#c7916c", skinShadow: "#a9734f", hair: "#181a20", hairStyle: "spiky_tech",
    outfit: "#203344", outfitAccent: "#5fd3e1", shirt: "#e5f6f9", ringColor: "#5fd3e1",
    bgA: "#122b3d", bgB: "#162440", glasses: "round", beard: "stubble", headset: true, faceWidth: 28,
  },
};

function renderHairBack(d: CharacterDesign) {
  if (d.hairStyle === "wavy_long") {
    return (
      <path
        d="M28 52 C24 72, 22 86, 26 98 L74 98 C78 86, 76 72, 72 52 Z"
        fill={d.hair}
      />
    );
  }
  if (d.hairStyle === "shoulder_part") {
    return (
      <path
        d="M28 48 C25 65, 25 80, 30 90 L70 90 C75 80, 75 65, 72 48 Z"
        fill={d.hair}
      />
    );
  }
  if (d.hairStyle === "bun") {
    return (
      <>
        <circle cx="50" cy="18" r="11" fill={d.hair} />
        <ellipse cx="50" cy="16" rx="8" ry="3" fill="rgba(255,255,255,0.08)" />
      </>
    );
  }
  return null;
}

function renderHairFront(d: CharacterDesign) {
  switch (d.hairStyle) {
    case "quiff":
      return <path d="M23 44 C22 24, 34 12, 54 14 C69 16, 77 27, 76 44 C73 32, 65 25, 52 24 C38 23, 28 31, 23 44 Z" fill={d.hair} />;
    case "curly_top":
      return (
        <g fill={d.hair}>
          <circle cx="34" cy="28" r="11" />
          <circle cx="48" cy="23" r="12" />
          <circle cx="62" cy="27" r="11" />
          <circle cx="28" cy="37" r="8" />
          <circle cx="71" cy="37" r="8" />
        </g>
      );
    case "sleek_bob":
      return <path d="M22 58 C20 26, 33 16, 50 16 C67 16, 80 26, 78 58 L73 58 C73 36, 65 27, 50 28 C35 27, 27 36, 27 58 Z" fill={d.hair} />;
    case "side_swept":
      return <path d="M23 48 C22 24, 35 15, 51 16 C68 17, 78 28, 76 47 C68 33, 55 25, 39 27 C31 28, 25 36, 23 48 Z" fill={d.hair} />;
    case "neat_part":
      return <path d="M23 44 C23 23, 35 16, 50 16 C66 16, 77 24, 77 44 C74 34, 67 27, 50 26 C40 26, 29 31, 23 44 Z" fill={d.hair} />;
    case "short_fade":
      return <path d="M24 41 C25 22, 37 16, 50 16 C63 16, 75 22, 76 41 C72 30, 63 26, 50 26 C37 26, 28 30, 24 41 Z" fill={d.hair} />;
    case "spiky_tech":
      return <path d="M23 43 L26 24 L35 28 L42 15 L50 24 L60 16 L66 28 L74 23 L77 43 C73 32, 65 27, 50 27 C35 27, 27 32, 23 43 Z" fill={d.hair} />;
    case "bun":
      return <path d="M24 46 C23 26, 35 19, 50 19 C65 19, 77 26, 76 46 C71 33, 62 28, 50 28 C38 28, 29 33, 24 46 Z" fill={d.hair} />;
    case "wavy_long":
    case "shoulder_part":
    default:
      return <path d="M23 47 C22 25, 35 16, 50 16 C65 16, 78 25, 77 47 C72 33, 63 25, 50 26 C37 25, 28 33, 23 47 Z" fill={d.hair} />;
  }
}

function renderMouth(viseme: VisemeShape, state: AvatarState) {
  if (state === "speaking") {
    switch (viseme) {
      case "aa":
        return <ellipse cx="50" cy="67" rx="6.2" ry="4.4" fill="#6b2732" stroke="#9e4d55" strokeWidth="0.9" />;
      case "ee":
        return <path d="M43 66.5 Q50 64.5 57 66.5 Q50 70.5 43 66.5 Z" fill="#6b2732" stroke="#f7f7f7" strokeWidth="0.8" />;
      case "oo":
        return <ellipse cx="50" cy="67.2" rx="3.4" ry="3.8" fill="#5e232d" stroke="#9e4d55" strokeWidth="0.9" />;
      case "fv":
        return <path d="M44 66.5 Q50 68 56 66.5" stroke="#8a3e47" strokeWidth="2.1" fill="none" strokeLinecap="round" />;
      case "mbp":
        return <path d="M44.5 67 L55.5 67" stroke="#8a3e47" strokeWidth="2" strokeLinecap="round" />;
      case "l":
        return <path d="M44 66 Q50 71 56 66 Z" fill="#6b2732" stroke="#9e4d55" strokeWidth="0.8" />;
      case "closed":
      default:
        return <path d="M44 66.5 Q50 69.2 56 66.5" stroke="#8a3e47" strokeWidth="1.9" fill="none" strokeLinecap="round" />;
    }
  }
  if (state === "thinking") {
    return <path d="M45 67.5 Q50 66 55 67.2" stroke="#8a3e47" strokeWidth="1.8" fill="none" strokeLinecap="round" />;
  }
  if (state === "listening") {
    return <path d="M44 66 Q50 70.5 56 66" stroke="#8a3e47" strokeWidth="1.8" fill="none" strokeLinecap="round" />;
  }
  if (state === "unavailable") {
    return <path d="M45 67 L55 67" stroke="#7c5b5b" strokeWidth="1.6" fill="none" strokeLinecap="round" />;
  }
  return <path d="M43.5 65.8 Q50 70.8 56.5 65.8" stroke="#8a3e47" strokeWidth="1.9" fill="none" strokeLinecap="round" />;
}

export function EmployeeAvatar({
  employeeId,
  name,
  state = "idle",
  viseme = "closed",
  size = 84,
  showLabel = false,
}: {
  employeeId: string;
  name: string;
  state?: AvatarState;
  viseme?: VisemeShape;
  size?: number;
  showLabel?: boolean;
}) {
  const design = CHARACTER_DESIGNS[employeeId] ?? CHARACTER_DESIGNS.ananya!;
  const [blinking, setBlinking] = useState(false);

  // Natural randomized eye blinking (respects reduced motion via CSS).
  useEffect(() => {
    if (state === "unavailable") return;
    let timeout: number;
    const scheduleBlink = () => {
      const delay = 2600 + Math.random() * 3400;
      timeout = window.setTimeout(() => {
        setBlinking(true);
        timeout = window.setTimeout(() => {
          setBlinking(false);
          scheduleBlink();
        }, 140);
      }, delay);
    };
    scheduleBlink();
    return () => window.clearTimeout(timeout);
  }, [state]);

  const eyeOpen = !blinking && state !== "unavailable";
  const pupilOffsetX = state === "thinking" ? 1.3 : 0;
  const pupilOffsetY = state === "thinking" ? -1.0 : 0;

  return (
    <div
      className={`ai-avatar-wrap state-${state}`}
      style={{ width: size, height: showLabel ? undefined : size }}
      aria-label={`${name} (${state})`}
    >
      <div
        className="ai-avatar-ring"
        style={{
          width: size,
          height: size,
          borderColor: state === "speaking" || state === "listening" || state === "working"
            ? design.ringColor
            : "rgba(167,190,224,0.22)",
          boxShadow: state === "speaking"
            ? `0 0 24px ${design.ringColor}66, inset 0 0 12px ${design.ringColor}33`
            : state === "listening"
              ? `0 0 18px ${design.ringColor}44`
              : undefined,
        }}
      >
        <svg viewBox="0 0 100 100" width="100%" height="100%" role="img" aria-label={name}>
          <defs>
            <linearGradient id={`bg-${employeeId}`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor={design.bgA} />
              <stop offset="100%" stopColor={design.bgB} />
            </linearGradient>
            <clipPath id={`clip-${employeeId}`}>
              <circle cx="50" cy="50" r="49" />
            </clipPath>
          </defs>
          <g clipPath={`url(#clip-${employeeId})`}>
            <rect width="100" height="100" fill={`url(#bg-${employeeId})`} />
            {renderHairBack(design)}
            {/* Shoulders & professional attire */}
            <path d="M12 104 C16 82, 30 78, 50 78 C70 78, 84 82, 88 104 Z" fill={design.outfit} />
            <path d="M39 78 L50 93 L61 78 Z" fill={design.shirt} />
            <path d="M37 78 L45 96 L32 94 Z" fill={design.outfitAccent} opacity="0.28" />
            <path d="M63 78 L55 96 L68 94 Z" fill={design.outfitAccent} opacity="0.28" />
            {design.scarf && (
              <path d="M35 79 Q50 88 65 79 L62 86 Q50 94 38 86 Z" fill={design.outfitAccent} opacity="0.82" />
            )}
            {/* Neck */}
            <rect x="43" y="69" width="14" height="13" rx="6" fill={design.skinShadow} />
            {/* Ears */}
            <ellipse cx={50 - design.faceWidth} cy="52" rx="4" ry="6" fill={design.skinShadow} />
            <ellipse cx={50 + design.faceWidth} cy="52" rx="4" ry="6" fill={design.skinShadow} />
            {design.earrings && (
              <>
                <circle cx={50 - design.faceWidth} cy="59" r="2.1" fill={design.outfitAccent} />
                <circle cx={50 + design.faceWidth} cy="59" r="2.1" fill={design.outfitAccent} />
              </>
            )}
            {/* Head */}
            <g className={state === "speaking" ? "avatar-head-speak" : state === "listening" ? "avatar-head-listen" : "avatar-head-idle"}>
              <ellipse cx="50" cy="49" rx={design.faceWidth} ry="29" fill={design.skin} />
              {design.beard === "stubble" && (
                <path d="M27 56 C29 73, 40 77, 50 77 C60 77, 71 73, 73 56 C69 65, 60 71, 50 71 C40 71, 31 65, 27 56 Z" fill="rgba(26,22,22,0.22)" />
              )}
              {design.beard === "trimmed" && (
                <path d="M26 54 C28 73, 39 78, 50 78 C61 78, 72 73, 74 54 C69 62, 60 66, 50 66 C40 66, 31 62, 26 54 Z" fill="rgba(24,20,18,0.52)" />
              )}
              {design.bindi && <circle cx="50" cy="41.5" r="1.45" fill="#d95b7a" />}
              {/* Eyebrows */}
              <path d={`M34 ${state === "thinking" ? 42.5 : 44} Q40 ${state === "thinking" ? 40 : 41.8} 45 43.8`} stroke="#231a18" strokeWidth="1.9" fill="none" strokeLinecap="round" />
              <path d="M55 43.8 Q60 41.8 66 44" stroke="#231a18" strokeWidth="1.9" fill="none" strokeLinecap="round" />
              {/* Eyes */}
              {eyeOpen ? (
                <>
                  <ellipse cx="39.5" cy="50" rx="4" ry="3.3" fill="#fff" />
                  <circle cx={39.5 + pupilOffsetX} cy={50 + pupilOffsetY} r="2" fill="#231d1b" />
                  <circle cx={38.8 + pupilOffsetX} cy={49.2 + pupilOffsetY} r="0.7" fill="#fff" />
                  <ellipse cx="60.5" cy="50" rx="4" ry="3.3" fill="#fff" />
                  <circle cx={60.5 + pupilOffsetX} cy={50 + pupilOffsetY} r="2" fill="#231d1b" />
                  <circle cx={59.8 + pupilOffsetX} cy={49.2 + pupilOffsetY} r="0.7" fill="#fff" />
                </>
              ) : (
                <>
                  <path d="M35.5 50.5 Q39.5 52.5 43.5 50.5" stroke="#2c201e" strokeWidth="1.8" fill="none" strokeLinecap="round" />
                  <path d="M56.5 50.5 Q60.5 52.5 64.5 50.5" stroke="#2c201e" strokeWidth="1.8" fill="none" strokeLinecap="round" />
                </>
              )}
              {/* Glasses */}
              {design.glasses === "round" && (
                <g stroke="#2a3345" strokeWidth="1.6" fill="rgba(160,220,255,0.08)">
                  <circle cx="39.5" cy="50" r="6.8" />
                  <circle cx="60.5" cy="50" r="6.8" />
                  <line x1="46.3" y1="50" x2="53.7" y2="50" />
                </g>
              )}
              {design.glasses === "rect" && (
                <g stroke="#1f2838" strokeWidth="1.6" fill="rgba(160,220,255,0.08)">
                  <rect x="32" y="45" width="15" height="10" rx="2.5" />
                  <rect x="53" y="45" width="15" height="10" rx="2.5" />
                  <line x1="47" y1="49.5" x2="53" y2="49.5" />
                </g>
              )}
              {/* Nose */}
              <path d="M50 51.5 Q48.2 58 50.5 59.5 Q52 59.8 53 59" stroke={design.skinShadow} strokeWidth="1.5" fill="none" strokeLinecap="round" />
              {/* Mouth / Lip-Sync Viseme */}
              {renderMouth(viseme, state)}
              {/* Hair Front */}
              {renderHairFront(design)}
              {/* Optional tech headset */}
              {design.headset && (
                <g>
                  <path d="M21 50 C20 20, 80 20, 79 50" fill="none" stroke="#364860" strokeWidth="3" />
                  <rect x="19" y="46" width="5" height="12" rx="2.5" fill="#4bd5e1" />
                  <path d="M22 57 Q28 66 38 66" fill="none" stroke="#364860" strokeWidth="1.6" />
                </g>
              )}
            </g>
          </g>
        </svg>
        {state === "speaking" && (
          <div className="avatar-speak-waves" style={{ borderColor: design.ringColor }} aria-hidden="true" />
        )}
      </div>
      {showLabel && (
        <div className="ai-avatar-meta">
          <strong>{name}</strong>
          <span className={`avatar-state-chip st-${state}`}>{state}</span>
        </div>
      )}
    </div>
  );
}
