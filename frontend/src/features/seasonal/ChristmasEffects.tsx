import type { CSSProperties, ReactNode } from "react";
import { useChristmas } from "./ChristmasContext.tsx";

interface SnowflakeSpec {
  id: number;
  glyph: string;
  leftPct: number;
  sizePx: number;
  mobileSizePx: number;
  opacity: number;
  durationSec: number;
  delaySec: number;
  driftPx: number;
  spinDeg: number;
  desktopOnly: boolean;
}

const SNOWFLAKE_GLYPHS = ["❄\uFE0E", "❅\uFE0E", "❆\uFE0E"] as const;

// 68 snowflakes on desktop (32 visible on mobile < 640px),
// desktop sizes 8px–18px and mobile sizes 6px–12px,
// distributed across the full viewport with varied speeds and negative delays.
const SNOWFLAKES: readonly SnowflakeSpec[] = Array.from({ length: 68 }, (_, idx) => {
  const id = idx + 1;
  // Deterministic pseudo-random spread across 1%..98%
  const leftPct = Number((((idx * 37 + 13) % 97) + 1.2).toFixed(1));
  // Desktop size between 8px and 18px
  const sizePx = 8 + ((idx * 5 + 3) % 11);
  // Mobile size between 6px and 12px
  const mobileSizePx = 6 + ((idx * 3 + 1) % 7);
  // Opacity between 0.52 and 0.86 for clarity on both light and dark backgrounds
  const opacity = Number((0.52 + ((idx * 7) % 10) * 0.036).toFixed(2));
  // Duration between 9.0s and 19.0s
  const durationSec = Number((9.0 + ((idx * 11) % 21) * 0.5).toFixed(1));
  // Negative delay between -0.5s and -18.5s so flakes start mid-fall across the screen
  const delaySec = Number((-0.5 - ((idx * 13) % 37) * 0.5).toFixed(1));
  // Natural sideways drift (-38px to +38px)
  const driftMagnitude = 16 + ((idx * 9) % 23);
  const driftPx = idx % 2 === 0 ? driftMagnitude : -driftMagnitude;
  // Gentle rotation direction and angle
  const spinDeg = (idx % 2 === 0 ? 1 : -1) * (140 + ((idx * 29) % 180));
  // 32 flakes visible on mobile (indices where idx % 9 < 4 -> 32 of 68), 68 on desktop
  const desktopOnly = idx % 9 >= 4;

  return {
    id,
    glyph: SNOWFLAKE_GLYPHS[idx % SNOWFLAKE_GLYPHS.length],
    leftPct,
    sizePx,
    mobileSizePx,
    opacity,
    durationSec,
    delaySec,
    driftPx,
    spinDeg,
    desktopOnly,
  };
});

const HEADER_LIGHTS = [
  { color: "#f58220", glow: "rgba(245, 130, 32, 0.72)", delay: "0s" },
  { color: "#ef4444", glow: "rgba(239, 68, 68, 0.72)", delay: "0.45s" },
  { color: "#22c55e", glow: "rgba(34, 197, 94, 0.68)", delay: "0.9s" },
  { color: "#facc15", glow: "rgba(250, 204, 21, 0.72)", delay: "1.35s" },
  { color: "#38bdf8", glow: "rgba(56, 189, 248, 0.68)", delay: "0.25s" },
  { color: "#f58220", glow: "rgba(245, 130, 32, 0.72)", delay: "0.7s" },
  { color: "#ef4444", glow: "rgba(239, 68, 68, 0.72)", delay: "1.15s" },
  { color: "#22c55e", glow: "rgba(34, 197, 94, 0.68)", delay: "1.6s" },
  { color: "#facc15", glow: "rgba(250, 204, 21, 0.72)", delay: "0.35s" },
  { color: "#38bdf8", glow: "rgba(56, 189, 248, 0.68)", delay: "0.8s" },
  { color: "#f58220", glow: "rgba(245, 130, 32, 0.72)", delay: "1.25s" },
  { color: "#ef4444", glow: "rgba(239, 68, 68, 0.72)", delay: "0.55s" },
  { color: "#22c55e", glow: "rgba(34, 197, 94, 0.68)", delay: "1.0s" },
  { color: "#facc15", glow: "rgba(250, 204, 21, 0.72)", delay: "1.45s" },
  { color: "#38bdf8", glow: "rgba(56, 189, 248, 0.68)", delay: "0.15s" },
  { color: "#f58220", glow: "rgba(245, 130, 32, 0.72)", delay: "0.6s" },
];

