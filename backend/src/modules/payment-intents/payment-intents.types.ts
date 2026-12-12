import type { UserRole } from "../auth/auth.types.js";

export type AllocationMode = "SINGLE" | "FIFO" | "MANUAL";
export type IntentStatus = "DRAFT" | "READY" | "COMMITTED" | "CANCELLED";
export type CashReconciliationDecision = "NOT_COLLECTED" | "RETURNED_TO_CUSTOMER";

export interface PlannedAllocationItem {
  invoiceId: number;
  amount: string;
  expectedBalanceDue: string;
}

export interface AllocationPreviewInvoice {
  invoiceId: number;
  invoiceNumber: string;
  issuedAt: string;
  effectiveGrandTotal: string;
  balanceDue: string;
  allocatedAmount: string;
  remainingBalanceAfter: string;
}

export interface AllocationPreviewResult {
  customerId: number;
  allocationMode: AllocationMode;
  paymentAmount: string;
  cashTendered: string | null;
  changeReturned: string | null;
  allocations: PlannedAllocationItem[];
  invoices: AllocationPreviewInvoice[];
  canonicalRequestHash: string;
}

export interface PaymentIntentRow {
  id: string;
  client_intent_key: string;
  customer_id: string | number;
  created_by_user_id: string;
  allocation_mode: AllocationMode;
  payment_amount: string;
  cash_tendered: string | null;
  planned_allocations: PlannedAllocationItem[];
  initial_request_hash: string | null;
  request_hash: string;
  revision: number;
  status: IntentStatus;
  ready_at: string | null;
  expires_at: string;
  committed_batch_id: string | number | null;
  committed_at: string | null;
  cancelled_by_user_id: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  cash_reconciliation_decision: CashReconciliationDecision | null;
  superseded_by_intent_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface PaymentIntentDto {
  id: string;
  clientIntentKey: string;
  customerId: number;
  createdByUserId: string;
  allocationMode: AllocationMode;
  paymentAmount: string;
  cashTendered: string | null;
  plannedAllocations: PlannedAllocationItem[];
  initialRequestHash: string | null;
  requestHash: string;
  revision: number;
  status: IntentStatus;
  readyAt: string | null;
  expiresAt: string;
  isExpired: boolean;
  isAgedReady: boolean;
  needsOwnerReview: boolean;
  committedBatchId: number | null;
  committedAt: string | null;
  cancelledByUserId: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  cashReconciliationDecision: CashReconciliationDecision | null;
  supersededByIntentId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UnresolvedIntentsResponseDto {
  intents: PaymentIntentDto[];
  otherCashierReadyWarning: {
    hasOtherCashierReadyIntent: boolean;
    count: number;
    oldestReadyAt: string | null;
  };
}

export interface CombinedCollectionAllocationItem {
  paymentId: number;
  receiptNumber: string;
  invoiceId: number;
  invoiceNumber: string;
  invoiceIssuedAt: string;
  invoiceStatus: "ISSUED" | "CANCELLED";
  previousBalanceSnapshot: string | null;
  amountApplied: string;
  resultingBalanceSnapshot: string | null;
  effectiveInvoiceLiabilitySnapshot: string | null;
  currentInvoiceBalanceDue: string;
  adjustmentStatus: "NONE" | "ENTRY_REVERSAL" | "CASH_REFUND" | "MULTIPLE";
  totalAdjustedAmount: string;
}

export interface CombinedCollectionReceiptDto {
  collectionBatchId: number;
  collectionNumber: string;
  paymentIntentId: string;
  paidAt: string;
  allocationMode: AllocationMode;
  paymentMethod: "CASH";
  customerId: number;
  customerName: string;
  customerPhone: string;
  receivedByUserId: string;
  receivedByName: string;
  totalAppliedAmount: string;
  cashTendered: string | null;
  changeReturned: string | null;
  notes: string | null;
  allocationCount: number;
  allocations: CombinedCollectionAllocationItem[];
}

export interface IntentActorContext {
  userId: string;
  role: UserRole;
  fullName: string;
  ipAddress: string | null;
}

export interface PreviewPaymentIntentInput {
  customerId: number;
  allocationMode: AllocationMode;
  paymentAmount: string;
  cashTendered?: string | null;
  manualAllocations?: Array<{ invoiceId: number; amount: string }>;
  singleInvoiceId?: number;
}

export interface CreatePaymentIntentInput extends PreviewPaymentIntentInput {
  clientIntentKey: string;
}

export interface UpdatePaymentIntentInput {
  expectedRevision: number;
  allocationMode?: AllocationMode;
  paymentAmount?: string;
  cashTendered?: string | null;
  manualAllocations?: Array<{ invoiceId: number; amount: string }>;
  singleInvoiceId?: number;
  confirmReady?: boolean;
  acknowledgeConcurrentReadyIntent?: boolean;
}

export interface SubmitPaymentIntentInput {
  requestHash: string;
  notes?: string | null;
  cashReceiverUserId?: string;
  receiverConfirmationReason?: string;
}

export interface CancelPaymentIntentInput {
  reason: string;
  cashReconciliationDecision?: CashReconciliationDecision;
}

export interface SupersedePaymentIntentInput {
  clientIntentKey: string;
  allocationMode?: AllocationMode;
  manualAllocations?: Array<{ invoiceId: number; amount: string }>;
  singleInvoiceId?: number;
  confirmReady?: boolean;
}
