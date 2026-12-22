import { ValidationError } from "../../errors/appError.js";

export const REPORTING_TIMEZONE = "Asia/Colombo";

export type ReportingPreset =
  | "today"
  | "yesterday"
  | "this_week"
  | "this_month"
  | "last_month"
  | "this_year"
  | "specific_date"
  | "custom"
  | "all_time";

export type DateFilterMode = "effective" | "recorded";

export interface ReportingPeriodInput {
  preset?: string;
  date?: string;
  dateFrom?: string;
  dateTo?: string;
  dateFilterMode?: DateFilterMode;
}

export interface ResolvedReportingPeriod {
  preset: ReportingPreset;
  isAllTime: boolean;
  dateFrom: string | null;
  dateTo: string | null;
  asOfDate: string;
  timezone: typeof REPORTING_TIMEZONE;
  /** Inclusive start bound in Asia/Colombo (+05:30), null for all_time */
  startTimestamp: string | null;
  /** Exclusive end bound in Asia/Colombo (+05:30), null for all_time */
  endExclusiveTimestamp: string | null;
  /** Exclusive end bound for as-of point-in-time queries */
  asOfEndExclusiveTimestamp: string;
}

const VALID_PRESETS = new Set<ReportingPreset>([
  "today",
  "yesterday",
  "this_week",
  "this_month",
  "last_month",
  "this_year",
  "specific_date",
  "custom",
  "all_time",
]);

export function colomboTodayIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: REPORTING_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function parseStrictIsoDate(value: string, fieldName = "date"): string {
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new ValidationError(`${fieldName} must be in YYYY-MM-DD format.`);
  }

  const [yearStr, monthStr, dayStr] = trimmed.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new ValidationError(`${fieldName} is not a valid calendar date.`);
  }

  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    throw new ValidationError(`${fieldName} is not a valid calendar date.`);
  }

  return trimmed;
}

