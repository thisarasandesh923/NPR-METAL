import { apiRequest } from "./client.ts";
import type {
  CombinedCollectionReceiptDto,
  PaymentIntentDto,
} from "../types/billing.ts";

export interface PendingBankVerificationItemDto {
  id: string;
  clientIntentKey: string;
  customerId: number;
  customerName: string;
  customerPhone: string;
  createdByUserId: string;
  createdByName: string;
  allocationMode: "FIFO" | "MANUAL" | "SINGLE";
  paymentAmount: string;
  paymentMethod: "BANK_DEPOSIT" | "BANK_TRANSFER";
  externalReference: string | null;
  actualPaymentDate: string | null;
  paymentDateEntryMode: string;
  plannedAllocations: Array<{
    invoiceId: number;
    amount: string;
    expectedBalanceDue?: string;
  }>;
  readyAt: string | null;
  createdAt: string;
}

export async function fetchPendingBankVerifications(
  signal?: AbortSignal
): Promise<PendingBankVerificationItemDto[]> {
  return apiRequest<PendingBankVerificationItemDto[]>(
    "/api/owner/bank-verifications/pending",
    { method: "GET", signal }
  );
}

export async function verifyBankPaymentIntent(
  intentId: string,
  body: { idempotencyKey: string; notes?: string | null }
): Promise<{
  replayed: boolean;
  intent: PaymentIntentDto;
  receipt: CombinedCollectionReceiptDto;
}> {
  return apiRequest<{
    replayed: boolean;
    intent: PaymentIntentDto;
    receipt: CombinedCollectionReceiptDto;
  }>(`/api/owner/bank-verifications/${encodeURIComponent(intentId)}/verify`, {
    method: "POST",
    body,
  });
}

export async function rejectBankPaymentIntent(
  intentId: string,
  body: { idempotencyKey: string; reason: string }
): Promise<{
  replayed: boolean;
  intent: PaymentIntentDto;
}> {
  return apiRequest<{
    replayed: boolean;
    intent: PaymentIntentDto;
  }>(`/api/owner/bank-verifications/${encodeURIComponent(intentId)}/reject`, {
    method: "POST",
    body,
  });
}

// --- Historical Data Recovery Centre ---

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
  latestAttributionStatus: "OWNER_VERIFIED" | "OWNER_CORRECTED" | null;
  latestBatchNumber: string | null;
  latestAuthorizedAt: string | null;
}

export interface HistoricalRecordHistoryItemDto {
  id: number;
  attributionBatchId: number;
  batchNumber: string;
  reasonCode: AttributionReasonCode;
  ownerReviewNote: string;
  revision: number;
  attributionStatus: "OWNER_VERIFIED" | "OWNER_CORRECTED";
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
  attributionStatus: "OWNER_VERIFIED" | "OWNER_CORRECTED";
  effectiveBusinessDate: string;
  effectiveSecondaryDate?: string | null;
  effectivePaymentMethod?: "CASH" | "BANK_DEPOSIT" | "BANK_TRANSFER" | null;
  effectiveExternalReference?: string | null;
  effectiveCustodyStatus?: HistoricalCustodyStatus | null;
  effectiveCustodyUserId?: string | null;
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

export interface HistoricalPreviewResponse {
  valid: true;
  itemCount: number;
  preReconciliation: MonetaryReconciliationSnapshot;
  resolvedItems: Array<{
    entityType: HistoricalEntityType;
    entityId: number;
    referenceNumber: string;
    currentRevision: number;
    nextRevision: number;
    previousEffectiveDate: string;
    effectiveBusinessDate: string;
    effectiveSecondaryDate: string | null;
    previousPaymentMethod: string | null;
    effectivePaymentMethod: string | null;
    effectiveExternalReference: string | null;
    effectiveCustodyStatus: string | null;
    effectiveCustodyUserId: string | null;
  }>;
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

export async function fetchHistoricalRecords(params: {
  entityType?: HistoricalEntityType | "ALL";
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  onlyUnverified?: boolean;
  page?: number;
  pageSize?: number;
}): Promise<{
  items: HistoricalRecordItemDto[];
  totalItems: number;
  page: number;
  pageSize: number;
  totalPages: number;
}> {
  const qs = new URLSearchParams();
  if (params.entityType) qs.set("entityType", params.entityType);
  if (params.search?.trim()) qs.set("search", params.search.trim());
  if (params.dateFrom) qs.set("dateFrom", params.dateFrom);
  if (params.dateTo) qs.set("dateTo", params.dateTo);
  if (params.onlyUnverified) qs.set("onlyUnverified", "true");
  qs.set("page", String(params.page ?? 1));
  qs.set("pageSize", String(params.pageSize ?? 25));

  return apiRequest(`/api/owner/historical-recovery/records?${qs.toString()}`, {
    method: "GET",
  });
}

export async function fetchHistoricalRecordHistory(
  entityType: HistoricalEntityType,
  entityId: number
): Promise<{
  record: HistoricalRecordItemDto;
  history: HistoricalRecordHistoryItemDto[];
}> {
  return apiRequest(
    `/api/owner/historical-recovery/records/${encodeURIComponent(entityType)}/${entityId}/history`,
    { method: "GET" }
  );
}

export async function previewHistoricalAttributionBatch(body: {
  reasonCode: AttributionReasonCode;
  ownerReviewNote: string;
  items: AttributionItemInput[];
}): Promise<HistoricalPreviewResponse> {
  return apiRequest("/api/owner/historical-recovery/batches/preview", {
    method: "POST",
    body,
  });
}

export async function commitHistoricalAttributionBatch(body: {
  idempotencyKey: string;
  reasonCode: AttributionReasonCode;
  ownerReviewNote: string;
  items: AttributionItemInput[];
}): Promise<{
  replayed: boolean;
  batch: AttributionBatchDto;
  historyItems: HistoricalRecordHistoryItemDto[];
}> {
  return apiRequest("/api/owner/historical-recovery/batches", {
    method: "POST",
    body,
  });
}
