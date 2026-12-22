export const HISTORICAL_ENTITY_TYPES = [
  "INVOICE",
  "PAYMENT",
  "OPERATIONAL_EXPENSE",
  "WORKER_ADVANCE",
  "SALARY_PAYMENT",
  "PAYMENT_ADJUSTMENT",
  "CREDIT_NOTE",
] as const;

export type HistoricalEntityType = (typeof HISTORICAL_ENTITY_TYPES)[number];

export const ATTRIBUTION_REASON_CODES = [
  "CASHIER_ON_LEAVE",
  "SYSTEM_UPDATE",
  "POWER_CUT",
  "TECHNICAL_ERROR",
  "INTERNET_CONNECTION_ISSUE",
  "DELAYED_MANUAL_RECORDS",
  "EMERGENCY_CLOSURE",
  "OTHER",
] as const;

export type AttributionReasonCode = (typeof ATTRIBUTION_REASON_CODES)[number];

export const ATTRIBUTION_STATUSES = [
  "OWNER_VERIFIED",
  "OWNER_CORRECTED",
] as const;

export type AttributionStatus = (typeof ATTRIBUTION_STATUSES)[number];

export const HISTORICAL_CUSTODY_STATUSES = [
  "LEGACY_UNVERIFIED",
  "RECORDED_USER",
  "DESIGNATED_USER",
  "BANK_ACCOUNT",
  "PENDING_OWNER_CUSTODY_VERIFICATION",
  "UNKNOWN_HISTORICAL",
] as const;

export type HistoricalCustodyStatus = (typeof HISTORICAL_CUSTODY_STATUSES)[number];

export interface HistoricalRecordItemDto {
  entityType: HistoricalEntityType;
  entityId: number;
  referenceNumber: string;
  partyName: string;
  amount: string;
  recordedAt: string;
  inferredDate: string;
  recordedBusinessDate: string | null;
  effectiveBusinessDate: string;
  effectiveSecondaryDate: string | null;
  dateEntryMode: string;
  originalPaymentMethod: string | null;
  effectivePaymentMethod: string | null;
  effectiveExternalReference: string | null;
  effectiveCustodyStatus: string | null;
  effectiveCustodyUserId: string | null;
  effectiveCustodyUserName: string | null;
  remarksEvidence: string | null;
  latestRevision: number;
  latestAttributionStatus: AttributionStatus | null;
  latestBatchNumber: string | null;
  latestAuthorizedAt: string | null;
}

export interface HistoricalRecordsQuery {
  entityType?: HistoricalEntityType | "ALL";
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  onlyUnverified?: boolean;
  page: number;
  pageSize: number;
}

export interface HistoricalRecordHistoryItemDto {
  id: number;
  attributionBatchId: number;
  batchNumber: string;
  reasonCode: AttributionReasonCode;
  ownerReviewNote: string;
  revision: number;
  attributionStatus: AttributionStatus;
  previousEffectiveDate: string;
  effectiveBusinessDate: string;
  effectiveSecondaryDate: string | null;
  previousPaymentMethod: string | null;
  effectivePaymentMethod: string | null;
  effectiveSettlementStatus: string | null;
  effectiveExternalReference: string | null;
  effectiveCustodyStatus: string | null;
  effectiveCustodyUserId: string | null;
  effectiveCustodyUserName: string | null;
  authorizedByOwnerId: string;
  authorizedByOwnerName: string;
  createdAt: string;
}

export interface AttributionItemInput {
  entityType: HistoricalEntityType;
  entityId: number;
  expectedRevision: number;
  attributionStatus: AttributionStatus;
  effectiveBusinessDate: string;
  effectiveSecondaryDate?: string | null;
  effectivePaymentMethod?: "CASH" | "BANK_DEPOSIT" | "BANK_TRANSFER" | null;
  effectiveExternalReference?: string | null;
  effectiveCustodyStatus?: HistoricalCustodyStatus | null;
  effectiveCustodyUserId?: string | null;
}

export interface CommitAttributionBatchInput {
  idempotencyKey: string;
  reasonCode: AttributionReasonCode;
  ownerReviewNote: string;
  items: AttributionItemInput[];
}

export interface MonetaryReconciliationSnapshot {
  invoicesTotal: string;
  paymentsTotal: string;
  expensesTotal: string;
  advancesTotal: string;
  salaryPaymentsTotal: string;
  creditNotesTotal: string;
  paymentAdjustmentsTotal: string;
}

export interface AttributionBatchDto {
  id: number;
  batchNumber: string;
  authorizedByOwnerId: string;
  reasonCode: AttributionReasonCode;
  ownerReviewNote: string;
  itemCount: number;
  reconciliationProof: Record<string, unknown>;
  createdAt: string;
}

export interface RowScopedMonetarySnapshot {
  scope: "ROW_SCOPED";
  itemCount: number;
  rows: Array<{
    entityType: HistoricalEntityType;
    entityId: number;
    amount: string;
  }>;
  totalAmount: string;
}

export interface HistoricalActorContext {
  userId: string;
  role: "OWNER" | "CASHIER";
  fullName: string;
  ipAddress: string | null;
}