export function addDaysIso(isoDate: string, deltaDays: number): string {
  const [yearStr, monthStr, dayStr] = isoDate.split("-");
  const utc = new Date(
    Date.UTC(Number(yearStr), Number(monthStr) - 1, Number(dayStr) + deltaDays)
  );
  const y = String(utc.getUTCFullYear()).padStart(4, "0");
  const m = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const d = String(utc.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function mondayOfColomboWeek(isoDate: string): string {
  const [yearStr, monthStr, dayStr] = isoDate.split("-");
  const utc = new Date(Date.UTC(Number(yearStr), Number(monthStr) - 1, Number(dayStr)));
  const dayOfWeek = utc.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  return addDaysIso(isoDate, diffToMonday);
}

export function daysBetweenInclusive(dateFrom: string, dateTo: string): number {
  const [y1, m1, d1] = dateFrom.split("-").map(Number);
  const [y2, m2, d2] = dateTo.split("-").map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.floor((t2 - t1) / 86_400_000) + 1;
}

export function colomboStartTimestamp(isoDate: string): string {
  return `${isoDate}T00:00:00+05:30`;
}

export function colomboEndExclusiveTimestamp(isoDate: string): string {
  return `${addDaysIso(isoDate, 1)}T00:00:00+05:30`;
}

export function resolveReportingPeriod(
  input: ReportingPeriodInput = {},
  options: {
    defaultPreset?: "today" | "this_month";
    now?: Date;
  } = {}
): ResolvedReportingPeriod {
  const today = colomboTodayIso(options.now);
  const defaultPreset = options.defaultPreset ?? "today";

  const rawPreset = input.preset?.trim();
  const rawDate = input.date?.trim() || undefined;
  const rawFrom = input.dateFrom?.trim() || undefined;
  const rawTo = input.dateTo?.trim() || undefined;

  if (rawPreset && !VALID_PRESETS.has(rawPreset as ReportingPreset)) {
    throw new ValidationError(
      `Invalid reporting preset "${rawPreset}". Supported presets: today, yesterday, this_week, this_month, last_month, this_year, specific_date, custom, all_time.`
    );
  }

  const parsedDate = rawDate ? parseStrictIsoDate(rawDate, "date") : undefined;
  const parsedFrom = rawFrom ? parseStrictIsoDate(rawFrom, "dateFrom") : undefined;
  const parsedTo = rawTo ? parseStrictIsoDate(rawTo, "dateTo") : undefined;

  let preset: ReportingPreset;
  let dateFrom: string | null;
  let dateTo: string | null;

  if (rawPreset) {
    preset = rawPreset as ReportingPreset;
    switch (preset) {
      case "today": {
        if (
          (parsedDate && parsedDate !== today) ||
          (parsedFrom && parsedFrom !== today) ||
          (parsedTo && parsedTo !== today)
        ) {
          throw new ValidationError(
            "Conflicting date parameters provided for preset=today."
          );
        }
        dateFrom = today;
        dateTo = today;
        break;
      }
      case "yesterday": {
        const yesterday = addDaysIso(today, -1);
        if (
          (parsedDate && parsedDate !== yesterday) ||
          (parsedFrom && parsedFrom !== yesterday) ||
          (parsedTo && parsedTo !== yesterday)
        ) {
          throw new ValidationError(
            "Conflicting date parameters provided for preset=yesterday."
          );
        }
        dateFrom = yesterday;
        dateTo = yesterday;
        break;
      }
      case "this_week": {
        const weekStart = mondayOfColomboWeek(today);
        if (
          parsedDate ||
          (parsedFrom && parsedFrom !== weekStart) ||
          (parsedTo && parsedTo !== today)
        ) {
          throw new ValidationError(
            "Conflicting date parameters provided for preset=this_week."
          );
        }
        dateFrom = weekStart;
        dateTo = today;
        break;
      }
      case "this_month": {
        const monthStart = `${today.slice(0, 7)}-01`;
        if (
          parsedDate ||
          (parsedFrom && parsedFrom !== monthStart) ||
          (parsedTo && parsedTo !== today)
        ) {
          throw new ValidationError(
            "Conflicting date parameters provided for preset=this_month."
          );
        }
        dateFrom = monthStart;
        dateTo = today;
        break;
      }
      case "last_month": {
        const year = Number(today.slice(0, 4));
        const month = Number(today.slice(5, 7));
        const prevYear = month === 1 ? year - 1 : year;
        const prevMonth = month === 1 ? 12 : month - 1;
        const lastDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
        const lmFrom = `${String(prevYear).padStart(4, "0")}-${String(prevMonth).padStart(2, "0")}-01`;
        const lmTo = `${String(prevYear).padStart(4, "0")}-${String(prevMonth).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
        if (
          parsedDate ||
          (parsedFrom && parsedFrom !== lmFrom) ||
          (parsedTo && parsedTo !== lmTo)
        ) {
          throw new ValidationError(
            "Conflicting date parameters provided for preset=last_month."
          );
        }
        dateFrom = lmFrom;
        dateTo = lmTo;
        break;
      }
      case "this_year": {
        const yearStart = `${today.slice(0, 4)}-01-01`;
        if (
          parsedDate ||
          (parsedFrom && parsedFrom !== yearStart) ||
          (parsedTo && parsedTo !== today)
        ) {
          throw new ValidationError(
            "Conflicting date parameters provided for preset=this_year."
          );
        }
        dateFrom = yearStart;
        dateTo = today;
        break;
      }
      case "specific_date": {
        const target = parsedDate ?? (parsedFrom && parsedTo && parsedFrom === parsedTo ? parsedFrom : undefined);
        if (!target) {
          throw new ValidationError(
            "preset=specific_date requires a valid date parameter."
          );
        }
        if (
          (parsedFrom && parsedFrom !== target) ||
          (parsedTo && parsedTo !== target)
        ) {
          throw new ValidationError(
            "Conflicting dateFrom/dateTo parameters provided for preset=specific_date."
          );
        }
        dateFrom = target;
        dateTo = target;
        break;
      }
      case "custom": {
        if (parsedDate) {
          throw new ValidationError(
            "Use dateFrom and dateTo (not date) with preset=custom."
          );
        }
        if (!parsedFrom || !parsedTo) {
          throw new ValidationError(
            "preset=custom requires both dateFrom and dateTo."
          );
        }
        dateFrom = parsedFrom;
        dateTo = parsedTo;
        break;
      }
      case "all_time": {
        if (parsedDate || parsedFrom || parsedTo) {
          throw new ValidationError(
            "preset=all_time cannot be combined with date, dateFrom, or dateTo."
          );
        }
        return {
          preset: "all_time",
          isAllTime: true,
          dateFrom: null,
          dateTo: null,
          asOfDate: today,
          timezone: REPORTING_TIMEZONE,
          startTimestamp: null,
          endExclusiveTimestamp: null,
          asOfEndExclusiveTimestamp: colomboEndExclusiveTimestamp(today),
        };
      }
    }
  } else if (parsedDate) {
    if (
      (parsedFrom && parsedFrom !== parsedDate) ||
      (parsedTo && parsedTo !== parsedDate)
    ) {
      throw new ValidationError(
        "date cannot conflict with dateFrom or dateTo."
      );
    }
    preset = "specific_date";
    dateFrom = parsedDate;
    dateTo = parsedDate;
  } else if (parsedFrom || parsedTo) {
    preset = "custom";
    dateFrom = parsedFrom ?? `${today.slice(0, 7)}-01`;
    dateTo = parsedTo ?? today;
  } else if (defaultPreset === "this_month") {
    preset = "this_month";
    dateFrom = `${today.slice(0, 7)}-01`;
    dateTo = today;
  } else {
    preset = "today";
    dateFrom = today;
    dateTo = today;
  }

  if (dateFrom > dateTo) {
    throw new ValidationError("dateFrom cannot be after dateTo.");
  }
  if (dateFrom > today || dateTo > today) {
    throw new ValidationError(
      "Reporting dates cannot be in the future (Asia/Colombo)."
    );
  }

  return {
    preset,
    isAllTime: false,
    dateFrom,
    dateTo,
    asOfDate: dateTo,
    timezone: REPORTING_TIMEZONE,
    startTimestamp: colomboStartTimestamp(dateFrom),
    endExclusiveTimestamp: colomboEndExclusiveTimestamp(dateTo),
    asOfEndExclusiveTimestamp: colomboEndExclusiveTimestamp(dateTo),
  };
}
