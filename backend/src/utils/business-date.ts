import {
  ConflictError,
  ForbiddenError,
  ValidationError,
} from "../errors/appError.js";
import {
  colomboTodayIso,
  parseStrictIsoDate,
} from "../modules/reports/reporting-period.js";

export const CASHIER_MAX_BACKDATE_DAYS = 7;

export const LATE_ENTRY_REASON_CODES = [
  "CASHIER_ON_LEAVE",
  "SYSTEM_UPDATE",
  "POWER_CUT",
  "TECHNICAL_ERROR",
  "INTERNET_CONNECTION_ISSUE",
  "DELAYED_MANUAL_RECORDS",
  "EMERGENCY_CLOSURE",
  "OTHER",
] as const;

export type LateEntryReasonCode = (typeof LATE_ENTRY_REASON_CODES)[number];

export const STAGE17_PAYMENT_METHODS = [
  "CASH",
  "BANK_DEPOSIT",
  "BANK_TRANSFER",
] as const;

export type Stage17PaymentMethod = (typeof STAGE17_PAYMENT_METHODS)[number];

export type DateEntryMode = "SAME_DAY" | "LATE_ENTRY";

export const DESIGNATED_RECEIVER_STATUSES = [
  "ACTOR_SELF",
  "DESIGNATED_USER",
  "BANK_ACCOUNT",
  "PENDING_OWNER_CUSTODY_VERIFICATION",
  "UNKNOWN_HISTORICAL",
] as const;

export type DesignatedReceiverStatus =
  (typeof DESIGNATED_RECEIVER_STATUSES)[number];

export const PAID_FROM_CUSTODY_OPTIONS = [
  "CASHIER_DRAWER",
  "OWNER_SAFE",
  "BANK_ACCOUNT",
] as const;

export type PaidFromCustody = (typeof PAID_FROM_CUSTODY_OPTIONS)[number];

const REASON_SET = new Set<string>(LATE_ENTRY_REASON_CODES);

export function isStage17BusinessDatesEnabled(): boolean {
  return process.env.STAGE17_BUSINESS_DATES_ENABLED === "true";
}

export function isStage17NonCashEnabled(): boolean {
  return process.env.STAGE17_NON_CASH_ENABLED === "true";
}

export function calendarDaysDiff(fromIso: string, toIso: string): number {
  const [y1, m1, d1] = fromIso.split("-").map(Number);
  const [y2, m2, d2] = toIso.split("-").map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.floor((t2 - t1) / 86_400_000);
}

export interface ValidatedBusinessDate {
  entryMode: DateEntryMode;
  businessDate: string;
  lateEntryReasonCode: LateEntryReasonCode | null;
  lateEntryReasonNote: string | null;
}

