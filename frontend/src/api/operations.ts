import { ApiError, apiRequest } from "./client.ts";
import type {
  InvoiceDetail,
  MaterialCatalogItem,
  VehicleCategory,
} from "../types/billing.ts";
import type {
  AdjustSalaryPaymentPayload,
  AttendanceRecord,
  CompensationHistoryRecord,
  CompensationProfileRecord,
  EmploymentStatus,
  FinancialReportSummary,
  GeneralExportType,
  MachineRecord,
  MachineWorkLogRecord,
  MaterialActivityRecord,
  MaterialPriceHistoryRecord,
  OperationalApprovalHistoryItem,
  OperationalApprovalStatus,
  OperationalExpenseRecord,
  OperationsReportSummary,
  PayArrangement,
  PayrollEntryRecord,
  PayrollPeriodRecord,
  PendingApprovalsPayload,
  ProductionLogRecord,
  ReportExportFormat,
  SalaryAdjustmentType,
  SalaryAuditHistoryRecord,
  SalaryPaymentAdjustmentRecord,
  SalaryPaymentRecord,
  UpdateApprovedSalaryPayload,
  UpdateManualSalaryPayload,
  WorkerAdvanceRecord,
  WorkerRecord,
} from "../types/operations.ts";

// --- Material Prices ---
export async function createMaterial(body: {
  name: string;
  code: string;
  tractorPricePerFt3: string;
  tipperPricePerFt3: string;
}): Promise<MaterialCatalogItem> {
  const data = await apiRequest<{ material: MaterialCatalogItem }>(
    "/api/materials",
    { method: "POST", body }
  );
  return data.material;
}

export async function updateMaterialPrice(
  materialId: number,
  body: {
    vehicleCategory?: VehicleCategory;
    pricingUnit?: "FT3" | "LOAD";
    newPrice?: string;
    newLoadPrice?: string;
    reason: string;
    expectedVersion: number;
    isActive?: boolean;
  }
): Promise<MaterialCatalogItem> {
  const data = await apiRequest<{ material: MaterialCatalogItem }>(
    `/api/materials/${materialId}/price`,
    { method: "PUT", body }
  );
  return data.material;
}

export interface FetchPriceHistoryParams {
  materialId?: number;
  vehicleCategory?: VehicleCategory | "ALL";
  userId?: string;
  cashierId?: string;
  dateFrom?: string;
  dateTo?: string;
}

export async function fetchMaterialPriceHistory(
  params?: FetchPriceHistoryParams | number
): Promise<MaterialPriceHistoryRecord[]> {
  const normParams: FetchPriceHistoryParams =
    typeof params === "number" ? { materialId: params } : (params ?? {});

  const searchParams = new URLSearchParams();
  if (normParams.materialId !== undefined) {
    searchParams.set("materialId", String(normParams.materialId));
  }
  if (normParams.vehicleCategory) {
    searchParams.set("vehicleCategory", normParams.vehicleCategory);
  }
  if (normParams.userId) {
    searchParams.set("userId", normParams.userId);
  }
  if (normParams.cashierId) {
    searchParams.set("cashierId", normParams.cashierId);
  }
  if (normParams.dateFrom) {
    searchParams.set("dateFrom", normParams.dateFrom);
  }
  if (normParams.dateTo) {
    searchParams.set("dateTo", normParams.dateTo);
  }

  const qs = searchParams.toString() ? `?${searchParams.toString()}` : "";
  const data = await apiRequest<{ history: any[] }>(
    `/api/materials/price-history${qs}`
  );
  const rows = Array.isArray(data?.history) ? data.history : [];
  return rows.map((r) => ({
    id: r.id,
    materialId: r.materialId,
    materialCode: r.materialCode,
    materialName: r.materialName,
    oldPrice: r.oldPrice,
    newPrice: r.newPrice,
    changedByUserId: r.changedByUserId,
    changedByUsername: r.changedByUsername,
    changedByName: r.changedByName ?? r.changedByOwnerName ?? "Staff",
    changedByRole: r.changedByRole ?? "STAFF",
    changedByOwnerId: r.changedByUserId,
    changedByOwnerName: r.changedByName,
    reason: r.reason,
    effectiveAt: r.createdAt ?? r.effectiveAt,
    vehicleCategory: r.vehicleCategory ?? r.vehicle_category ?? undefined,
    pricingUnit: r.pricingUnit ?? r.pricing_unit ?? undefined,
    oldVersion: r.oldVersion ?? r.old_version ?? null,
    newVersion: r.newVersion ?? r.new_version ?? undefined,
  }));
}

export async function updateMaterialStatus(
  materialId: number,
  body: {
    isActive: boolean;
    expectedVersion: number;
    reason?: string;
  }
): Promise<MaterialCatalogItem> {
  const data = await apiRequest<{ material: MaterialCatalogItem }>(
    `/api/materials/${materialId}/status`,
    { method: "PATCH", body }
  );
  return data.material;
}

