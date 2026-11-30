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

