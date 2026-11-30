export interface CustomerDto {
  id: number;
  name: string;
  phone: string;
  location: string;
  notes: string | null;
  createdAt: string;
  outstandingBalance?: string;
}

export interface CustomerRow {
  id: string | number;
  name: string;
  phone: string;
  location: string;
  notes: string | null;
  created_at: Date;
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

export interface CustomerBalanceRow {
  id: string | number;
  name: string;
  phone: string;
  location: string;
  notes: string | null;
  created_at: Date;
  active_invoice_count: string | number;
  cancelled_invoice_count: string | number;
  total_billed: string;
  total_paid: string;
  outstanding_balance: string;
  total_refund_due: string;
  last_invoice_at: Date | null;
}

export interface CustomerDirectoryItemDto {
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

export interface CustomerDirectoryFilter {
  q?: string;
  hasBalance?: boolean;
  page: number;
  limit: number;
}

export interface CustomerDirectorySummaryDto {
  totalCustomers: number;
  totalReceivables: string;
  customersWithBalanceCount: number;
}

export interface CustomerDirectoryResult {
  customers: CustomerDirectoryItemDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  summary: CustomerDirectorySummaryDto;
}

export interface CustomerInvoiceRow {
  invoice_id: string | number;
  invoice_number: string;
  issued_at: Date;
  business_date: Date | string;
  vehicle_category: string | null;
  unit_snapshot: string | null;
  has_transport: boolean;
  transport_fee: string;
  subtotal: string;
  original_grand_total: string;
  effective_grand_total: string;
  effective_paid: string;
  balance_due: string;
  payment_status: string;
  invoice_status: string;
}

export interface CustomerInvoiceSummaryDto {
  id: number;
  invoiceNumber: string;
  issuedAt: string;
  businessDate: string;
  vehicleCategory: string | null;
  unitSnapshot: string | null;
  hasTransport: boolean;
  transportFee: string;
  subtotal: string;
  grandTotal: string;
  effectiveGrandTotal: string;
  paidAmount: string;
  balanceDue: string;
  paymentStatus: string;
  invoiceStatus: string;
}

export interface CustomerDetailDto {
  customer: CustomerDirectoryItemDto;
  invoices: CustomerInvoiceSummaryDto[];
}