export function validateTransactionalBusinessDate(params: {
  mode?: DateEntryMode;
  providedDate?: string | null;
  lateEntryReasonCode?: string | null;
  lateEntryReasonNote?: string | null;
  actorRole: "OWNER" | "CASHIER";
  fieldLabel?: string;
  now?: Date;
}): ValidatedBusinessDate {
  const colomboToday = colomboTodayIso(params.now);
  const label = params.fieldLabel ?? "Business date";
  const mode: DateEntryMode = params.mode ?? "SAME_DAY";

  if (mode === "SAME_DAY") {
    if (params.providedDate !== undefined && params.providedDate !== null && params.providedDate.trim() !== "") {
      const parsed = parseStrictIsoDate(params.providedDate, label);
      if (parsed > colomboToday) {
        throw new ValidationError(
          `${label} cannot be in the future (Asia/Colombo).`,
          "FUTURE_BUSINESS_DATE_FORBIDDEN"
        );
      }
      if (parsed !== colomboToday) {
        throw new ValidationError(
          `${label} for SAME_DAY mode must match today (${colomboToday} Asia/Colombo). Select Previous Date for historical entries.`,
          "INVALID_BUSINESS_DATE_MODE"
        );
      }
    }
    if (params.lateEntryReasonCode) {
      throw new ValidationError(
        "Late entry reason code is only valid for Previous Date (LATE_ENTRY) transactions.",
        "UNEXPECTED_LATE_ENTRY_REASON"
      );
    }
    return {
      entryMode: "SAME_DAY",
      businessDate: colomboToday,
      lateEntryReasonCode: null,
      lateEntryReasonNote: null,
    };
  }

  if (!params.providedDate || params.providedDate.trim() === "") {
    throw new ValidationError(
      `${label} is required when Previous Date (LATE_ENTRY) is selected.`,
      "BUSINESS_DATE_REQUIRED"
    );
  }

  const parsedDate = parseStrictIsoDate(params.providedDate, label);
  if (parsedDate > colomboToday) {
    throw new ValidationError(
      `${label} cannot be in the future (Asia/Colombo).`,
      "FUTURE_BUSINESS_DATE_FORBIDDEN"
    );
  }
  if (parsedDate === colomboToday) {
    throw new ValidationError(
      `${label} in Previous Date mode must be earlier than today (${colomboToday} Asia/Colombo).`,
      "INVALID_LATE_ENTRY_DATE"
    );
  }

  const daysAgo = calendarDaysDiff(parsedDate, colomboToday);
  if (params.actorRole === "CASHIER" && daysAgo > CASHIER_MAX_BACKDATE_DAYS) {
    throw new ForbiddenError(
      `Cashiers can backdate transactions up to ${CASHIER_MAX_BACKDATE_DAYS} Sri Lankan calendar days. Owner authorization is required for older entries.`,
      "CASHIER_BACKDATE_LIMIT_EXCEEDED"
    );
  }

  const rawCode = params.lateEntryReasonCode?.trim() ?? "";
  if (!rawCode || !REASON_SET.has(rawCode)) {
    throw new ValidationError(
      "A valid approved late-entry reason code is required for Previous Date entries.",
      "LATE_ENTRY_REASON_REQUIRED"
    );
  }
  const reasonCode = rawCode as LateEntryReasonCode;
  const trimmedNote = params.lateEntryReasonNote?.trim() ?? "";

  if (reasonCode === "OTHER") {
    if (trimmedNote.length < 5) {
      throw new ValidationError(
        "An explanation of at least 5 characters is required when late-entry reason is OTHER.",
        "LATE_ENTRY_NOTE_REQUIRED"
      );
    }
  }
  if (trimmedNote.length > 300) {
    throw new ValidationError(
      "Late-entry reason note cannot exceed 300 characters.",
      "LATE_ENTRY_NOTE_TOO_LONG"
    );
  }

  return {
    entryMode: "LATE_ENTRY",
    businessDate: parsedDate,
    lateEntryReasonCode: reasonCode,
    lateEntryReasonNote: trimmedNote.length > 0 ? trimmedNote : null,
  };
}

export function assertSameDayNotCrossedMidnight(params: {
  entryMode: DateEntryMode;
  frozenDate: string | null;
  label: string;
  now?: Date;
}): void {
  if (params.entryMode !== "SAME_DAY" || !params.frozenDate) {
    return;
  }
  const today = colomboTodayIso(params.now);
  if (params.frozenDate < today) {
    throw new ConflictError(
      `Sri Lanka midnight passed since this SAME_DAY ${params.label} (${params.frozenDate}) was confirmed. Please update it to Previous Date with a late-entry reason or reconfirm for today (${today}).`,
      "BUSINESS_DATE_CROSSED_MIDNIGHT"
    );
  }
}

export interface ValidatedPaymentMethodAndCustody {
  paymentMethod: Stage17PaymentMethod;
  externalReference: string | null;
  designatedReceiverStatus: DesignatedReceiverStatus;
  designatedReceiverUserId: string | null;
  requiresOwnerBankVerification: boolean;
}

