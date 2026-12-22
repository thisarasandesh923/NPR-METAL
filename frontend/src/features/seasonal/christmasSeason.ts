export const CHRISTMAS_MODE_STORAGE_KEY = "npr_christmas_mode_pref";

export interface ColomboMonthDay {
  month: number;
  day: number;
}

/**
 * Resolves the current month (1-12) and day (1-31) in the Asia/Colombo timezone.
 */
export function getColomboMonthDay(now: Date = new Date()): ColomboMonthDay {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Colombo",
      month: "numeric",
      day: "numeric",
    }).formatToParts(now);

    const monthPart = parts.find((p) => p.type === "month")?.value;
    const dayPart = parts.find((p) => p.type === "day")?.value;
    const month = monthPart ? Number.parseInt(monthPart, 10) : Number.NaN;
    const day = dayPart ? Number.parseInt(dayPart, 10) : Number.NaN;

    if (Number.isFinite(month) && Number.isFinite(day)) {
      return { month, day };
    }
  } catch {
    // Fallback below if Intl timeZone is unavailable
  }

  return {
    month: now.getMonth() + 1,
    day: now.getDate(),
  };
}

/**
 * Christmas Mode is automatically enabled by default from December 22 through December 31
 * in the Asia/Colombo timezone.
 */
export function isChristmasSeasonDate(now: Date = new Date()): boolean {
  const { month, day } = getColomboMonthDay(now);
  return month === 12 && day >= 22 && day <= 31;
}

export function getInitialChristmasMode(
  storage: Pick<Storage, "getItem"> | null | undefined = typeof window !== "undefined"
    ? window.localStorage
    : null,
  now: Date = new Date()
): boolean {
  try {
    const saved = storage?.getItem(CHRISTMAS_MODE_STORAGE_KEY);
    if (saved === "off") {
      return false;
    }
    if (saved === "on") {
      return true;
    }
  } catch {
    // Ignore storage read errors in restricted contexts
  }

  return isChristmasSeasonDate(now);
}

export function saveChristmasModePreference(
  enabled: boolean,
  storage: Pick<Storage, "setItem"> | null | undefined = typeof window !== "undefined"
    ? window.localStorage
    : null
): void {
  try {
    storage?.setItem(CHRISTMAS_MODE_STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    // Ignore storage write errors in restricted contexts
  }
}
