import { useEffect, useState } from "react";
import type {
  DateFilterMode,
  ReportingPeriodFilterState,
  ReportingPreset,
} from "../../../types/operations.ts";
import { colomboTodayIsoDate } from "../../operations/spreadsheetUtils.ts";

const STORAGE_PREFIX = "npr_owner_report_filter:";

export function getSavedOwnerReportFilter(
  userId: string
): ReportingPeriodFilterState | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    const raw = sessionStorage.getItem(`${STORAGE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ReportingPeriodFilterState;
    if (!parsed || typeof parsed.preset !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveOwnerReportFilter(
  userId: string,
  state: ReportingPeriodFilterState
): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.setItem(`${STORAGE_PREFIX}${userId}`, JSON.stringify(state));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function isValidStrictIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function formatPeriodLabel(
  filter: ReportingPeriodFilterState,
  asOfDate?: string
): string {
  switch (filter.preset) {
    case "today":
      return `Today (${asOfDate ?? colomboTodayIsoDate()}) · Asia/Colombo`;
    case "yesterday":
      return `Yesterday · Asia/Colombo`;
    case "this_week":
      return `This Week (Mon – Today) · Asia/Colombo`;
    case "this_month":
      return `This Month · Asia/Colombo`;
    case "last_month":
      return `Last Month · Asia/Colombo`;
    case "this_year":
      return `This Year · Asia/Colombo`;
    case "specific_date":
      return `Date: ${filter.date ?? "—"} · Asia/Colombo`;
    case "custom":
      return `${filter.dateFrom ?? "—"} to ${filter.dateTo ?? "—"} · Asia/Colombo`;
    case "all_time":
      return `All Time (through ${asOfDate ?? colomboTodayIsoDate()}) · Asia/Colombo`;
  }
}

interface DateRangeFilterBarProps {
  value: ReportingPeriodFilterState;
  onChange: (next: ReportingPeriodFilterState) => void;
  asOfDate?: string;
}

const PRESET_OPTIONS: Array<{ id: ReportingPreset; label: string }> = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "this_week", label: "This Week" },
  { id: "this_month", label: "This Month" },
  { id: "last_month", label: "Last Month" },
  { id: "this_year", label: "This Year" },
  { id: "specific_date", label: "Specific Date" },
  { id: "custom", label: "Custom Date Range" },
  { id: "all_time", label: "All Time" },
];

export function DateRangeFilterBar({
  value,
  onChange,
  asOfDate,
}: DateRangeFilterBarProps) {
  const today = colomboTodayIsoDate();
  const [draftDate, setDraftDate] = useState(value.date ?? today);
  const [draftFrom, setDraftFrom] = useState(
    value.dateFrom ?? `${today.slice(0, 7)}-01`
  );
  const [draftTo, setDraftTo] = useState(value.dateTo ?? today);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (value.date) setDraftDate(value.date);
    if (value.dateFrom) setDraftFrom(value.dateFrom);
    if (value.dateTo) setDraftTo(value.dateTo);
  }, [value.date, value.dateFrom, value.dateTo]);

  function handlePresetClick(preset: ReportingPreset) {
    setValidationError(null);
    const mode = value.dateFilterMode ?? "effective";
    if (preset === "specific_date") {
      const target = isValidStrictIsoDate(draftDate) && draftDate <= today ? draftDate : today;
      setDraftDate(target);
      onChange({ preset: "specific_date", date: target, dateFilterMode: mode, dailyPage: 1 });
      return;
    }
    if (preset === "custom") {
      const from = isValidStrictIsoDate(draftFrom) && draftFrom <= today ? draftFrom : `${today.slice(0, 7)}-01`;
      const to = isValidStrictIsoDate(draftTo) && draftTo <= today && draftTo >= from ? draftTo : today;
      setDraftFrom(from);
      setDraftTo(to);
      onChange({ preset: "custom", dateFrom: from, dateTo: to, dateFilterMode: mode, dailyPage: 1 });
      return;
    }
    onChange({ preset, dateFilterMode: mode, dailyPage: 1 });
  }

  function handleModeChange(mode: DateFilterMode) {
    onChange({ ...value, dateFilterMode: mode, dailyPage: 1 });
  }

  function applySpecificDate() {
    if (!isValidStrictIsoDate(draftDate)) {
      setValidationError("Please enter a valid calendar date (YYYY-MM-DD).");
      return;
    }
    if (draftDate > today) {
      setValidationError("Reporting date cannot be in the future (Asia/Colombo).");
      return;
    }
    setValidationError(null);
    onChange({ preset: "specific_date", date: draftDate, dateFilterMode: value.dateFilterMode ?? "effective", dailyPage: 1 });
  }

  function applyCustomRange() {
    if (!isValidStrictIsoDate(draftFrom) || !isValidStrictIsoDate(draftTo)) {
      setValidationError("Both From and To dates must be valid calendar dates.");
      return;
    }
    if (draftFrom > draftTo) {
      setValidationError("From date cannot be after To date.");
      return;
    }
    if (draftFrom > today || draftTo > today) {
      setValidationError("Reporting dates cannot be in the future (Asia/Colombo).");
      return;
    }
    setValidationError(null);
    onChange({
      preset: "custom",
      dateFrom: draftFrom,
      dateTo: draftTo,
      dateFilterMode: value.dateFilterMode ?? "effective",
      dailyPage: 1,
    });
  }

  const activeMode: DateFilterMode = value.dateFilterMode ?? "effective";

  return (
    <section
      aria-label="Reporting period filter"
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
          Date Attribution Basis
        </span>
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5" role="group" aria-label="Date filter basis">
          <button
            type="button"
            aria-pressed={activeMode === "effective"}
            onClick={() => handleModeChange("effective")}
            className={`rounded-md px-3 py-1 text-xs font-bold transition ${
              activeMode === "effective"
                ? "bg-[#092547] text-white shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Actual Business Date
          </button>
          <button
            type="button"
            aria-pressed={activeMode === "recorded"}
            onClick={() => handleModeChange("recorded")}
            className={`rounded-md px-3 py-1 text-xs font-bold transition ${
              activeMode === "recorded"
                ? "bg-[#092547] text-white shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            System Recorded Date
          </button>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Date presets">
          {PRESET_OPTIONS.map((opt) => {
            const active = value.preset === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => handlePresetClick(opt.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c] motion-reduce:transition-none ${
                  active
                    ? "bg-[#092547] text-white shadow-sm"
                    : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-[11px] font-semibold text-slate-700">
          <span className="h-2 w-2 rounded-full bg-[#124f8c]" />
          {formatPeriodLabel(value, asOfDate)}
        </span>
      </div>

      {value.preset === "specific_date" && (
        <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-slate-100 pt-3">
          <div>
            <label
              htmlFor="owner-specific-date"
              className="block text-[11px] font-bold uppercase text-slate-500"
            >
              Specific Date
            </label>
            <input
              id="owner-specific-date"
              type="date"
              max={today}
              value={draftDate}
              onChange={(e) => setDraftDate(e.target.value)}
              className="mt-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-[#092547] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c]"
            />
          </div>
          <button
            type="button"
            onClick={applySpecificDate}
            className="rounded-lg bg-[#124f8c] px-4 py-1.5 text-xs font-bold text-white transition duration-150 hover:bg-[#092547] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c] motion-reduce:transition-none"
          >
            Apply Date
          </button>
        </div>
      )}

      {value.preset === "custom" && (
        <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-slate-100 pt-3">
          <div>
            <label
              htmlFor="owner-custom-from"
              className="block text-[11px] font-bold uppercase text-slate-500"
            >
              From
            </label>
            <input
              id="owner-custom-from"
              type="date"
              max={today}
              value={draftFrom}
              onChange={(e) => setDraftFrom(e.target.value)}
              className="mt-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-[#092547] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c]"
            />
          </div>
          <div>
            <label
              htmlFor="owner-custom-to"
              className="block text-[11px] font-bold uppercase text-slate-500"
            >
              To
            </label>
            <input
              id="owner-custom-to"
              type="date"
              max={today}
              value={draftTo}
              onChange={(e) => setDraftTo(e.target.value)}
              className="mt-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-[#092547] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c]"
            />
          </div>
          <button
            type="button"
            onClick={applyCustomRange}
            className="rounded-lg bg-[#124f8c] px-4 py-1.5 text-xs font-bold text-white transition duration-150 hover:bg-[#092547] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c] motion-reduce:transition-none"
          >
            Apply Range
          </button>
        </div>
      )}

      {validationError && (
        <p role="alert" className="mt-2 text-xs font-semibold text-rose-700">
          {validationError}
        </p>
      )}
    </section>
  );
}