export async function initializeFixedMaterialPrices(
  materialId: number,
  body: {
    tractorPricePerLoad: string;
    tipperPricePerLoad: string;
    reason: string;
    activate?: boolean;
    expectedMaterialVersion?: number;
    expectedTractorVersion?: number;
    expectedTipperVersion?: number;
  }
): Promise<MaterialCatalogItem> {
  const data = await apiRequest<{ material: MaterialCatalogItem }>(
    `/api/materials/${materialId}/initialize-fixed-price`,
    { method: "POST", body }
  );
  return data.material;
}

export interface FetchMaterialActivityParams {
  materialId?: number;
  action?: string;
  userId?: string;
  dateFrom?: string;
  dateTo?: string;
}

export async function fetchMaterialActivity(
  params?: FetchMaterialActivityParams
): Promise<MaterialActivityRecord[]> {
  const searchParams = new URLSearchParams();
  if (params?.materialId !== undefined) {
    searchParams.set("materialId", String(params.materialId));
  }
  if (params?.action) {
    searchParams.set("action", params.action);
  }
  if (params?.userId) {
    searchParams.set("userId", params.userId);
  }
  if (params?.dateFrom) {
    searchParams.set("dateFrom", params.dateFrom);
  }
  if (params?.dateTo) {
    searchParams.set("dateTo", params.dateTo);
  }

  const qs = searchParams.toString() ? `?${searchParams.toString()}` : "";
  const data = await apiRequest<{ activity: MaterialActivityRecord[] }>(
    `/api/materials/activity${qs}`
  );
  return Array.isArray(data?.activity) ? data.activity : [];
}

// --- Workers & Attendance ---
export async function fetchWorkers(
  includeInactive = true,
  filters?: { search?: string; status?: EmploymentStatus }
): Promise<WorkerRecord[]> {
  const sp = new URLSearchParams();
  sp.set("includeInactive", includeInactive ? "true" : "false");
  if (filters?.search?.trim()) sp.set("search", filters.search.trim());
  if (filters?.status) sp.set("status", filters.status);
  const data = await apiRequest<{ workers: WorkerRecord[] }>(
    `/api/workers?${sp.toString()}`
  );
  return data.workers;
}

export async function fetchWorkerHistory(
  workerId: number
): Promise<import("../types/operations.ts").WorkerHistoryRecord> {
  const data = await apiRequest<{
    history: import("../types/operations.ts").WorkerHistoryRecord;
  }>(`/api/workers/${workerId}/history`);
  return data.history;
}

export async function createWorker(body: {
  workerCode: string;
  fullName: string;
  phone?: string | null;
  designation: string;
  joinedDate?: string | null;
  employmentStatus?: EmploymentStatus;
  notes?: string | null;
}): Promise<WorkerRecord> {
  const data = await apiRequest<{ worker: WorkerRecord }>("/api/workers", {
    method: "POST",
    body,
  });
  return data.worker;
}

export async function updateWorker(
  id: number,
  body: {
    fullName: string;
    phone?: string | null;
    designation: string;
    joinedDate?: string | null;
    employmentStatus: EmploymentStatus;
    notes?: string | null;
  }
): Promise<WorkerRecord> {
  const data = await apiRequest<{ worker: WorkerRecord }>(`/api/workers/${id}`, {
    method: "PUT",
    body,
  });
  return data.worker;
}

export async function fetchAttendanceRecords(filters: {
  dateFrom?: string;
  dateTo?: string;
  workerId?: number;
  status?: OperationalApprovalStatus;
}): Promise<AttendanceRecord[]> {
  const params = new URLSearchParams();
  if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
  if (filters.dateTo) params.set("dateTo", filters.dateTo);
  if (filters.workerId) params.set("workerId", String(filters.workerId));
  if (filters.status) params.set("status", filters.status);
  const qs = params.toString();
  const data = await apiRequest<{ attendance: AttendanceRecord[] }>(
    `/api/attendance${qs ? `?${qs}` : ""}`
  );
  return data.attendance;
}

export async function createAttendanceDraft(body: {
  workDate: string;
  workerId: number;
  startTime: string;
  endTime: string;
  crossesMidnight: boolean;
  breakMinutes: number;
  overtimeHours: string;
  remarks?: string | null;
}): Promise<AttendanceRecord> {
  const data = await apiRequest<{ attendance: AttendanceRecord }>("/api/attendance", {
    method: "POST",
    body,
  });
  return data.attendance;
}

export async function updateAttendanceDraft(
  id: number,
  body: {
    workDate: string;
    workerId: number;
    startTime: string;
    endTime: string;
    crossesMidnight: boolean;
    breakMinutes: number;
    overtimeHours: string;
    remarks?: string | null;
    expectedVersion: number;
  }
): Promise<AttendanceRecord> {
  const data = await apiRequest<{ attendance: AttendanceRecord }>(
    `/api/attendance/${id}`,
    { method: "PUT", body }
  );
  return data.attendance;
}

export async function submitAttendanceDraft(
  id: number,
  expectedVersion: number
): Promise<AttendanceRecord> {
  const data = await apiRequest<{ attendance: AttendanceRecord }>(
    `/api/attendance/${id}/submit`,
    { method: "POST", body: { expectedVersion } }
  );
  return data.attendance;
}

