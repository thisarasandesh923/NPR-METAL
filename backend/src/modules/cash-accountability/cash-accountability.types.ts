export const CASH_CUSTODY_TYPES = ["CASHIER_DRAWER", "OWNER_SAFE"] as const;
export type CashCustodyType = (typeof CASH_CUSTODY_TYPES)[number];

export const CASH_MOVEMENT_TYPES = [
  "OPENING_FLOAT_VERIFICATION",
  "OWNER_TO_CASHIER_HANDOVER",
  "CASHIER_TO_OWNER_HANDOVER",
  "CASH_BANK_DEPOSIT",
  "MOVEMENT_REVERSAL",
] as const;
export type CashMovementType = (typeof CASH_MOVEMENT_TYPES)[number];

export const VARIANCE_CLASSIFICATIONS = [
  "MATCHED",
  "SHORTAGE",
  "EXCESS",
  "OPENING_UNVERIFIED",
  "COUNT_MISSING",
] as const;
export type VarianceClassification = (typeof VARIANCE_CLASSIFICATIONS)[number];

export const OWNER_RESOLUTION_STATUSES = [
  "OPEN",
  "UNDER_REVIEW",
  "RESOLVED_EXPLAINED",
  "UNRESOLVED_HISTORICAL",
] as const;
export type OwnerResolutionStatus = (typeof OWNER_RESOLUTION_STATUSES)[number];

export interface CashAccountabilityActor {
  userId: string;
  role: "OWNER" | "CASHIER";
  fullName: string;
  ipAddress: string | null;
}

export interface CashAccountabilityQuery {
  dateFrom: string;
  dateTo: string;
  custodyType?: CashCustodyType | "ALL";
  custodyUserId?: string;
}

export interface CashCustodyMovementDto {
  id: number;
  movementNumber: string;
  businessDate: string;
  movementType: CashMovementType;
  fromCustodyType: string;
  fromUserId: string | null;
  fromUserName: string | null;
  toCustodyType: string;
  toUserId: string | null;
  toUserName: string | null;
  amount: string;
  bankReference: string | null;
  notes: string;
  reversesMovementId: number | null;
  isReversed: boolean;
  recordedByUserId: string;
  recordedByUserName: string;
  createdAt: string;
}

export interface CashReconciliationRecordDto {
  id: number;
  businessDate: string;
  custodyType: CashCustodyType;
  custodyUserId: string | null;
  custodyUserName: string | null;
  revision: number;
  expectedOpeningCash: string | null;
  computedNetCashMovement: string;
  expectedClosingCash: string | null;
  actualCountedCash: string | null;
  varianceAmount: string | null;
  varianceClassification: VarianceClassification;
  cashierExplanation: string | null;
  ownerResolutionStatus: OwnerResolutionStatus;
  ownerResolutionNote: string | null;
  recordedByOwnerId: string;
  recordedByOwnerName: string;
  createdAt: string;
}

export interface CashHolderSummaryDto {
  custodyType: CashCustodyType;
  userId: string | null;
  label: string;
  userRole: string | null;
  verifiedOpeningCash: string | null;
  openingSource: "VERIFIED_MOVEMENT" | "PRIOR_DAY_COUNT" | "MISSING";
  confirmedCashReceipts: string;
  handoversIn: string;
  cashExpenses: string;
  cashAdvances: string;
  cashSalaries: string;
  cashRefunds: string;
  handoversOut: string;
  bankDeposits: string;
  netCashMovement: string;
  expectedClosingCash: string | null;
  actualCountedCash: string | null;
  varianceAmount: string | null;
  varianceClassification: VarianceClassification;
  latestReconciliation: CashReconciliationRecordDto | null;
}

export interface PendingCustodyPaymentDto {
  paymentId: number;
  receiptNumber: string;
  invoiceNumber: string;
  customerName: string;
  amount: string;
  effectiveDate: string;
  recordedAt: string;
  recordedByUserId: string;
  recordedByUserName: string;
  custodyStatus: string;
  custodyUserId: string | null;
  latestRevision: number;
  remarks: string | null;
}

export interface CashDrilldownItemDto {
  category:
    | "CASH_RECEIPT"
    | "BANK_COLLECTION"
    | "CASH_EXPENSE"
    | "CASH_ADVANCE"
    | "CASH_SALARY"
    | "CASH_REFUND";
  entityId: number;
  referenceNumber: string;
  partyName: string;
  effectiveDate: string;
  amount: string;
  paymentMethod: string;
  custodyType: CashCustodyType | "BANK_ACCOUNT" | "UNVERIFIED";
  custodyUserId: string | null;
  custodyUserName: string | null;
  custodyStatus: string | null;
}

export interface CashUserOptionDto {
  id: string;
  fullName: string;
  role: "OWNER" | "CASHIER";
  isActive: boolean;
}

export interface CashAccountabilitySummaryDto {
  dateFrom: string;
  dateTo: string;
  custodyType: CashCustodyType | "ALL";
  custodyUserId: string | null;
  status: "COMPLETE" | "INCOMPLETE";
  incompleteReasons: string[];
  totals: {
    verifiedOpeningCash: string | null;
    confirmedCashReceipts: string;
    verifiedBankCollections: string;
    pendingBankVerification: string;
    pendingCustodyCash: string;
    unknownOrLegacyCash: string;
    cashExpenses: string;
    cashAdvances: string;
    cashSalaries: string;
    cashRefunds: string;
    internalHandovers: string;
    cashBankDeposits: string;
    netCashMovement: string;
    expectedClosingCash: string | null;
    actualCountedCash: string | null;
    varianceAmount: string | null;
  };
  holders: CashHolderSummaryDto[];
  movements: CashCustodyMovementDto[];
  reconciliations: CashReconciliationRecordDto[];
  pendingCustodyItems: PendingCustodyPaymentDto[];
  drilldowns: CashDrilldownItemDto[];
  users: CashUserOptionDto[];
}

export interface RecordCashMovementInput {
  idempotencyKey: string;
  businessDate: string;
  movementType: CashMovementType;
  custodyType?: CashCustodyType;
  custodyUserId?: string | null;
  fromCustodyType?: CashCustodyType;
  fromUserId?: string | null;
  amount: string;
  bankReference?: string | null;
  notes: string;
  reversesMovementId?: number;
}

export interface RecordCashReconciliationInput {
  idempotencyKey: string;
  businessDate: string;
  custodyType: CashCustodyType;
  custodyUserId?: string | null;
  actualCountedCash: string | null;
  cashierExplanation?: string | null;
  ownerResolutionStatus: OwnerResolutionStatus;
  ownerResolutionNote?: string | null;
}

export interface VerifyHistoricalCustodyInput {
  idempotencyKey: string;
  paymentId: number;
  expectedRevision: number;
  custodyStatus: "RECORDED_USER" | "DESIGNATED_USER" | "UNKNOWN_HISTORICAL";
  custodyUserId?: string | null;
  effectiveBusinessDate?: string;
  reasonCode:
    | "CASHIER_ON_LEAVE"
    | "SYSTEM_UPDATE"
    | "POWER_CUT"
    | "TECHNICAL_ERROR"
    | "INTERNET_CONNECTION_ISSUE"
    | "DELAYED_MANUAL_RECORDS"
    | "EMERGENCY_CLOSURE"
    | "OTHER";
  ownerReviewNote: string;
}
