import type { Translations } from "../i18n/translations.ts";

export const CASHIER_MAX_BACKDATE_DAYS = 7;

export const DATE_ENTRY_MODES = ["SAME_DAY", "LATE_ENTRY"] as const;
export type DateEntryMode = (typeof DATE_ENTRY_MODES)[number];

export const LATE_ENTRY_REASON_CODES = [
  "POWER_CUT",
  "INTERNET_DOWN",
  "MOBILE_FIELD_ISSUE",
  "BANK_SLIP_RECEIVED_LATE",
  "DELAYED_MANUAL_RECORDS",
  "FORGOT_SAME_DAY_ENTRY",
  "SYSTEM_MAINTENANCE",
  "OTHER",
] as const;

export type LateEntryReasonCode = (typeof LATE_ENTRY_REASON_CODES)[number];

export const STAGE17_PAYMENT_METHODS = [
  "CASH",
  "BANK_DEPOSIT",
  "BANK_TRANSFER",
] as const;

export type Stage17PaymentMethod = (typeof STAGE17_PAYMENT_METHODS)[number];

export const CASH_CUSTODY_STATUSES = [
  "ACTOR_SELF",
  "DESIGNATED_USER",
  "PENDING_OWNER_CUSTODY_VERIFICATION",
  "UNKNOWN_HISTORICAL",
] as const;

export type CashCustodyStatus = (typeof CASH_CUSTODY_STATUSES)[number];

export type BankVerificationStatus =
  | "PENDING_BANK_VERIFICATION"
  | "VERIFIED"
  | "REJECTED";

export function getColomboTodayIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function isValidStrictIsoDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) {
    return false;
  }
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === mo &&
    dt.getUTCDate() === d
  );
}

export function addDaysIso(isoDate: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!m) {
    return isoDate;
  }
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  const y = String(dt.getUTCFullYear()).padStart(4, "0");
  const mo = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${d}`;
}

export function daysBetweenIso(fromIso: string, toIso: string): number {
  const parse = (s: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
    if (!m) return NaN;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  };
  const a = parse(fromIso);
  const b = parse(toIso);
  if (Number.isNaN(a) || Number.isNaN(b)) {
    return NaN;
  }
  return Math.round((b - a) / 86_400_000);
}

export function getCashierMinBackdateIso(todayIso: string): string {
  return addDaysIso(todayIso, -CASHIER_MAX_BACKDATE_DAYS);
}

export function validateBusinessDateClient(params: {
  dateEntryMode: DateEntryMode;
  businessDate: string;
  lateEntryReasonCode: LateEntryReasonCode | "";
  lateEntryReasonNote: string;
  isOwner: boolean;
  colomboToday: string;
  minAllowedDate?: string | null;
}): string | null {
  if (params.dateEntryMode === "SAME_DAY") {
    return null;
  }
  const trimmedDate = params.businessDate.trim();
  if (!isValidStrictIsoDate(trimmedDate)) {
    return "Please enter a valid calendar date.";
  }
  if (trimmedDate > params.colomboToday) {
    return "Business date cannot be in the future (Sri Lanka time).";
  }
  const daysBack = daysBetweenIso(trimmedDate, params.colomboToday);
  if (!params.isOwner && daysBack > CASHIER_MAX_BACKDATE_DAYS) {
    return `Cashiers can only backdate up to ${CASHIER_MAX_BACKDATE_DAYS} calendar days. Older dates require Owner entry.`;
  }
  if (params.minAllowedDate && trimmedDate < params.minAllowedDate) {
    return `Date cannot be earlier than ${params.minAllowedDate}.`;
  }
  if (!params.lateEntryReasonCode) {
    return "Please select a reason for previous-date entry.";
  }
  const note = params.lateEntryReasonNote.trim();
  if (params.lateEntryReasonCode === "OTHER" && note.length < 5) {
    return "Please enter an explanation of at least 5 characters for 'Other'.";
  }
  if (note.length > 300) {
    return "Late-entry explanation cannot exceed 300 characters.";
  }
  return null;
}

export function getLateReasonTranslationKey(code: LateEntryReasonCode): keyof Translations {
  switch (code) {
    case "POWER_CUT":
      return "lateReasonPowerCut";
    case "INTERNET_DOWN":
      return "lateReasonInternetDown";
    case "MOBILE_FIELD_ISSUE":
      return "lateReasonMobileFieldIssue";
    case "BANK_SLIP_RECEIVED_LATE":
      return "lateReasonBankSlipLate";
    case "DELAYED_MANUAL_RECORDS":
      return "lateReasonDelayedManual";
    case "FORGOT_SAME_DAY_ENTRY":
      return "lateReasonForgotSameDay";
    case "SYSTEM_MAINTENANCE":
      return "lateReasonSystemMaintenance";
    case "OTHER":
      return "lateReasonOther";
  }
}