export async function cancelAttendanceDraft(
  id: number,
  expectedVersion: number
): Promise<AttendanceRecord> {
  const data = await apiRequest<{ attendance: AttendanceRecord }>(
    `/api/attendance/${id}/cancel`,
    { method: "POST", body: { expectedVersion } }
  );
  return data.attendance;
}

export async function reviewAttendanceRecord(
  id: number,
  body: {
    decision: "APPROVED" | "RETURNED_FOR_CORRECTION";
    reason?: string | null;
    expectedVersion: number;
  }
): Promise<AttendanceRecord> {
  const data = await apiRequest<{ attendance: AttendanceRecord }>(
    `/api/attendance/${id}/review`,
    { method: "POST", body }
  );
  return data.attendance;
}

export async function correctAttendanceRecord(
  id: number,
  body: {
    correctionType: "VOID" | "REPLACEMENT";
    reason: string;
    idempotencyKey: string;
    replacement?: {
      workDate: string;
      workerId: number;
      startTime: string;
      endTime: string;
      crossesMidnight: boolean;
      breakMinutes: number;
      overtimeHours: string | number;
      remarks?: string | null;
    };
  }
): Promise<{
  correction: import("../types/operations.ts").OperationalRecordCorrectionRecord;
  originalAttendance: AttendanceRecord;
  replacementAttendance: AttendanceRecord | null;
  replayed: boolean;
}> {
  return apiRequest(`/api/attendance/${id}/correct`, {
    method: "POST",
    body,
  });
}

// --- Machines & Machine Work Logs ---
export async function fetchMachines(
  includeInactive = true,
  filters?: { search?: string; isActive?: boolean }
): Promise<MachineRecord[]> {
  const sp = new URLSearchParams();
  sp.set("includeInactive", includeInactive ? "true" : "false");
  if (filters?.search?.trim()) sp.set("search", filters.search.trim());
  if (filters?.isActive !== undefined) sp.set("isActive", String(filters.isActive));
  const data = await apiRequest<{ machines: MachineRecord[] }>(
    `/api/machines?${sp.toString()}`
  );
  return data.machines;
}

export async function createMachine(body: {
  machineCode: string;
  machineName: string;
  machineType: string;
  description?: string | null;
  isActive?: boolean;
}): Promise<MachineRecord> {
  const data = await apiRequest<{ machine: MachineRecord }>("/api/machines", {
    method: "POST",
    body,
  });
  return data.machine;
}

export async function updateMachine(
  id: number,
  body: {
    machineName: string;
    machineType: string;
    description?: string | null;
    isActive: boolean;
  }
): Promise<MachineRecord> {
  const data = await apiRequest<{ machine: MachineRecord }>(`/api/machines/${id}`, {
    method: "PUT",
    body,
  });
  return data.machine;
}

export async function fetchMachineLogs(filters: {
  dateFrom?: string;
  dateTo?: string;
  machineId?: number;
  status?: OperationalApprovalStatus;
}): Promise<MachineWorkLogRecord[]> {
  const params = new URLSearchParams();
  if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
  if (filters.dateTo) params.set("dateTo", filters.dateTo);
  if (filters.machineId) params.set("machineId", String(filters.machineId));
  if (filters.status) params.set("status", filters.status);
  const qs = params.toString();
  const data = await apiRequest<{ machineLogs: MachineWorkLogRecord[] }>(
    `/api/machine-logs${qs ? `?${qs}` : ""}`
  );
  return data.machineLogs;
}

export async function createMachineLogDraft(body: {
  workDate: string;
  machineId: number;
  operatorWorkerId?: number | null;
  startTime: string;
  endTime: string;
  crossesMidnight: boolean;
  downtimeMinutes: number;
  downtimeReason?: string | null;
  scheduledHours?: string | null;
  remarks?: string | null;
}): Promise<MachineWorkLogRecord> {
  const data = await apiRequest<{ machineLog: MachineWorkLogRecord }>(
    "/api/machine-logs",
    { method: "POST", body }
  );
  return data.machineLog;
}

export async function updateMachineLogDraft(
  id: number,
  body: {
    workDate: string;
    machineId: number;
    operatorWorkerId?: number | null;
    startTime: string;
    endTime: string;
    crossesMidnight: boolean;
    downtimeMinutes: number;
    downtimeReason?: string | null;
    scheduledHours?: string | null;
    remarks?: string | null;
    expectedVersion: number;
  }
): Promise<MachineWorkLogRecord> {
  const data = await apiRequest<{ machineLog: MachineWorkLogRecord }>(
    `/api/machine-logs/${id}`,
    { method: "PUT", body }
  );
  return data.machineLog;
}

export async function submitMachineLogDraft(
  id: number,
  expectedVersion: number
): Promise<MachineWorkLogRecord> {
  const data = await apiRequest<{ machineLog: MachineWorkLogRecord }>(
    `/api/machine-logs/${id}/submit`,
    { method: "POST", body: { expectedVersion } }
  );
  return data.machineLog;
}

export async function cancelMachineLogDraft(
  id: number,
  expectedVersion: number
): Promise<MachineWorkLogRecord> {
  const data = await apiRequest<{ machineLog: MachineWorkLogRecord }>(
    `/api/machine-logs/${id}/cancel`,
    { method: "POST", body: { expectedVersion } }
  );
  return data.machineLog;
}