/**
 * Lightweight CSS-transform animated snowfall overlay.
 * Uses pointer-events: none and hides automatically in print mode and reduced-motion.
 */
export function ChristmasSnowfall() {
  const { isChristmasActive } = useChristmas();
  if (!isChristmasActive) {
    return null;
  }

  return (
    <div
      className="christmas-snowfall no-print pointer-events-none fixed inset-0 z-50 overflow-hidden"
      aria-hidden="true"
      data-testid="christmas-snowfall"
    >
      {SNOWFLAKES.map((flake) => {
        const style = {
          left: `${flake.leftPct}%`,
          fontSize: `${flake.sizePx}px`,
          opacity: flake.opacity,
          animationDuration: `${flake.durationSec}s`,
          animationDelay: `${flake.delaySec}s`,
          "--snow-drift": `${flake.driftPx}px`,
          "--snow-spin": `${flake.spinDeg}deg`,
          "--snow-size-mobile": `${flake.mobileSizePx}px`,
        } as CSSProperties;

        return (
          <span
            key={flake.id}
            style={style}
            className={`christmas-snowflake ${
              flake.desktopOnly ? "christmas-flake-desktop-only" : ""
            }`}
          >
            {flake.glyph}
          </span>
        );
      })}
    </div>
  );
}

/**
 * Subtle string of warm Christmas lights along the top edge of headers.
 */
