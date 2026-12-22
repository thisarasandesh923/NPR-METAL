import { useId } from "react";
import { useLanguage } from "../../i18n/LanguageContext.tsx";
import {
  getCashierMinBackdateIso,
  getLateReasonTranslationKey,
  LATE_ENTRY_REASON_CODES,
  type DateEntryMode,
  type LateEntryReasonCode,
} from "../../utils/stage17.ts";

interface BusinessDateSelectorProps {
  label: string;
  mode: DateEntryMode;
  onChangeMode: (mode: DateEntryMode) => void;
  businessDate: string;
  onChangeBusinessDate: (date: string) => void;
  reasonCode: LateEntryReasonCode | "";
  onChangeReasonCode: (code: LateEntryReasonCode | "") => void;
  reasonNote: string;
  onChangeReasonNote: (note: string) => void;
  colomboToday: string;
  isOwner: boolean;
  disabled?: boolean;
  validationError?: string | null;
  minAllowedDate?: string | null;
}

export function BusinessDateSelector({
  label,
  mode,
  onChangeMode,
  businessDate,
  onChangeBusinessDate,
  reasonCode,
  onChangeReasonCode,
  reasonNote,
  onChangeReasonNote,
  colomboToday,
  isOwner,
  disabled = false,
  validationError = null,
  minAllowedDate = null,
}: BusinessDateSelectorProps) {
  const { t } = useLanguage();
  const baseId = useId();

  const cashierMin = getCashierMinBackdateIso(colomboToday);
  const computedMin = isOwner
    ? minAllowedDate ?? undefined
    : minAllowedDate && minAllowedDate > cashierMin
      ? minAllowedDate
      : cashierMin;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <span className="text-xs font-extrabold uppercase tracking-wider text-[#092547]">
            {label}
          </span>
          <p className="text-[11px] text-slate-500">
            {t("businessDateSystemTimestampHint")}
          </p>
        </div>

        <div
          className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5"
          role="group"
          aria-label={label}
        >
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              onChangeMode("SAME_DAY");
              onChangeBusinessDate(colomboToday);
              onChangeReasonCode("");
              onChangeReasonNote("");
            }}
            aria-pressed={mode === "SAME_DAY"}
            className={`rounded-md px-3 py-1.5 text-xs font-bold transition ${
              mode === "SAME_DAY"
                ? "bg-[#092547] text-white shadow-sm"
                : "text-slate-600 hover:bg-slate-50"
            }`}
          >
            {t("dateModeToday")} ({colomboToday})
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChangeMode("LATE_ENTRY")}
            aria-pressed={mode === "LATE_ENTRY"}
            className={`rounded-md px-3 py-1.5 text-xs font-bold transition ${
              mode === "LATE_ENTRY"
                ? "bg-[#F58220] text-white shadow-sm"
                : "text-slate-600 hover:bg-slate-50"
            }`}
          >
            {t("dateModePreviousDate")}
          </button>
        </div>
      </div>

      {mode === "LATE_ENTRY" && (
        <div className="grid gap-3 pt-1 sm:grid-cols-2">
          <div>
            <label
              htmlFor={`${baseId}-date`}
              className="mb-1 block text-xs font-bold text-slate-700"
            >
              {t("actualBusinessDateLabel")}
            </label>
            <input
              id={`${baseId}-date`}
              type="date"
              disabled={disabled}
              min={computedMin}
              max={colomboToday}
              value={businessDate}
              onChange={(e) => onChangeBusinessDate(e.target.value)}
              className="form-control text-sm font-semibold"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              {isOwner ? t("ownerHistoricalDateHint") : t("cashierSevenDayLimitHint")}
            </p>
          </div>

          <div>
            <label
              htmlFor={`${baseId}-reason`}
              className="mb-1 block text-xs font-bold text-slate-700"
            >
              {t("lateEntryReasonLabel")}
            </label>
            <select
              id={`${baseId}-reason`}
              disabled={disabled}
              value={reasonCode}
              onChange={(e) =>
                onChangeReasonCode(e.target.value as LateEntryReasonCode | "")
              }
              className="form-control text-sm font-semibold"
            >
              <option value="">{t("selectLateEntryReason")}</option>
              {LATE_ENTRY_REASON_CODES.map((code) => (
                <option key={code} value={code}>
                  {t(getLateReasonTranslationKey(code))}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor={`${baseId}-note`}
              className="mb-1 block text-xs font-bold text-slate-700"
            >
              {reasonCode === "OTHER"
                ? t("lateEntryExplanationRequired")
                : t("lateEntryExplanationOptional")}
            </label>
            <input
              id={`${baseId}-note`}
              type="text"
              disabled={disabled}
              maxLength={300}
              value={reasonNote}
              onChange={(e) => onChangeReasonNote(e.target.value)}
              placeholder={
                reasonCode === "OTHER"
                  ? t("lateEntryOtherPlaceholder")
                  : t("lateEntryNotePlaceholder")
              }
              className="form-control text-sm"
            />
          </div>
        </div>
      )}

      {validationError && (
        <p
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700"
        >
          {validationError}
        </p>
      )}
    </div>
  );
}
