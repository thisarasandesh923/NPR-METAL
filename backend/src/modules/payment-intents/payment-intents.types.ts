import type { UserRole } from "../auth/auth.types.js";
import type {
  DateEntryMode,
  DesignatedReceiverStatus,
  LateEntryReasonCode,
  Stage17PaymentMethod,
} from "../../utils/business-date.js";

export type AllocationMode = "SINGLE" | "FIFO" | "MANUAL";
export type IntentStatus = "DRAFT" | "READY" | "COMMITTED" | "CANCELLED";
export type BankVerificationStatus =
  | "PENDING_BANK_VERIFICATION"
  | "VERIFIED"
  | "REJECTED";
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
  intentHashVersion?: 1 | 2;
  actualPaymentDate?: string | null;
  paymentDateEntryMode?: DateEntryMode;
  paymentMethod?: Stage17PaymentMethod;
  externalReference?: string | null;
  lateEntryReasonCode?: LateEntryReasonCode | null;
  lateEntryReasonNote?: string | null;
  designatedReceiverStatus?: DesignatedReceiverStatus;
  designatedReceiverUserId?: string | null;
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
  intent_hash_version: number;
  actual_payment_date: string | null;
  payment_date_entry_mode: DateEntryMode;
  payment_method: Stage17PaymentMethod;
  external_reference: string | null;
  late_entry_reason_code: LateEntryReasonCode | null;
  late_entry_reason_note: string | null;
  designated_receiver_status: DesignatedReceiverStatus;
  designated_receiver_user_id: string | null;
  bank_verification_status: BankVerificationStatus | null;
  bank_verification_idempotency_key: string | null;
  verified_by_owner_id: string | null;
  verified_at: string | null;
  rejection_reason: string | null;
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
  intentHashVersion: 1 | 2;
  actualPaymentDate: string | null;
  paymentDateEntryMode: DateEntryMode;
  paymentMethod: Stage17PaymentMethod;
  externalReference: string | null;
  lateEntryReasonCode: LateEntryReasonCode | null;
  lateEntryReasonNote: string | null;
  designatedReceiverStatus: DesignatedReceiverStatus;
  designatedReceiverUserId: string | null;
  bankVerificationStatus: BankVerificationStatus | null;
  verifiedByOwnerId: string | null;
  verifiedAt: string | null;
  rejectionReason: string | null;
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
  paymentMethod: Stage17PaymentMethod;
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
  paymentDateEntryMode?: DateEntryMode;
  actualPaymentDate?: string | null;
  paymentMethod?: Stage17PaymentMethod | string;
  externalReference?: string | null;
  lateEntryReasonCode?: string | null;
  lateEntryReasonNote?: string | null;
  designatedReceiverStatus?: DesignatedReceiverStatus | string;
  designatedReceiverUserId?: string | null;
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
  paymentDateEntryMode?: DateEntryMode;
  actualPaymentDate?: string | null;
  paymentMethod?: Stage17PaymentMethod | string;
  externalReference?: string | null;
  lateEntryReasonCode?: string | null;
  lateEntryReasonNote?: string | null;
  designatedReceiverStatus?: DesignatedReceiverStatus | string;
  designatedReceiverUserId?: string | null;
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