export function validatePaymentMethodAndCustody(params: {
  paymentMethod?: string | null;
  externalReference?: string | null;
  designatedReceiverStatus?: string | null;
  designatedReceiverUserId?: string | null;
  actorUserId: string;
  actorRole: "OWNER" | "CASHIER";
  hasAmount: boolean;
}): ValidatedPaymentMethodAndCustody {
  const rawMethod = (params.paymentMethod ?? "CASH").trim().toUpperCase();
  if (rawMethod === "CHEQUE") {
    throw new ValidationError(
      "CHEQUE is not an accepted payment method. Supported methods are CASH, BANK_DEPOSIT, and BANK_TRANSFER.",
      "CHEQUE_NOT_SUPPORTED"
    );
  }
  if (
    rawMethod !== "CASH" &&
    rawMethod !== "BANK_DEPOSIT" &&
    rawMethod !== "BANK_TRANSFER"
  ) {
    throw new ValidationError(
      "Unsupported payment method. Supported methods are CASH, BANK_DEPOSIT, and BANK_TRANSFER.",
      "UNSUPPORTED_PAYMENT_METHOD"
    );
  }
  const paymentMethod = rawMethod as Stage17PaymentMethod;

  if (paymentMethod !== "CASH") {
    if (!isStage17NonCashEnabled()) {
      throw new ConflictError(
        "Non-cash payment methods (BANK_DEPOSIT / BANK_TRANSFER) are currently disabled.",
        "NON_CASH_DISABLED"
      );
    }
    const ref = params.externalReference?.trim() ?? "";
    if (params.hasAmount && ref.length < 3) {
      throw new ValidationError(
        "A bank deposit or transfer reference of at least 3 characters is required.",
        "EXTERNAL_REFERENCE_REQUIRED"
      );
    }
    if (ref.length > 120) {
      throw new ValidationError(
        "External bank reference cannot exceed 120 characters.",
        "EXTERNAL_REFERENCE_TOO_LONG"
      );
    }
    return {
      paymentMethod,
      externalReference: ref.length > 0 ? ref : null,
      designatedReceiverStatus: "BANK_ACCOUNT",
      designatedReceiverUserId: null,
      requiresOwnerBankVerification: params.hasAmount && params.actorRole === "CASHIER",
    };
  }

  // CASH payment custody attribution
  const refTrimmed = params.externalReference?.trim() ?? "";
  if (refTrimmed.length > 0) {
    throw new ValidationError(
      "External bank reference must not be supplied for CASH payments.",
      "UNEXPECTED_EXTERNAL_REFERENCE"
    );
  }

  const rawStatus = (params.designatedReceiverStatus ?? "ACTOR_SELF").trim();
  if (
    rawStatus !== "ACTOR_SELF" &&
    rawStatus !== "DESIGNATED_USER" &&
    rawStatus !== "PENDING_OWNER_CUSTODY_VERIFICATION" &&
    rawStatus !== "UNKNOWN_HISTORICAL"
  ) {
    throw new ValidationError(
      "Invalid cash receiver custody status.",
      "INVALID_RECEIVER_STATUS"
    );
  }

  if (params.actorRole === "CASHIER") {
    if (rawStatus === "DESIGNATED_USER" || rawStatus === "UNKNOWN_HISTORICAL") {
      throw new ForbiddenError(
        "Cashiers cannot assign cash custody to another staff member or mark unknown historical custody directly. Select Pending Owner Custody Verification instead.",
        "FORBIDDEN_CUSTODY_ATTRIBUTION"
      );
    }
    if (rawStatus === "PENDING_OWNER_CUSTODY_VERIFICATION") {
      return {
        paymentMethod: "CASH",
        externalReference: null,
        designatedReceiverStatus: "PENDING_OWNER_CUSTODY_VERIFICATION",
        designatedReceiverUserId: null,
        requiresOwnerBankVerification: false,
      };
    }
    return {
      paymentMethod: "CASH",
      externalReference: null,
      designatedReceiverStatus: "ACTOR_SELF",
      designatedReceiverUserId: params.actorUserId,
      requiresOwnerBankVerification: false,
    };
  }

  // OWNER custody attribution
  if (rawStatus === "DESIGNATED_USER") {
    if (!params.designatedReceiverUserId) {
      throw new ValidationError(
        "designatedReceiverUserId is required when designatedReceiverStatus is DESIGNATED_USER.",
        "RECEIVER_USER_REQUIRED"
      );
    }
    return {
      paymentMethod: "CASH",
      externalReference: null,
      designatedReceiverStatus: "DESIGNATED_USER",
      designatedReceiverUserId: params.designatedReceiverUserId,
      requiresOwnerBankVerification: false,
    };
  }

  if (rawStatus === "UNKNOWN_HISTORICAL") {
    return {
      paymentMethod: "CASH",
      externalReference: null,
      designatedReceiverStatus: "UNKNOWN_HISTORICAL",
      designatedReceiverUserId: null,
      requiresOwnerBankVerification: false,
    };
  }

  if (rawStatus === "PENDING_OWNER_CUSTODY_VERIFICATION") {
    return {
      paymentMethod: "CASH",
      externalReference: null,
      designatedReceiverStatus: "PENDING_OWNER_CUSTODY_VERIFICATION",
      designatedReceiverUserId: null,
      requiresOwnerBankVerification: false,
    };
  }

  return {
    paymentMethod: "CASH",
    externalReference: null,
    designatedReceiverStatus: "ACTOR_SELF",
    designatedReceiverUserId: params.actorUserId,
    requiresOwnerBankVerification: false,
  };
}