export function ChristmasLightsBar({ dark = false }: { dark?: boolean }) {
  const { isChristmasActive } = useChristmas();
  if (!isChristmasActive) {
    return null;
  }

  return (
    <div
      className="christmas-lights no-print pointer-events-none absolute inset-x-0 top-0 z-10 overflow-hidden"
      aria-hidden="true"
      data-testid="christmas-lights"
    >
      <div
        className={`h-[1.5px] w-full ${
          dark ? "bg-white/20" : "bg-[#092547]/20"
        }`}
      />
      <div className="mx-auto flex max-w-7xl items-start justify-between px-4 sm:px-8">
        {HEADER_LIGHTS.map((bulb, idx) => (
          <span
            key={idx}
            className={`christmas-light-bulb ${
              idx % 2 === 1 ? "hidden sm:inline-flex" : "inline-flex"
            }`}
            style={
              {
                "--bulb-color": bulb.color,
                "--bulb-glow": bulb.glow,
                animationDelay: bulb.delay,
              } as CSSProperties
            }
          >
            <span className="christmas-light-cap" />
            <span className="christmas-light-glass" />
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Subtle Santa hat overlay positioned over the existing NPR logo without shifting layout.
 */
export function ChristmasLogoBadge({ children }: { children: ReactNode }) {
  const { isChristmasActive } = useChristmas();

  return (
    <div className="relative inline-flex shrink-0">
      {children}
      {isChristmasActive && (
        <svg
          viewBox="0 0 40 32"
          aria-hidden="true"
          data-testid="christmas-santa-hat"
          className="christmas-hat no-print pointer-events-none absolute -right-2 -top-2.5 h-6 w-7 rotate-[14deg] drop-shadow-[0_2px_3px_rgba(9,37,71,0.28)]"
        >
          {/* Red felt cone */}
          <path
            d="M6 21 C9 9, 20 4, 31 8 C27 12, 26 17, 27 21 Z"
            fill="#dc2626"
            stroke="#991b1b"
            strokeWidth="1"
          />
          {/* Subtle highlight */}
          <path
            d="M11 18 C13 11, 20 7.5, 27 9"
            fill="none"
            stroke="#fca5a5"
            strokeWidth="1.2"
            strokeLinecap="round"
            opacity="0.55"
          />
          {/* White fur cuff */}
          <rect
            x="4"
            y="19.5"
            width="25"
            height="6.2"
            rx="3.1"
            fill="#ffffff"
            stroke="#e2e8f0"
            strokeWidth="0.9"
          />
          {/* White pom-pom */}
          <circle
            cx="33"
            cy="9"
            r="3.8"
            fill="#ffffff"
            stroke="#e2e8f0"
            strokeWidth="0.9"
          />
        </svg>
      )}
    </div>
  );
}

/**
 * Bilingual seasonal greeting pill matching NPR's navy/orange aesthetic.
 */
export function ChristmasGreetingBadge({
  variant = "header",
}: {
  variant?: "hero" | "header" | "sidebar";
}) {
  const { isChristmasActive } = useChristmas();
  if (!isChristmasActive) {
    return null;
  }

  if (variant === "hero") {
    return (
      <div
        data-testid="christmas-greeting-hero"
        className="christmas-greeting no-print mb-3 inline-flex items-center gap-2 rounded-full border border-white/25 bg-[#06182e]/65 px-3.5 py-1 text-xs font-bold tracking-wide text-white shadow-sm backdrop-blur-sm"
      >
        <span aria-hidden="true" className="text-[#f58220]">
          ❄
        </span>
        <span>Merry Christmas · සුභ නත්තලක්</span>
      </div>
    );
  }

  if (variant === "sidebar") {
    return (
      <div
        data-testid="christmas-greeting-sidebar"
        className="christmas-greeting no-print mx-4 mb-2 flex items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-[11px] font-semibold text-orange-200"
      >
        <span aria-hidden="true">❄</span>
        <span>Merry Christmas · සුභ නත්තලක්</span>
      </div>
    );
  }

  return (
    <span
      data-testid="christmas-greeting-header"
      className="christmas-greeting no-print hidden items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50/90 px-3 py-1 text-[11px] font-bold text-[#092547] xl:inline-flex"
    >
      <span aria-hidden="true" className="text-[#f58220]">
        ❄
      </span>
      <span>Merry Christmas · සුභ නත්තලක්</span>
    </span>
  );
}

/**
 * Accessible Christmas Mode ON/OFF toggle persisted in localStorage.
 */
export function ChristmasModeToggle({
  compact = false,
}: {
  compact?: boolean;
}) {
  const { isChristmasActive, toggleChristmasMode } = useChristmas();

  return (
    <button
      type="button"
      role="switch"
      onClick={toggleChristmasMode}
      aria-checked={isChristmasActive}
      aria-label={
        isChristmasActive
          ? "Turn off Christmas seasonal theme"
          : "Turn on Christmas seasonal theme"
      }
      title={
        isChristmasActive
          ? "Christmas Mode: ON (Click to turn off)"
          : "Christmas Mode: OFF (Click to turn on)"
      }
      data-testid="christmas-mode-toggle"
      className={`no-print inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition focus:outline-none focus:ring-2 focus:ring-[#f58220] ${
        isChristmasActive
          ? "border-[#f58220]/50 bg-[#092547] text-white shadow-sm hover:bg-[#0f3461]"
          : "border-slate-300 bg-white text-[#092547] hover:bg-slate-50"
      }`}
    >
      <span aria-hidden="true" className={isChristmasActive ? "text-[#f58220]" : "text-slate-400"}>
        ❄
      </span>
      <span className={compact ? "hidden sm:inline" : ""}>
        {isChristmasActive ? "Christmas: ON" : "Christmas: OFF"}
      </span>
    </button>
  );
}
