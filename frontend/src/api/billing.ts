import { apiRequest } from "./client.ts";
import type {
  CreateCustomerInput,
  CreateInvoiceRequest,
  CustomerDetail,
  CustomerDirectoryResponse,
  CustomerRecord,
  InvoiceDetail,
  InvoicePaymentRecord,
  InvoiceSummary,
  MaterialCatalogItem,
  OwnerOverviewMetrics,
  RecordPaymentRequest,
  UpdateCustomerInput,
} from "../types/billing.ts";

export async function fetchMaterials(
  includeInactive = false
): Promise<MaterialCatalogItem[]> {
  const qs = includeInactive ? "?includeInactive=true" : "";
  const data = await apiRequest<{ materials: MaterialCatalogItem[] }>(
    `/api/materials${qs}`,
    { method: "GET" }
  );
  return data.materials;
}

export async function searchCustomers(query = ""): Promise<CustomerRecord[]> {
  const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
  const data = await apiRequest<{ customers: CustomerRecord[] }>(
    `/api/customers${qs}`,
    { method: "GET" }
  );
  return data.customers;
}

export async function createCustomerRequest(
  input: CreateCustomerInput
): Promise<CustomerRecord> {
  const data = await apiRequest<{ customer: CustomerRecord }>("/api/customers", {
    method: "POST",
    body: input,
  });
  return data.customer;
}

export async function fetchCustomerDirectory(params?: {
  q?: string;
  hasBalance?: boolean;
  page?: number;
  limit?: number;
}): Promise<CustomerDirectoryResponse> {
  const searchParams = new URLSearchParams();
  if (params?.q?.trim()) {
    searchParams.set("q", params.q.trim());
  }
  if (params?.hasBalance) {
    searchParams.set("hasBalance", "true");
  }
  if (params?.page) {
    searchParams.set("page", String(params.page));
  }
  if (params?.limit) {
    searchParams.set("limit", String(params.limit));
  }
  const qs = searchParams.toString() ? `?${searchParams.toString()}` : "";
  const data = await apiRequest<CustomerDirectoryResponse>(
    `/api/customers/directory${qs}`,
    { method: "GET" }
  );
  return data;
}

export async function fetchCustomerDetail(id: number): Promise<CustomerDetail> {
  const data = await apiRequest<CustomerDetail>(`/api/customers/${id}`, {
    method: "GET",
  });
  return data;
}

export async function updateCustomerRequest(
  id: number,
  input: UpdateCustomerInput
): Promise<CustomerRecord> {
  const data = await apiRequest<{ customer: CustomerRecord }>(
    `/api/customers/${id}`,
    {
      method: "PUT",
      body: input,
    }
  );
  return data.customer;
}

export async function fetchInvoices(filters?: {
  q?: string;
  status?: string;
  limit?: number;
}): Promise<InvoiceSummary[]> {
  const params = new URLSearchParams();
  if (filters?.q?.trim()) {
    params.set("q", filters.q.trim());
  }
  if (filters?.status?.trim()) {
    params.set("status", filters.status.trim());
  }
  if (filters?.limit) {
    params.set("limit", String(filters.limit));
  }
  const qs = params.toString() ? `?${params.toString()}` : "";
  const data = await apiRequest<{ invoices: InvoiceSummary[] }>(
    `/api/invoices${qs}`,
    { method: "GET" }
  );
  return data.invoices;
}

export async function fetchInvoiceDetail(id: number): Promise<InvoiceDetail> {
  const data = await apiRequest<{ invoice: InvoiceDetail }>(
    `/api/invoices/${id}`,
    { method: "GET" }
  );
  return data.invoice;
}

export async function issueInvoiceRequest(
  payload: CreateInvoiceRequest
): Promise<{ invoice: InvoiceDetail; replayed: boolean }> {
  return apiRequest<{ invoice: InvoiceDetail; replayed: boolean }>(
    "/api/invoices",
    {
      method: "POST",
      body: payload,
    }
  );
}

export async function recordCashPaymentRequest(
  payload: RecordPaymentRequest
): Promise<{
  payment: InvoicePaymentRecord;
  invoice: InvoiceDetail;
  replayed: boolean;
}> {
  return apiRequest<{
    payment: InvoicePaymentRecord;
    invoice: InvoiceDetail;
    replayed: boolean;
  }>("/api/payments", {
    method: "POST",
    body: payload,
  });
}