export async function reviewMachineLogRecord(
  id: number,
  body: {
    decision: "APPROVED" | "RETURNED_FOR_CORRECTION";
    reason?: string | null;
    expectedVersion: number;
  }
): Promise<MachineWorkLogRecord> {
  const data = await apiRequest<{ machineLog: MachineWorkLogRecord }>(
    `/api/machine-logs/${id}/review`,
    { method: "POST", body }
  );
  return data.machineLog;
}

// --- Production Logs ---
export async function fetchProductionLogs(filters: {
  dateFrom?: string;
  dateTo?: string;
  materialId?: number;
  machineId?: number;
  status?: OperationalApprovalStatus;
}): Promise<ProductionLogRecord[]> {
  const params = new URLSearchParams();
  if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
  if (filters.dateTo) params.set("dateTo", filters.dateTo);
  if (filters.materialId) params.set("materialId", String(filters.materialId));
  if (filters.machineId) params.set("machineId", String(filters.machineId));
  if (filters.status) params.set("status", filters.status);
  const qs = params.toString();
  const data = await apiRequest<{ productionLogs: ProductionLogRecord[] }>(
    `/api/production${qs ? `?${qs}` : ""}`
  );
  return data.productionLogs;
}

export async function createProductionDraft(body: {
  productionDate: string;
  materialId: number;
  machineId?: number | null;
  operatorWorkerId?: number | null;
  shiftLabel?: string | null;
  quantityProduced: string;
  remarks?: string | null;
}): Promise<ProductionLogRecord> {
  const data = await apiRequest<{ productionLog: ProductionLogRecord }>(
    "/api/production",
    { method: "POST", body }
  );
  return data.productionLog;
}

export async function updateProductionDraft(
  id: number,
  body: {
    productionDate: string;
    materialId: number;
    machineId?: number | null;
    operatorWorkerId?: number | null;
    shiftLabel?: string | null;
    quantityProduced: string;
    remarks?: string | null;
    expectedVersion: number;
  }
): Promise<ProductionLogRecord> {
  const data = await apiRequest<{ productionLog: ProductionLogRecord }>(
    `/api/production/${id}`,
    { method: "PUT", body }
  );
  return data.productionLog;
}

export async function submitProductionDraft(
  id: number,
  expectedVersion: number
): Promise<ProductionLogRecord> {
  const data = await apiRequest<{ productionLog: ProductionLogRecord }>(
    `/api/production/${id}/submit`,
    { method: "POST", body: { expectedVersion } }
  );
  return data.productionLog;
}

export async function cancelProductionDraft(
  id: number,
  expectedVersion: number
): Promise<ProductionLogRecord> {
  const data = await apiRequest<{ productionLog: ProductionLogRecord }>(
    `/api/production/${id}/cancel`,
    { method: "POST", body: { expectedVersion } }
  );
  return data.productionLog;
}

export async function reviewProductionRecord(
  id: number,
  body: {
    decision: "APPROVED" | "RETURNED_FOR_CORRECTION";
    reason?: string | null;
    expectedVersion: number;
  }
): Promise<ProductionLogRecord> {
  const data = await apiRequest<{ productionLog: ProductionLogRecord }>(
    `/api/production/${id}/review`,
    { method: "POST", body }
  );
  return data.productionLog;
}

export async function correctMachineLogRecord(
  id: number,
  body: {
    correctionType: "VOID" | "REPLACEMENT";
    reason: string;
    idempotencyKey: string;
    replacement?: {
      workDate: string;
      machineId: number;
      operatorWorkerId?: number | null;
      startTime: string;
      endTime: string;
      crossesMidnight: boolean;
      downtimeMinutes: number;
      downtimeReason?: string | null;
      scheduledHours?: string | null;
      remarks?: string | null;
    };
  }
): Promise<{
  correction: import("../types/operations.ts").OperationalRecordCorrectionRecord;
  originalMachineLog: MachineWorkLogRecord;
  replacementMachineLog: MachineWorkLogRecord | null;
  replayed: boolean;
}> {
  return apiRequest(`/api/machine-logs/${id}/correct`, {
    method: "POST",
    body,
  });
}

export async function correctProductionLogRecord(
  id: number,
  body: {
    correctionType: "VOID" | "REPLACEMENT";
    reason: string;
    idempotencyKey: string;
    replacement?: {
      productionDate: string;
      materialId: number;
      machineId?: number | null;
      operatorWorkerId?: number | null;
      shiftLabel?: string | null;
      quantityProduced: string | number;
      remarks?: string | null;
    };
  }
): Promise<{
  correction: import("../types/operations.ts").OperationalRecordCorrectionRecord;
  originalProductionLog: ProductionLogRecord;
  replacementProductionLog: ProductionLogRecord | null;
  replayed: boolean;
}> {
  return apiRequest(`/api/production/${id}/correct`, {
    method: "POST",
    body,
  });
}

