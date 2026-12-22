export type VehicleCategory = "TRACTOR" | "TIPPER";

export type InvoiceHeaderVehicleCategory = VehicleCategory | "MIXED";

export type MaterialPricingType = "VARIABLE" | "FIXED";

export type PricingUnit = "FT3" | "LOAD";

export interface MaterialVehiclePriceDto {
  vehicleCategory: VehicleCategory;
  pricingUnit?: PricingUnit;
  pricePerFt3: string | null;
  pricePerLoad?: string | null;
  version: number;
  updatedAt: string;
}

export interface MaterialCatalogItem {
  id: number;
  code: string;
  name: string;
  unit: string;
  pricingUnit?: PricingUnit;
  currentUnitPrice: string;
  isActive: boolean;
  pricingType?: MaterialPricingType;
  fixedPriceInitialized?: boolean;
  fixedPriceInitializedByUserId?: string | null;
  fixedPriceInitializedAt?: string | null;
  version?: number;
  updatedAt?: string;
  vehiclePrices?: Record<VehicleCategory, MaterialVehiclePriceDto | null>;
  tractorPricePerFt3?: string | null;
  tipperPricePerFt3?: string | null;
  tractorPricePerLoad?: string | null;
  tipperPricePerLoad?: string | null;
}

export interface CustomerRecord {
  id: number;
  name: string;
  phone: string;
  location: string;
  notes: string | null;
  createdAt: string;
  outstandingBalance?: string;
}

export interface CustomerDirectoryItem {
  id: number;
  name: string;
  phone: string;
  location: string;
  notes: string | null;
  createdAt: string;
  activeInvoiceCount: number;
  cancelledInvoiceCount: number;
  totalBilled: string;
  totalPaid: string;
  outstandingBalance: string;
  totalRefundDue: string;
  lastInvoiceAt: string | null;
}

export interface CustomerDirectorySummary {
  totalCustomers: number;
  totalReceivables: string;
  customersWithBalanceCount: number;
}

export interface CustomerDirectoryResponse {
  customers: CustomerDirectoryItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  summary: CustomerDirectorySummary;
}

export interface CustomerInvoiceSummary {
  id: number;
  invoiceNumber: string;
  issuedAt: string;
  businessDate: string;
  vehicleCategory: InvoiceHeaderVehicleCategory | null;
  unitSnapshot: string | null;
  hasTransport: boolean;
  transportFee: string;
  subtotal: string;
  grandTotal: string;
  effectiveGrandTotal: string;
  paidAmount: string;
  balanceDue: string;
  paymentStatus: InvoicePaymentStatus;
  invoiceStatus: "ISSUED" | "CANCELLED";
}

export interface CustomerDetail {
  customer: CustomerDirectoryItem;
  invoices: CustomerInvoiceSummary[];
}

export interface CreateCustomerInput {
  name: string;
  phone: string;
  location: string;
  notes?: string | null;
}

export interface UpdateCustomerInput {
  name: string;
  phone: string;
  location: string;
  notes?: string | null;
}

export type InvoicePaymentStatus =
  | "UNPAID"
  | "PARTIALLY_PAID"
  | "PAID"
  | "CANCELLED"
  | "REFUND_DUE";

export interface InvoiceItemRecord {
  id: number;
  materialId: number;
  materialName: string;
  quantity: string;
  unitPrice: string;
  lineTotal: string;
  unitSnapshot?: string;
  vehicleCategorySnapshot?: VehicleCategory | null;
}

export interface InvoicePaymentRecord {
  id: number;
  receiptNumber: string;
  invoiceId: number;
  cashierUserId: string;
  cashierName: string;
  amount: string;
  cashTendered?: string | null;
  changeReturned?: string | null;
  paymentMethod: "CASH";
  notes: string | null;
  createdAt: string;
}