export async function fetchOwnerOverview(): Promise<OwnerOverviewMetrics> {
  const data = await apiRequest<{ overview: OwnerOverviewMetrics }>(
    "/api/reports/overview",
    { method: "GET" }
  );
  return data.overview;
}

export async function fetchOutstandingInvoicesForCollection(
  params: import("../types/billing.ts").OutstandingInvoicesQueryParams = {},
  signal?: AbortSignal
): Promise<import("../types/billing.ts").OutstandingInvoicesResult> {
  const qs = new URLSearchParams();
  if (params.search?.trim()) qs.set("search", params.search.trim());
  if (params.status) qs.set("status", params.status);
  if (params.customerId !== undefined) qs.set("customerId", String(params.customerId));
  if (params.dateFrom?.trim()) qs.set("dateFrom", params.dateFrom.trim());
  if (params.dateTo?.trim()) qs.set("dateTo", params.dateTo.trim());
  if (params.sort) qs.set("sort", params.sort);
  if (params.page !== undefined) qs.set("page", String(params.page));
  if (params.pageSize !== undefined) qs.set("pageSize", String(params.pageSize));
  const query = qs.toString();
  const data = await apiRequest<{
    outstanding: import("../types/billing.ts").OutstandingInvoicesResult;
  }>(`/api/invoices/outstanding${query ? `?${query}` : ""}`, {
    method: "GET",
    signal,
  });
  return data.outstanding;
}

export async function fetchPaymentReceipt(
  paymentId: number,
  signal?: AbortSignal
): Promise<import("../types/billing.ts").PaymentReceiptDto> {
  const data = await apiRequest<{
    receipt: import("../types/billing.ts").PaymentReceiptDto;
  }>(`/api/payments/${paymentId}/receipt`, {
    method: "GET",
    signal,
  });
  return data.receipt;
}

export async function fetchCustomerStatement(
  customerId: number,
  params: import("../types/billing.ts").CustomerStatementQueryParams = {},
  signal?: AbortSignal
): Promise<import("../types/billing.ts").CustomerStatementResult> {
  const qs = new URLSearchParams();
  if (params.preset) qs.set("preset", params.preset);
  if (params.date?.trim()) qs.set("date", params.date.trim());
  if (params.dateFrom?.trim()) qs.set("dateFrom", params.dateFrom.trim());
  if (params.dateTo?.trim()) qs.set("dateTo", params.dateTo.trim());
  if (params.page !== undefined) qs.set("page", String(params.page));
  if (params.pageSize !== undefined) qs.set("pageSize", String(params.pageSize));
  const query = qs.toString();
  const data = await apiRequest<{
    statement: import("../types/billing.ts").CustomerStatementResult;
  }>(`/api/customers/${customerId}/statement${query ? `?${query}` : ""}`, {
    method: "GET",
    signal,
  });
  return data.statement;
}

export type PaymentRecoveryStatusResponse =
  | { status: "UNRESOLVED" }
  | {
      status: "COMMITTED";
      payment: InvoicePaymentRecord;
      invoice: InvoiceDetail;
    };

export async function checkPaymentIdempotencyStatus(
  idempotencyKey: string,
  invoiceId: number,
  signal?: AbortSignal
): Promise<PaymentRecoveryStatusResponse> {
  return apiRequest<PaymentRecoveryStatusResponse>(
    `/api/payments/idempotency/${encodeURIComponent(idempotencyKey)}?invoiceId=${invoiceId}`,
    {
      method: "GET",
      signal,
    }
  );
}

export async function previewPaymentIntent(
  input: import("../types/billing.ts").PreviewPaymentIntentRequest,
  signal?: AbortSignal
): Promise<import("../types/billing.ts").AllocationPreviewResult> {
  return apiRequest<import("../types/billing.ts").AllocationPreviewResult>(
    "/api/payment-intents/preview",
    {
      method: "POST",
      body: input,
      signal,
    }
  );
}

export async function createOrRecoverPaymentIntent(
  input: import("../types/billing.ts").CreatePaymentIntentRequest,
  signal?: AbortSignal
): Promise<{
  intent: import("../types/billing.ts").PaymentIntentDto;
  recovered: boolean;
}> {
  return apiRequest<{
    intent: import("../types/billing.ts").PaymentIntentDto;
    recovered: boolean;
  }>("/api/payment-intents", {
    method: "POST",
    body: input,
    signal,
  });
}