// --- Approvals Queue & History ---
export async function fetchPendingApprovals(): Promise<PendingApprovalsPayload> {
  const data = await apiRequest<
    { pending?: PendingApprovalsPayload } | PendingApprovalsPayload
  >("/api/approvals/pending");

  const pending =
    data && typeof data === "object" && "pending" in data && data.pending
      ? data.pending
      : (data as PendingApprovalsPayload);

  return {
    attendance: Array.isArray(pending?.attendance) ? pending.attendance : [],
    machineLogs: Array.isArray(pending?.machineLogs) ? pending.machineLogs : [],
    productionLogs: Array.isArray(pending?.productionLogs)
      ? pending.productionLogs
      : [],
  };
}

export async function fetchOperationalApprovalHistory(
  recordType: "ATTENDANCE" | "MACHINE_LOG" | "PRODUCTION_LOG",
  recordId: number
): Promise<OperationalApprovalHistoryItem[]> {
  const data = await apiRequest<{ history: OperationalApprovalHistoryItem[] }>(
    `/api/approvals/history?recordType=${recordType}&recordId=${recordId}`
  );
  return data.history;
}

// --- OWNER Reports & Exports ---
export interface FinancialReportQueryParams {
  preset?: string;
  date?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

function buildReportQueryString(
  params: Record<string, string | number | undefined>
): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && String(v).trim() !== "") {
      qs.set(k, String(v));
    }
  }
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : "";
}

export async function fetchFinancialReport(
  dateFromOrParams?: string | FinancialReportQueryParams,
  dateTo?: string,
  signal?: AbortSignal
): Promise<FinancialReportSummary> {
  const query =
    typeof dateFromOrParams === "object" && dateFromOrParams !== null
      ? buildReportQueryString({
          preset: dateFromOrParams.preset,
          date: dateFromOrParams.date,
          dateFrom: dateFromOrParams.dateFrom,
          dateTo: dateFromOrParams.dateTo,
          page: dateFromOrParams.page,
          pageSize: dateFromOrParams.pageSize,
        })
      : buildReportQueryString({
          dateFrom: dateFromOrParams,
          dateTo,
        });

  const data = await apiRequest<{ financial: FinancialReportSummary }>(
    `/api/reports/financial${query}`,
    { signal }
  );
  return data.financial;
}

export async function fetchFinancialTrends(
  params: FinancialReportQueryParams,
  signal?: AbortSignal
): Promise<import("../types/operations.ts").FinancialTrendsResult> {
  const query = buildReportQueryString({
    preset: params.preset,
    date: params.date,
    dateFrom: params.dateFrom,
    dateTo: params.dateTo,
  });
  const data = await apiRequest<{
    trends: import("../types/operations.ts").FinancialTrendsResult;
  }>(`/api/reports/financial/trends${query}`, { signal });
  return data.trends;
}

export async function fetchSalesDrillDown(
  params: FinancialReportQueryParams & {
    eventType?: "ALL" | "INVOICE" | "CREDIT_NOTE";
    search?: string;
  },
  signal?: AbortSignal
): Promise<import("../types/operations.ts").SalesDrillDownResult> {
  const query = buildReportQueryString({ ...params });
  const data = await apiRequest<{
    drillDown: import("../types/operations.ts").SalesDrillDownResult;
  }>(`/api/reports/financial/drill-down/sales${query}`, { signal });
  return data.drillDown;
}

export async function fetchReceiptsDrillDown(
  params: FinancialReportQueryParams & {
    transactionType?: "ALL" | "PAYMENT" | "ENTRY_REVERSAL" | "CASH_REFUND";
    collectionScope?: "ALL" | "SAME_PERIOD" | "PREVIOUS_INVOICE";
    search?: string;
  },
  signal?: AbortSignal
): Promise<import("../types/operations.ts").ReceiptsDrillDownResult> {
  const query = buildReportQueryString({ ...params });
  const data = await apiRequest<{
    drillDown: import("../types/operations.ts").ReceiptsDrillDownResult;
  }>(`/api/reports/financial/drill-down/receipts${query}`, { signal });
  return data.drillDown;
}

export async function fetchOutstandingDrillDown(
  params: FinancialReportQueryParams & {
    mode?: import("../types/operations.ts").OutstandingDrillDownMode;
    statusFilter?: "ALL" | "UNPAID" | "PARTIAL";
    search?: string;
  },
  signal?: AbortSignal
): Promise<import("../types/operations.ts").OutstandingDrillDownResult> {
  const query = buildReportQueryString({ ...params });
  const data = await apiRequest<{
    drillDown: import("../types/operations.ts").OutstandingDrillDownResult;
  }>(`/api/reports/financial/drill-down/outstanding${query}`, { signal });
  return data.drillDown;
}

export async function fetchExpensesDrillDown(
  params: FinancialReportQueryParams & {
    category?: string;
    search?: string;
  },
  signal?: AbortSignal
): Promise<import("../types/operations.ts").ExpensesDrillDownResult> {
  const query = buildReportQueryString({ ...params });
  const data = await apiRequest<{
    drillDown: import("../types/operations.ts").ExpensesDrillDownResult;
  }>(`/api/reports/financial/drill-down/expenses${query}`, { signal });
  return data.drillDown;
}

