import type { UserRole } from "../auth/auth.types.js";
import type {
  InvoiceDetailDto,
  VehicleCategory,
} from "./invoices.types.js";

export type PricingUnit = "FT3" | "LOAD";

export type InvoiceIntentStatus = "DRAFT" | "READY" | "COMMITTED" | "CANCELLED";
export type CashReconciliationDecision = "NOT_COLLECTED" | "RETURNED_TO_CUSTOMER";

export interface IssuanceNewCustomerPayload {
  name: string;
  phone: string;
  location: string;
  notes?: string | null;
}

export interface IssuancePayloadItem {
  materialId: number;
  materialName: string;
  vehicleCategory: VehicleCategory;
  pricingUnit: PricingUnit;
  quantity: string;
  unitPrice: string;
  lineTotal: string;
}

export interface IssuancePayloadSnapshot {
  items: IssuancePayloadItem[];
  hasTransport: boolean;
  transportFee: string;
  remarks: string | null;
}

export interface InvoiceIssuancePreviewResult {
  customerId: number | null;
  newCustomer: IssuanceNewCustomerPayload | null;
  issuancePayload: IssuancePayloadSnapshot;
  subtotal: string;
  grandTotal: string;
  initialPaymentAmount: string;
  initialCashTendered: string | null;
  initialChangeReturned: string | null;
  initialPaymentNotes: string | null;
  canonicalRequestHash: string;
}

export interface InvoiceIssuanceIntentRow {
  id: string;
  client_intent_key: string;
  customer_id: string | number | null;
  new_customer_payload: IssuanceNewCustomerPayload | null;
  created_by_user_id: string;
  initial_request_hash: string;
  request_hash: string;
  issuance_payload: IssuancePayloadSnapshot;
  grand_total: string;
  initial_payment_amount: string;
  initial_cash_tendered: string | null;
  initial_payment_notes: string | null;
  revision: number;
  status: InvoiceIntentStatus;
  ready_at: string | null;
  expires_at: string;
  committed_invoice_id: string | number | null;
  committed_payment_id: string | number | null;
  committed_by_user_id: string | null;
  cash_receiver_user_id: string | null;
  receiver_confirmation_reason: string | null;
  committed_at: string | null;
  cancelled_by_user_id: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  cash_reconciliation_decision: CashReconciliationDecision | null;
  replaces_invoice_id: string | number | null;
  created_at: string;
  updated_at: string;
}

export interface InvoiceIssuanceIntentDto {
  id: string;
  clientIntentKey: string;
  customerId: number | null;
  newCustomerPayload: IssuanceNewCustomerPayload | null;
  createdByUserId: string;
  initialRequestHash: string;
  requestHash: string;
  issuancePayload: IssuancePayloadSnapshot;
  grandTotal: string;
  initialPaymentAmount: string;
  initialCashTendered: string | null;
  initialPaymentNotes: string | null;
  revision: number;
  status: InvoiceIntentStatus;
  readyAt: string | null;
  expiresAt: string;
  isExpired: boolean;
  isAgedReady: boolean;
  committedInvoiceId: number | null;
  committedPaymentId: number | null;
  committedByUserId: string | null;
  cashReceiverUserId: string | null;
  receiverConfirmationReason: string | null;
  committedAt: string | null;
  cancelledByUserId: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  cashReconciliationDecision: CashReconciliationDecision | null;
  replacesInvoiceId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceIntentActorContext {
  userId: string;
  role: UserRole;
  fullName: string;
  ipAddress: string | null;
}

export interface PreviewInvoiceIntentInput {
  customerId?: number;
  customer?: IssuanceNewCustomerPayload;
  vehicleCategory?: VehicleCategory;
  items: Array<{
    materialId: number;
    quantity: string | number;
    vehicleCategory?: VehicleCategory;
    pricingUnit?: PricingUnit;
  }>;
  hasTransport: boolean;
  transportFee: string | number;
  initialPaymentAmount?: string | number;
  initialCashTendered?: string | number | null;
  initialPaymentNotes?: string | null;
  remarks?: string | null;
  replacesInvoiceId?: number | null;
}

export interface CreateInvoiceIntentInput extends PreviewInvoiceIntentInput {
  clientIntentKey: string;
}

export interface UpdateInvoiceIntentInput {
  expectedRevision: number;
  customerId?: number;
  customer?: IssuanceNewCustomerPayload;
  vehicleCategory?: VehicleCategory;
  items?: Array<{
    materialId: number;
    quantity: string | number;
    vehicleCategory?: VehicleCategory;
    pricingUnit?: PricingUnit;
  }>;
  hasTransport?: boolean;
  transportFee?: string | number;
  initialPaymentAmount?: string | number;
  initialCashTendered?: string | number | null;
  initialPaymentNotes?: string | null;
  remarks?: string | null;
  confirmReady?: boolean;
}

export interface SubmitInvoiceIntentInput {
  requestHash: string;
  cashReceiverUserId?: string;
  receiverConfirmationReason?: string;
}

export interface CancelInvoiceIntentInput {
  reason: string;
  cashReconciliationDecision?: CashReconciliationDecision;
}

export interface SubmitInvoiceIntentResult {
  replayed: boolean;
  intent: InvoiceIssuanceIntentDto;
  invoice: InvoiceDetailDto;
}