export async function updatePaymentIntent(
  intentId: string,
  input: import("../types/billing.ts").UpdatePaymentIntentRequest,
  signal?: AbortSignal
): Promise<{
  intent: import("../types/billing.ts").PaymentIntentDto;
  otherCashierReadyWarning: import("../types/billing.ts").OtherCashierReadyWarning;
}> {
  return apiRequest<{
    intent: import("../types/billing.ts").PaymentIntentDto;
    otherCashierReadyWarning: import("../types/billing.ts").OtherCashierReadyWarning;
  }>(`/api/payment-intents/${encodeURIComponent(intentId)}`, {
    method: "PATCH",
    body: input,
    signal,
  });
}

export async function submitPaymentIntent(
  intentId: string,
  input: import("../types/billing.ts").SubmitPaymentIntentRequest,
  signal?: AbortSignal
): Promise<{
  replayed: boolean;
  intent: import("../types/billing.ts").PaymentIntentDto;
  receipt: import("../types/billing.ts").CombinedCollectionReceiptDto | null;
  pendingBankVerification?: boolean;
}> {
  return apiRequest<{
    replayed: boolean;
    intent: import("../types/billing.ts").PaymentIntentDto;
    receipt: import("../types/billing.ts").CombinedCollectionReceiptDto | null;
    pendingBankVerification?: boolean;
  }>(`/api/payment-intents/${encodeURIComponent(intentId)}/submit`, {
    method: "POST",
    body: input,
    signal,
  });
}

export async function supersedePaymentIntent(
  intentId: string,
  input: import("../types/billing.ts").SupersedePaymentIntentRequest,
  signal?: AbortSignal
): Promise<{
  cancelledIntent: import("../types/billing.ts").PaymentIntentDto;
  replacementIntent: import("../types/billing.ts").PaymentIntentDto;
}> {
  return apiRequest<{
    cancelledIntent: import("../types/billing.ts").PaymentIntentDto;
    replacementIntent: import("../types/billing.ts").PaymentIntentDto;
  }>(`/api/payment-intents/${encodeURIComponent(intentId)}/supersede`, {
    method: "POST",
    body: input,
    signal,
  });
}

export async function cancelPaymentIntent(
  intentId: string,
  input: import("../types/billing.ts").CancelPaymentIntentRequest,
  signal?: AbortSignal
): Promise<import("../types/billing.ts").PaymentIntentDto> {
  return apiRequest<import("../types/billing.ts").PaymentIntentDto>(
    `/api/payment-intents/${encodeURIComponent(intentId)}/cancel`,
    {
      method: "POST",
      body: input,
      signal,
    }
  );
}

export async function fetchPaymentIntentById(
  intentId: string,
  signal?: AbortSignal
): Promise<import("../types/billing.ts").PaymentIntentDto> {
  return apiRequest<import("../types/billing.ts").PaymentIntentDto>(
    `/api/payment-intents/${encodeURIComponent(intentId)}`,
    {
      method: "GET",
      signal,
    }
  );
}

export async function fetchUnresolvedPaymentIntents(
  customerId?: number,
  signal?: AbortSignal
): Promise<import("../types/billing.ts").UnresolvedIntentsResponseDto> {
  const qs =
    customerId !== undefined ? `?customerId=${encodeURIComponent(String(customerId))}` : "";
  return apiRequest<import("../types/billing.ts").UnresolvedIntentsResponseDto>(
    `/api/payment-intents/unresolved${qs}`,
    {
      method: "GET",
      signal,
    }
  );
}

export async function fetchRecentCommittedPaymentIntents(
  customerId?: number,
  signal?: AbortSignal
): Promise<import("../types/billing.ts").PaymentIntentDto[]> {
  const qs =
    customerId !== undefined ? `?customerId=${encodeURIComponent(String(customerId))}` : "";
  return apiRequest<import("../types/billing.ts").PaymentIntentDto[]>(
    `/api/payment-intents/recent-committed${qs}`,
    {
      method: "GET",
      signal,
    }
  );
}