export async function fetchCashFlowDrillDown(
  params: FinancialReportQueryParams & {
    flowDirection?: "ALL" | "INFLOW" | "OUTFLOW";
    search?: string;
  },
  signal?: AbortSignal
): Promise<import("../types/operations.ts").CashFlowDrillDownResult> {
  const query = buildReportQueryString({ ...params });
  const data = await apiRequest<{
    drillDown: import("../types/operations.ts").CashFlowDrillDownResult;
  }>(`/api/reports/financial/drill-down/cash-flow${query}`, { signal });
  return data.drillDown;
}

export async function fetchOperationsReport(
  dateFrom: string,
  dateTo: string
): Promise<OperationsReportSummary> {
  const data = await apiRequest<{ operations: OperationsReportSummary }>(
    `/api/reports/operations?dateFrom=${encodeURIComponent(dateFrom)}&dateTo=${encodeURIComponent(dateTo)}`
  );
  return data.operations;
}

async function triggerProtectedDownload(
  url: string,
  fallbackFilename: string
): Promise<void> {
  const response = await fetch(url, {
    method: "GET",
    credentials: "include",
  });
  if (!response.ok) {
    throw new ApiError(
      response.status,
      "DOWNLOAD_FAILED",
      `Export failed with status ${response.status}.`
    );
  }
  const blob = await response.blob();
  const disp = response.headers.get("Content-Disposition") ?? "";
  const match = /filename="([^"]+)"/i.exec(disp);
  const filename = match?.[1] || fallbackFilename;

  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}

export async function downloadGeneralReportExport(params: {
  type: GeneralExportType;
  format: ReportExportFormat;
  dateFrom: string;
  dateTo: string;
}): Promise<void> {
  const qs = new URLSearchParams({
    type: params.type,
    format: params.format,
    dateFrom: params.dateFrom,
    dateTo: params.dateTo,
  }).toString();
  await triggerProtectedDownload(
    `/api/reports/export?${qs}`,
    `npr-${params.type}.${params.format}`
  );
}

export async function downloadPayrollExport(params: {
  format: ReportExportFormat;
  dateFrom?: string;
  dateTo?: string;
  periodId?: number;
}): Promise<void> {
  const sp = new URLSearchParams({ format: params.format });
  if (params.periodId !== undefined) sp.set("periodId", String(params.periodId));
  if (params.dateFrom) sp.set("dateFrom", params.dateFrom);
  if (params.dateTo) sp.set("dateTo", params.dateTo);
  await triggerProtectedDownload(
    `/api/reports/export/payroll?${sp.toString()}`,
    `npr-payroll.${params.format}`
  );
}

// --- OWNER Payroll, Advances & Operational Expenses ---
export async function fetchCompensationProfiles(): Promise<
  CompensationProfileRecord[]
> {
  const data = await apiRequest<{ profiles: CompensationProfileRecord[] }>(
    "/api/payroll/compensation"
  );
  return data.profiles;
}

export async function upsertCompensationProfile(body: {
  workerId: number;
  payArrangement: PayArrangement;
  baseRate: string | null;
  overtimeHourlyRate: string | null;
  effectiveFrom: string;
  notes?: string | null;
  reason: string;
  expectedVersion?: number;
}): Promise<CompensationProfileRecord> {
  const data = await apiRequest<{ profile: CompensationProfileRecord }>(
    "/api/payroll/compensation",
    { method: "PUT", body }
  );
  return data.profile;
}

export async function fetchCompensationHistory(filters?: {
  workerId?: number;
  userId?: string;
  dateFrom?: string;
  dateTo?: string;
}): Promise<CompensationHistoryRecord[]> {
  const sp = new URLSearchParams();
  if (filters?.workerId) sp.set("workerId", String(filters.workerId));
  if (filters?.userId) sp.set("userId", filters.userId);
  if (filters?.dateFrom) sp.set("dateFrom", filters.dateFrom);
  if (filters?.dateTo) sp.set("dateTo", filters.dateTo);
  const qs = sp.toString();
  const data = await apiRequest<{ history: CompensationHistoryRecord[] }>(
    `/api/payroll/compensation/history${qs ? `?${qs}` : ""}`
  );
  return data.history;
}

export async function fetchPayrollPeriods(): Promise<PayrollPeriodRecord[]> {
  const data = await apiRequest<{ periods: PayrollPeriodRecord[] }>(
    "/api/payroll/periods"
  );
  return data.periods;
}

export async function createPayrollPeriod(body: {
  periodLabel: string;
  startDate: string;
  endDate: string;
  notes?: string | null;
}): Promise<PayrollPeriodRecord> {
  const data = await apiRequest<{ period: PayrollPeriodRecord }>(
    "/api/payroll/periods",
    { method: "POST", body }
  );
  return data.period;
}

export async function preparePayrollPeriod(
  periodId: number
): Promise<PayrollEntryRecord[]> {
  const data = await apiRequest<{ entries: PayrollEntryRecord[] }>(
    `/api/payroll/periods/${periodId}/prepare`,
    { method: "POST", body: {} }
  );
  return data.entries;
}

export async function fetchPayrollPeriodEntries(
  periodId: number
): Promise<PayrollEntryRecord[]> {
  const data = await apiRequest<{ entries: PayrollEntryRecord[] }>(
    `/api/payroll/periods/${periodId}/entries`
  );
  return data.entries;
}

