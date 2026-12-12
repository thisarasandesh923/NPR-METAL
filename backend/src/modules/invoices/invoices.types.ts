import type { VehicleCategory } from "../materials/materials.types.js";

export type { VehicleCategory };

export type InvoiceHeaderVehicleCategory = VehicleCategory | "MIXED";

export type InvoiceStatus = "ISSUED" | "CANCELLED";

export type PaymentStatus =
  | "UNPAID"
  | "PARTIALLY_PAID"
  | "PAID"
  | "CANCELLED"
  | "REFUND_DUE";

export interface InvoiceItemDto {
  id: number;
  materialId: number;
  materialName: string;
  quantity: string;
  unitPrice: string;
  lineTotal: string;
  unitSnapshot?: string;
  vehicleCategorySnapshot?: VehicleCategory | null;
}


export interface InvoicePaymentDto {
  id: number;
  receiptNumber: string;
  invoiceId: number;
  cashierUserId: string;
  cashierName: string;
  amount: string;
  cashTendered: string | null;
  changeReturned: string | null;
  paymentMethod: "CASH";
  notes: string | null;
  createdAt: string;
}


export interface InvoiceSummaryDto {
  id: number;
  invoiceNumber: string;
  customerId: number;
  customerName: string;
  customerPhone: string;
  customerLocation: string;
  hasTransport: boolean;
  transportFee: string;
  subtotal: string;
  grandTotal: string;
  effectiveGrandTotal: string;
  paidAmount: string;
  balanceDue: string;
  paymentStatus: PaymentStatus;
  invoiceStatus: InvoiceStatus;
  issuedByUserId: string;
  issuedByName: string;
  issuedAt: string;
  businessDate: string;
  vehicleCategory?: InvoiceHeaderVehicleCategory | null;
  unitSnapshot?: string;
  remarks?: string | null;
  invoiceRemarks?: string | null;
}

export interface InvoicePaymentAdjustmentDto {
  id: number;
  adjustmentNumber: string;
  paymentId: number;
  receiptNumber: string;
  adjustmentType: "ENTRY_REVERSAL" | "CASH_REFUND";
  adjustmentAmount: string;
  reason: string;
  authorizedByOwnerId: string;
  authorizedByOwnerName: string;
  createdAt: string;
}

export interface InvoiceCreditNoteDto {
  id: number;
  creditNoteNumber: string;
  invoiceId: number;
  creditAmount: string;
  excessCashResolution:
    | "NONE"
    | "REFUNDED_IN_TX"
    | "ENTRY_REVERSED_IN_TX"
    | "PENDING_CUSTOMER_REFUND";
  reason: string;
  authorizedByOwnerId: string;
  authorizedByOwnerName: string;
  createdAt: string;
}

export interface InvoiceDetailDto extends InvoiceSummaryDto {
  items: InvoiceItemDto[];
  payments: InvoicePaymentDto[];
  adjustments?: InvoicePaymentAdjustmentDto[];
  creditNotes?: InvoiceCreditNoteDto[];
  refundDueToCustomer?: string;
  replacedFromInvoiceId?: number | null;
  replacedFromInvoiceNumber?: string | null;
  replacedByInvoiceId?: number | null;
  replacedByInvoiceNumber?: string | null;
}

export interface CancelInvoiceInput {
  reason: string;
  excessCashResolution?: "NONE" | "PENDING_CUSTOMER_REFUND";
  idempotencyKey: string;
}

export interface CreateInvoiceItemInput {
  materialId: number;
  quantity: string | number;
  pricingUnit?: "FT3" | "LOAD";
  vehicleCategory?: VehicleCategory;
}

export interface CreateInvoiceInput {
  customerId?: number;
  customer?: {
    name: string;
    phone: string;
    location: string;
    notes?: string | null;
  };
  vehicleCategory?: VehicleCategory;
  items: CreateInvoiceItemInput[];
  hasTransport: boolean;
  transportFee: string | number;
  initialPaymentAmount?: string | number;
  initialCashTendered?: string | number;
  initialPaymentNotes?: string | null;
  remarks?: string | null;
  invoiceRemarks?: string | null;
  idempotencyKey: string;
}