export async function fetchCombinedCollectionReceipt(
  collectionBatchId: number,
  signal?: AbortSignal
): Promise<import("../types/billing.ts").CombinedCollectionReceiptDto> {
  return apiRequest<import("../types/billing.ts").CombinedCollectionReceiptDto>(
    `/api/collections/${collectionBatchId}/receipt`,
    {
      method: "GET",
      signal,
    }
  );
}

export async function createOrRecoverInvoiceIntent(
  input: Record<string, unknown>
): Promise<{
  intent: import("../types/billing.ts").InvoiceIssuanceIntentDto;
  recovered: boolean;
}> {
  return apiRequest<{
    intent: import("../types/billing.ts").InvoiceIssuanceIntentDto;
    recovered: boolean;
  }>("/api/invoice-intents", {
    method: "POST",
    body: input,
  });
}

export async function updateInvoiceIntent(
  intentId: string,
  input: Record<string, unknown>
): Promise<import("../types/billing.ts").InvoiceIssuanceIntentDto> {
  return apiRequest<import("../types/billing.ts").InvoiceIssuanceIntentDto>(
    `/api/invoice-intents/${encodeURIComponent(intentId)}`,
    {
      method: "PATCH",
      body: input,
    }
  );
}

export async function submitInvoiceIntent(
  intentId: string,
  input: {
    requestHash: string;
    cashReceiverUserId?: string;
    receiverConfirmationReason?: string;
  }
): Promise<{
  replayed: boolean;
  intent: import("../types/billing.ts").InvoiceIssuanceIntentDto;
  invoice: import("../types/billing.ts").InvoiceDetail;
  pendingBankIntentId?: string;
}> {
  return apiRequest<{
    replayed: boolean;
    intent: import("../types/billing.ts").InvoiceIssuanceIntentDto;
    invoice: import("../types/billing.ts").InvoiceDetail;
    pendingBankIntentId?: string;
  }>(`/api/invoice-intents/${encodeURIComponent(intentId)}/submit`, {
    method: "POST",
    body: input,
  });
}

export async function fetchInvoiceIntentById(
  intentId: string,
  signal?: AbortSignal
): Promise<import("../types/billing.ts").InvoiceIssuanceIntentDto> {
  return apiRequest<import("../types/billing.ts").InvoiceIssuanceIntentDto>(
    `/api/invoice-intents/${encodeURIComponent(intentId)}`,
    {
      method: "GET",
      signal,
    }
  );
}

export async function fetchUnresolvedInvoiceIntents(
  signal?: AbortSignal
): Promise<import("../types/billing.ts").InvoiceIssuanceIntentDto[]> {
  return apiRequest<import("../types/billing.ts").InvoiceIssuanceIntentDto[]>(
    "/api/invoice-intents/unresolved",
    {
      method: "GET",
      signal,
    }
  );
}

export async function fetchRecentCommittedInvoiceIntents(
  signal?: AbortSignal
): Promise<import("../types/billing.ts").InvoiceIssuanceIntentDto[]> {
  return apiRequest<import("../types/billing.ts").InvoiceIssuanceIntentDto[]>(
    "/api/invoice-intents/recent-committed",
    {
      method: "GET",
      signal,
    }
  );
}

export async function cancelInvoiceIntent(
  intentId: string,
  input: {
    reason: string;
    cashReconciliationDecision?: import("../types/billing.ts").CashReconciliationDecision;
  }
): Promise<import("../types/billing.ts").InvoiceIssuanceIntentDto> {
  return apiRequest<import("../types/billing.ts").InvoiceIssuanceIntentDto>(
    `/api/invoice-intents/${encodeURIComponent(intentId)}/cancel`,
    {
      method: "POST",
      body: input,
    }
  );
}

export async function cancelInvoiceRequest(
  invoiceId: number,
  body: {
    reason: string;
    excessCashResolution?: "NONE" | "PENDING_CUSTOMER_REFUND";
    idempotencyKey: string;
  }
): Promise<{
  creditNote: import("../types/billing.ts").InvoiceCreditNoteRecord;
  invoice: InvoiceDetail;
  replayed: boolean;
}> {
  return apiRequest<{
    creditNote: import("../types/billing.ts").InvoiceCreditNoteRecord;
    invoice: InvoiceDetail;
    replayed: boolean;
  }>(`/api/invoices/${invoiceId}/cancel`, {
    method: "POST",
    body,
  });
}