export interface InvoiceSummary {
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
  paymentStatus: InvoicePaymentStatus;
  invoiceStatus: "ISSUED" | "CANCELLED";
  issuedByUserId: string;
  issuedByName: string;
  issuedAt: string;
  businessDate: string;
  vehicleCategory?: InvoiceHeaderVehicleCategory | null;
  unitSnapshot?: string;
  remarks?: string | null;
}

export interface InvoicePaymentAdjustmentRecord {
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

export interface InvoiceCreditNoteRecord {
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

export interface InvoiceDetail extends InvoiceSummary {
  items: InvoiceItemRecord[];
  payments: InvoicePaymentRecord[];
  adjustments?: InvoicePaymentAdjustmentRecord[];
  creditNotes?: InvoiceCreditNoteRecord[];
  refundDueToCustomer?: string;
  replacedFromInvoiceId?: number | null;
  replacedFromInvoiceNumber?: string | null;
  replacedByInvoiceId?: number | null;
  replacedByInvoiceNumber?: string | null;
}

export interface OwnerOverviewMetrics {
  businessDate: string;
  todayInvoiceCount: number;
  todayBilledTotal: string;
  todayCashCollected: string;
  todayReceiptCount: number;
  totalOutstandingBalance: string;
  openInvoicesCount: number;
  totalIssuedInvoicesCount: number;
}

export interface CreateInvoiceRequest {
  customerId?: number;
  customer?: {
    name: string;
    phone: string;
    location: string;
    notes?: string | null;
  };
  vehicleCategory?: VehicleCategory;
  items: Array<{
    materialId: number;
    quantity: string;
    pricingUnit?: PricingUnit;
    vehicleCategory?: VehicleCategory;
  }>;
  hasTransport: boolean;
  transportFee: string;
  initialPaymentAmount?: string;
  initialCashTendered?: string;
  initialPaymentNotes?: string | null;
  remarks?: string | null;
  idempotencyKey: string;
}

export interface RecordPaymentRequest {
  invoiceId: number;
  amount: string;
  cashTendered?: string;
  idempotencyKey: string;
  notes?: string | null;
}

export interface OutstandingInvoicesQueryParams {
  search?: string;
  status?: "ALL" | "UNPAID" | "PARTIAL";
  customerId?: number;
  dateFrom?: string;
  dateTo?: string;
  sort?: "oldest_first" | "recent_first";
  page?: number;
  pageSize?: number;
}

export interface OutstandingInvoiceCollectionRow {
  invoiceId: number;
  invoiceNumber: string;
  issuedAt: string;
  businessDate: string;
  ageDays: number;
  customerId: number;
  customerName: string;
  customerPhone: string;
  customerLocation: string;
  originalGrandTotal: string;
  totalCredited: string;
  effectiveGrandTotal: string;
  grossRecordedReceipts: string;
  totalEntryReversals: string;
  totalCashRefunded: string;
  effectivePaid: string;
  balanceDue: string;
  paymentStatus: "UNPAID" | "PARTIAL";
  hasAdjustmentsOrCredits: boolean;
}

export interface OutstandingInvoicesResult {
  filters: {
    search: string | null;
    status: "ALL" | "UNPAID" | "PARTIAL";
    customerId: number | null;
    dateFrom: string | null;
    dateTo: string | null;
    sort: "oldest_first" | "recent_first";
  };
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
  filteredOutstandingTotal: string;
  rows: OutstandingInvoiceCollectionRow[];
}

export interface PaymentReceiptAdjustmentDto {
  id: number;
  adjustmentNumber: string;
  adjustmentType: "ENTRY_REVERSAL" | "CASH_REFUND";
  adjustmentAmount: string;
  reason: string;
  createdAt: string;
}

export interface PaymentReceiptDto {
  paymentId: number;
  receiptNumber: string;
  paidAt: string;
  paymentMethod: "CASH";
  amountReceived: string;
  cashTendered: string | null;
  changeReturned: string | null;
  notes: string | null;
  receivedByUserId: string;
  receivedByName: string;
  invoiceId: number;
  invoiceNumber: string;
  invoiceIssuedAt: string;
  invoiceStatus: "ISSUED" | "CANCELLED";
  customerId: number;
  customerName: string;
  customerPhone: string;
  originalInvoiceTotal: string;
  effectiveInvoiceLiability: string;
  currentInvoiceBalanceDue: string;
  snapshotAvailable: boolean;
  previousBalanceSnapshot: string | null;
  resultingBalanceSnapshot: string | null;
  effectiveInvoiceLiabilitySnapshot: string | null;
  receivedByNameIsSnapshot: boolean;
  snapshotVersion: number | null;
  collectionBatch?: {
    id: number;
    collectionNumber: string;
    cashTendered: string | null;
    changeReturned: string | null;
  } | null;
  legacyNotice: string | null;
  adjustmentStatus:
    | "UNADJUSTED"
    | "PARTIALLY_ADJUSTED"
    | "REVERSED"
    | "REFUNDED";
  totalAdjustedAmount: string;
  adjustments: PaymentReceiptAdjustmentDto[];
}

export type CustomerStatementEventType =
  | "INVOICE"
  | "PAYMENT"
  | "CREDIT_NOTE"
  | "ENTRY_REVERSAL"
  | "CASH_REFUND";

export interface CustomerStatementRow {
  eventId: string;
  eventType: CustomerStatementEventType;
  eventAt: string;
  referenceNumber: string;
  description: string;
  debit: string;
  credit: string;
  signedDelta: string;
  runningBalance: string;
  invoiceId: number;
  invoiceNumber: string;
  paymentId: number | null;
  paymentReceiptNumber: string | null;
}

export interface CustomerStatementQueryParams {
  preset?: "all_time" | "today" | "this_month" | "specific_date" | "custom";
  date?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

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

export interface PaymentIntentDto {
  id: string;
  clientIntentKey: string;
  customerId: number;
  createdByUserId: string;
  allocationMode: AllocationMode;
  paymentAmount: string;
  cashTendered: string | null;
  plannedAllocations: PlannedAllocationItem[];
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
  paymentMethod?: "CASH" | "BANK_DEPOSIT" | "BANK_TRANSFER";
  externalReference?: string | null;
  bankVerificationStatus?: "PENDING_BANK_VERIFICATION" | "VERIFIED" | "REJECTED" | null;
  actualPaymentDate?: string | null;
  paymentDateEntryMode?: "SAME_DAY" | "LATE_ENTRY";
  lateEntryReasonCode?: string | null;
  lateEntryReasonNote?: string | null;
  designatedReceiverStatus?: string | null;
  designatedReceiverUserId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OtherCashierReadyWarning {
  hasOtherCashierReadyIntent: boolean;
  count: number;
  oldestReadyAt: string | null;
}

export interface UnresolvedIntentsResponseDto {
  intents: PaymentIntentDto[];
  otherCashierReadyWarning: OtherCashierReadyWarning;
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
  paymentMethod: "CASH" | "BANK_DEPOSIT" | "BANK_TRANSFER";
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

export interface PreviewPaymentIntentRequest {
  customerId: number;
  allocationMode: AllocationMode;
  paymentAmount: string;
  cashTendered?: string | null;
  manualAllocations?: Array<{ invoiceId: number; amount: string }>;
  singleInvoiceId?: number;
}

export interface CreatePaymentIntentRequest extends PreviewPaymentIntentRequest {
  clientIntentKey: string;
  paymentMethod?: "CASH" | "BANK_DEPOSIT" | "BANK_TRANSFER";
  externalReference?: string | null;
  paymentDateEntryMode?: "SAME_DAY" | "LATE_ENTRY";
  actualPaymentDate?: string | null;
  lateEntryReasonCode?: string | null;
  lateEntryReasonNote?: string | null;
  designatedReceiverStatus?: string;
  designatedReceiverUserId?: string | null;
}

export interface UpdatePaymentIntentRequest {
  expectedRevision: number;
  allocationMode?: AllocationMode;
  paymentAmount?: string;
  cashTendered?: string | null;
  manualAllocations?: Array<{ invoiceId: number; amount: string }>;
  singleInvoiceId?: number;
  confirmReady?: boolean;
  acknowledgeConcurrentReadyIntent?: boolean;
  paymentMethod?: "CASH" | "BANK_DEPOSIT" | "BANK_TRANSFER";
  externalReference?: string | null;
  paymentDateEntryMode?: "SAME_DAY" | "LATE_ENTRY";
  actualPaymentDate?: string | null;
  lateEntryReasonCode?: string | null;
  lateEntryReasonNote?: string | null;
  designatedReceiverStatus?: string;
  designatedReceiverUserId?: string | null;
}

export interface SubmitPaymentIntentRequest {
  requestHash: string;
  notes?: string | null;
  cashReceiverUserId?: string;
  receiverConfirmationReason?: string;
}

export interface InvoiceIssuanceIntentItemDto {
  materialId: number;
  materialCode: string;
  materialName: string;
  vehicleCategory: VehicleCategory;
  pricingUnit: PricingUnit;
  quantity: string;
  unitPrice: string;
  lineTotal: string;
  materialVersion: number;
  rateVersion: number;
}

export interface InvoiceIssuanceIntentDto {
  id: string;
  clientIntentKey: string;
  customerId: number | null;
  newCustomerPayload?: {
    name: string;
    phone: string;
    location: string;
    notes?: string | null;
  } | null;
  createdByUserId: string;
  initialRequestHash: string;
  requestHash: string;
  issuancePayload?: {
    items: InvoiceIssuanceIntentItemDto[];
    hasTransport: boolean;
    transportFee: string;
    remarks: string | null;
  } | null;
  grandTotal: string;
  initialPaymentAmount: string;
  initialCashTendered: string | null;
  initialPaymentNotes: string | null;
  revision: number;
  status: IntentStatus;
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
  replacesInvoiceId?: number | null;
  saleDateEntryMode?: "SAME_DAY" | "LATE_ENTRY";
  actualSaleDate?: string | null;
  saleLateEntryReasonCode?: string | null;
  saleLateEntryReasonNote?: string | null;
  initialPaymentDateEntryMode?: "SAME_DAY" | "LATE_ENTRY";
  initialPaymentDate?: string | null;
  initialPaymentMethod?: "CASH" | "BANK_DEPOSIT" | "BANK_TRANSFER";
  initialPaymentReference?: string | null;
  initialPaymentLateReasonCode?: string | null;
  initialPaymentLateReasonNote?: string | null;
  designatedReceiverStatus?: string | null;
  designatedReceiverUserId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CancelPaymentIntentRequest {
  reason: string;
  cashReconciliationDecision?: CashReconciliationDecision;
}

export interface SupersedePaymentIntentRequest {
  clientIntentKey: string;
  allocationMode?: AllocationMode;
  manualAllocations?: Array<{ invoiceId: number; amount: string }>;
  singleInvoiceId?: number;
  confirmReady?: boolean;
}

export interface CustomerStatementResult {
  customer: {
    id: number;
    name: string;
    phone: string;
    location: string;
  };
  period: {
    preset: string;
    isAllTime: boolean;
    dateFrom: string | null;
    dateTo: string | null;
    asOfDate: string;
    timezone: string;
  };
  historicalReconstructionAvailable: boolean;
  unavailableReason: string | null;
  summary: {
    openingBalance: string;
    periodInvoiceDebits: string;
    periodPaymentCredits: string;
    periodCreditNotes: string;
    periodReversalsAndRefunds: string;
    closingSignedBalance: string;
    currentCollectibleOutstanding: string;
    currentRefundLiability: string;
  };
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
  rows: CustomerStatementRow[];
}