export async function updatePayrollDraftEntry(
  entryId: number,
  body: {
    expectedVersion: number;
    basePay: string;
    overtimePay: string;
    allowances: string;
    deductions: string;
    advanceDeduction: string;
    notes?: string | null;
  }
): Promise<PayrollEntryRecord> {
  const data = await apiRequest<{ entry: PayrollEntryRecord }>(
    `/api/payroll/entries/${entryId}`,
    { method: "PUT", body }
  );
  return data.entry;
}

export async function updateManualSalary(
  entryId: number,
  body: UpdateManualSalaryPayload
): Promise<PayrollEntryRecord> {
  const data = await apiRequest<{ entry: PayrollEntryRecord }>(
    `/api/payroll/entries/${entryId}/salary`,
    { method: "PUT", body }
  );
  return data.entry;
}

export async function initializeManualPeriod(
  periodId: number
): Promise<PayrollEntryRecord[]> {
  const data = await apiRequest<{ entries: PayrollEntryRecord[] }>(
    `/api/payroll/periods/${periodId}/initialize`,
    { method: "POST", body: {} }
  );
  return data.entries;
}

export async function fetchSalaryAuditHistory(filters?: {
  entryId?: number;
  workerId?: number;
  periodId?: number;
}): Promise<SalaryAuditHistoryRecord[]> {
  const sp = new URLSearchParams();
  if (filters?.entryId) sp.set("entryId", String(filters.entryId));
  if (filters?.workerId) sp.set("workerId", String(filters.workerId));
  if (filters?.periodId) sp.set("periodId", String(filters.periodId));
  const qs = sp.toString();
  const data = await apiRequest<{ history: SalaryAuditHistoryRecord[] }>(
    `/api/payroll/salary-history${qs ? `?${qs}` : ""}`
  );
  return data.history;
}

export async function approvePayrollEntry(
  entryId: number,
  expectedVersion: number
): Promise<PayrollEntryRecord> {
  const data = await apiRequest<{ entry: PayrollEntryRecord }>(
    `/api/payroll/entries/${entryId}/approve`,
    { method: "POST", body: { expectedVersion } }
  );
  return data.entry;
}

export async function recordSalaryPayment(
  entryId: number,
  body: {
    paymentDate: string;
    amount: string;
    paymentMethod: "CASH" | "BANK_TRANSFER";
    referenceNote?: string | null;
    idempotencyKey: string;
  }
): Promise<{ payment: SalaryPaymentRecord; entry: PayrollEntryRecord }> {
  return apiRequest<{ payment: SalaryPaymentRecord; entry: PayrollEntryRecord }>(
    `/api/payroll/entries/${entryId}/payments`,
    { method: "POST", body }
  );
}

export async function updateApprovedSalary(
  entryId: number,
  body: UpdateApprovedSalaryPayload
): Promise<PayrollEntryRecord> {
  const data = await apiRequest<{ entry: PayrollEntryRecord }>(
    `/api/payroll/entries/${entryId}/approved-salary`,
    { method: "PUT", body }
  );
  return data.entry;
}

export async function fetchWorkerAdvances(
  filters?:
    | {
        workerId?: number;
        userId?: string;
        dateFrom?: string;
        dateTo?: string;
      }
    | number
): Promise<WorkerAdvanceRecord[]> {
  const sp = new URLSearchParams();
  if (typeof filters === "number") {
    sp.set("workerId", String(filters));
  } else if (filters) {
    if (filters.workerId) sp.set("workerId", String(filters.workerId));
    if (filters.userId) sp.set("userId", filters.userId);
    if (filters.dateFrom) sp.set("dateFrom", filters.dateFrom);
    if (filters.dateTo) sp.set("dateTo", filters.dateTo);
  }
  const qs = sp.toString();
  const data = await apiRequest<{ advances: WorkerAdvanceRecord[] }>(
    `/api/payroll/advances${qs ? `?${qs}` : ""}`
  );
  return data.advances;
}

export async function recordWorkerAdvance(body: {
  workerId: number;
  advanceDate: string;
  amount: string;
  reason: string;
  idempotencyKey: string;
}): Promise<WorkerAdvanceRecord> {
  const data = await apiRequest<{ advance: WorkerAdvanceRecord }>(
    "/api/payroll/advances",
    { method: "POST", body }
  );
  return data.advance;
}

export async function fetchSalaryPayments(filters?: {
  periodId?: number;
  workerId?: number;
}): Promise<SalaryPaymentRecord[]> {
  const sp = new URLSearchParams();
  if (filters?.periodId) sp.set("periodId", String(filters.periodId));
  if (filters?.workerId) sp.set("workerId", String(filters.workerId));
  const qs = sp.toString();
  const data = await apiRequest<{ payments: SalaryPaymentRecord[] }>(
    `/api/payroll/payments${qs ? `?${qs}` : ""}`
  );
  return data.payments;
}

export async function adjustSalaryPayment(
  paymentId: number,
  body: AdjustSalaryPaymentPayload
): Promise<{
  adjustment: SalaryPaymentAdjustmentRecord;
  entry: PayrollEntryRecord;
  replayed: boolean;
}> {
  return apiRequest<{
    adjustment: SalaryPaymentAdjustmentRecord;
    entry: PayrollEntryRecord;
    replayed: boolean;
  }>(`/api/payroll/payments/${paymentId}/adjust`, {
    method: "POST",
    body,
  });
}

export async function fetchSalaryPaymentAdjustments(
  paymentId: number
): Promise<SalaryPaymentAdjustmentRecord[]> {
  const data = await apiRequest<{
    paymentId: number;
    adjustments: SalaryPaymentAdjustmentRecord[];
  }>(`/api/payroll/payments/${paymentId}/adjustments`);
  return data.adjustments;
}

export async function fetchOperationalExpenses(
  filters?:
    | {
        category?: string;
        userId?: string;
        search?: string;
        dateFrom?: string;
        dateTo?: string;
      }
    | string,
  dateTo?: string
): Promise<OperationalExpenseRecord[]> {
  const sp = new URLSearchParams();
  if (typeof filters === "string") {
    sp.set("dateFrom", filters);
    if (dateTo) sp.set("dateTo", dateTo);
  } else if (filters) {
    if (filters.category) sp.set("category", filters.category);
    if (filters.userId) sp.set("userId", filters.userId);
    if (filters.search) sp.set("search", filters.search);
    if (filters.dateFrom) sp.set("dateFrom", filters.dateFrom);
    if (filters.dateTo) sp.set("dateTo", filters.dateTo);
  }
  const qs = sp.toString();
  const data = await apiRequest<{ expenses: OperationalExpenseRecord[] }>(
    `/api/expenses${qs ? `?${qs}` : ""}`
  );
  return data.expenses;
}

export async function recordOperationalExpense(body: {
  expenseDate?: string;
  dateEntryMode?: "SAME_DAY" | "LATE_ENTRY";
  expenseOccurrenceDate?: string;
  actualPaidDate?: string;
  paidFromCustody?: "CASHIER_DRAWER" | "OWNER_SAFE";
  lateEntryReasonCode?: string;
  lateEntryReasonNote?: string;
  category: string;
  description: string;
  amount: string;
  idempotencyKey: string;
}): Promise<OperationalExpenseRecord> {
  const data = await apiRequest<{ expense: OperationalExpenseRecord }>(
    "/api/expenses",
    { method: "POST", body }
  );
  return data.expense;
}

// --- OWNER Payment Entry Reversal & Cash Refund ---
export async function reversePaymentEntry(
  paymentId: number,
  body: {
    adjustmentType: "ENTRY_REVERSAL" | "CASH_REFUND";
    amount: string;
    reason: string;
    idempotencyKey: string;
    performedByUserId?: string;
  }
): Promise<{
  adjustment?: import("../types/billing.ts").InvoicePaymentAdjustmentRecord;
  invoice: InvoiceDetail;
  replayed?: boolean;
}> {
  return apiRequest<{
    adjustment?: import("../types/billing.ts").InvoicePaymentAdjustmentRecord;
    invoice: InvoiceDetail;
    replayed?: boolean;
  }>(`/api/payments/${paymentId}/adjust`, {
    method: "POST",
    body,
  });
}

export const adjustPaymentRequest = reversePaymentEntry;

// --- OWNER Operational Expense & Worker Advance Corrections ---
export async function correctOperationalExpense(
  expenseId: number,
  body: import("../types/operations.ts").CorrectOperationalExpensePayload
): Promise<{
  adjustment: import("../types/operations.ts").OperationalExpenseAdjustmentRecord;
  originalExpense: OperationalExpenseRecord;
  replacementExpense: OperationalExpenseRecord | null;
  replayed: boolean;
}> {
  return apiRequest(`/api/expenses/${expenseId}/correct`, {
    method: "POST",
    body,
  });
}

export async function fetchOperationalExpenseAdjustments(
  expenseId: number
): Promise<import("../types/operations.ts").OperationalExpenseAdjustmentRecord[]> {
  const data = await apiRequest<{
    expenseId: number;
    adjustments: import("../types/operations.ts").OperationalExpenseAdjustmentRecord[];
  }>(`/api/expenses/${expenseId}/adjustments`);
  return data.adjustments;
}

export async function adjustWorkerAdvance(
  advanceId: number,
  body: import("../types/operations.ts").AdjustWorkerAdvancePayload
): Promise<{
  adjustment: import("../types/operations.ts").WorkerAdvanceAdjustmentRecord;
  advance: WorkerAdvanceRecord;
  replayed: boolean;
}> {
  return apiRequest(`/api/payroll/advances/${advanceId}/adjust`, {
    method: "POST",
    body,
  });
}

export async function fetchWorkerAdvanceAdjustments(
  advanceId: number
): Promise<import("../types/operations.ts").WorkerAdvanceAdjustmentRecord[]> {
  const data = await apiRequest<{
    advanceId: number;
    adjustments: import("../types/operations.ts").WorkerAdvanceAdjustmentRecord[];
  }>(`/api/payroll/advances/${advanceId}/adjustments`);
  return data.adjustments;
}

