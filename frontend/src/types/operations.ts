export type OperationalApprovalStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "APPROVED"
  | "RETURNED_FOR_CORRECTION"
  | "CANCELLED";

export type EmploymentStatus = "ACTIVE" | "INACTIVE" | "ON_LEAVE";

export interface MaterialPriceHistoryRecord {
  id: number;
  materialId: number;
  materialCode: string;
  materialName: string;
  oldPrice: string | null;
  newPrice: string;
  changedByUserId: string;
  changedByUsername?: string;
  changedByName: string;
  changedByRole?: string;
  changedByOwnerId?: string;
  changedByOwnerName?: string;
  reason: string;
  effectiveAt: string;
  vehicleCategory?: import("./billing.ts").VehicleCategory;
  pricingUnit?: import("./billing.ts").PricingUnit;
  oldVersion?: number | null;
  newVersion?: number;
}

export interface MaterialActivityRecord {
  id: number;
  userId: string | null;
  username: string | null;
  fullName: string | null;
  role: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  details: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}

export interface WorkerRecord {
  id: number;
  workerCode: string;
  fullName: string;
  phone: string | null;
  designation: string;
  joinedDate: string | null;
  employmentStatus: EmploymentStatus;
  notes: string | null;
  createdAt: string;
}

export interface AttendanceRecord {
  id: number;
  workDate: string;
  workerId: number;
  workerCode: string;
  workerName: string;
  startTime: string;
  endTime: string;
  crossesMidnight: boolean;
  breakMinutes: number;
  hoursWorked: string;
  overtimeHours: string;
  remarks: string | null;
  enteredByUserId: string;
  enteredByName: string;
  approvalStatus: OperationalApprovalStatus;
  version: number;
  submittedAt: string | null;
  reviewedByOwnerId: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewReason: string | null;
  updatedAt: string;
  isSuperseded?: boolean;
  correctionNumber?: string | null;
  correctionType?: "VOID" | "REPLACEMENT" | null;
  correctionReason?: string | null;
  replacementRecordId?: number | null;
}

export interface MachineRecord {
  id: number;
  machineCode: string;
  machineName: string;
  machineType: string;
  description: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface MachineWorkLogRecord {
  id: number;
  workDate: string;
  machineId: number;
  machineCode: string;
  machineName: string;
  machineType: string;
  operatorWorkerId: number | null;
  operatorWorkerName: string | null;
  startTime: string;
  endTime: string;
  crossesMidnight: boolean;
  downtimeMinutes: number;
  downtimeReason: string | null;
  netOperatingHours: string;
  scheduledHours: string | null;
  utilizationPercent: string | null;
  remarks: string | null;
  enteredByUserId: string;
  enteredByName: string;
  approvalStatus: OperationalApprovalStatus;
  version: number;
  submittedAt: string | null;
  reviewedByOwnerId: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewReason: string | null;
  updatedAt: string;
  isSuperseded?: boolean;
  correctionNumber?: string | null;
  correctionType?: "VOID" | "REPLACEMENT" | null;
  correctionReason?: string | null;
  replacementRecordId?: number | null;
}

export interface ProductionLogRecord {
  id: number;
  productionDate: string;
  materialId: number;
  materialCode: string;
  materialName: string;
  machineId: number | null;
  machineName: string | null;
  operatorWorkerId: number | null;
  operatorWorkerName: string | null;
  shiftLabel: string | null;
  quantityProduced: string;
  unit: string;
  remarks: string | null;
  enteredByUserId: string;
  enteredByName: string;
  approvalStatus: OperationalApprovalStatus;
  version: number;
  submittedAt: string | null;
  reviewedByOwnerId: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewReason: string | null;
  updatedAt: string;
  isSuperseded?: boolean;
  correctionNumber?: string | null;
  correctionType?: "VOID" | "REPLACEMENT" | null;
  correctionReason?: string | null;
  replacementRecordId?: number | null;
}

export interface OperationalApprovalHistoryItem {
  id: number;
  recordType: "ATTENDANCE" | "MACHINE_LOG" | "PRODUCTION_LOG";
  recordId: number;
  action:
    | "CREATED"
    | "UPDATED_DRAFT"
    | "SUBMITTED"
    | "APPROVED"
    | "RETURNED_FOR_CORRECTION"
    | "CANCELLED";
  fromStatus: OperationalApprovalStatus | null;
  toStatus: OperationalApprovalStatus;
  actorUserId: string;
  actorName: string;
  reason: string | null;
  snapshot: Record<string, unknown>;
  createdAt: string;
}

export interface PendingApprovalsPayload {
  attendance: AttendanceRecord[];
  machineLogs: MachineWorkLogRecord[];
  productionLogs: ProductionLogRecord[];
}

export type PayArrangement = "HOURLY" | "DAILY" | "MONTHLY" | "MANUAL";

export interface CompensationProfileRecord {
  id: number;
  workerId: number;
  workerCode: string;
  workerName: string;
  designation: string;
  payArrangement: PayArrangement;
  baseRate: string | null;
  overtimeHourlyRate: string | null;
  effectiveFrom: string;
  notes: string | null;
  updatedByUserId?: string;
  updatedByUsername?: string;
  updatedByName?: string;
  updatedByRole?: string;
  version: number;
  updatedAt: string;
}

export interface CompensationHistoryRecord {
  id: number;
  workerId: number;
  workerCode: string;
  workerName: string;
  oldPayArrangement: PayArrangement | null;
  newPayArrangement: PayArrangement;
  oldBaseRate: string | null;
  newBaseRate: string | null;
  oldOvertimeHourlyRate: string | null;
  newOvertimeHourlyRate: string | null;
  changedByUserId: string;
  changedByUsername: string;
  changedByName: string;
  changedByRole: string;
  reason: string;
  effectiveFrom: string;
  createdAt: string;
}

export interface PayrollPeriodRecord {
  id: number;
  periodLabel: string;
  startDate: string;
  endDate: string;
  status: "DRAFT" | "APPROVED" | "CLOSED";
  notes: string | null;
  version: number;
  createdByUserId?: string;
  createdByUsername?: string;
  createdByName?: string;
  createdByRole?: string;
  approvedByUserId?: string;
  approvedByUsername?: string;
  approvedByName?: string;
  approvedByRole?: string;
  approvedAt?: string | null;
  createdAt: string;
}

export interface PayrollEntryRecord {
  id: number;
  payrollPeriodId: number;
  workerId: number;
  workerCode: string;
  workerName: string;
  designation: string;
  payArrangementSnapshot: PayArrangement;
  calculationMode: "CONFIGURED_AUTO" | "OWNER_MANUAL_DRAFT";
  approvedDaysCount: number;
  approvedRegularHours: string;
  approvedOvertimeHours: string;
  basePay: string;
  overtimePay: string;
  allowances: string;
  deductions: string;
  advanceDeduction: string;
  grossPay: string;
  netPayable: string;
  paidAmount: string;
  remainingPayable: string;
  status: "DRAFT" | "APPROVED" | "CANCELLED";
  notes: string | null;
  version: number;
  approvedAt: string | null;
}

export interface WorkerAdvanceRecord {
  id: number;
  advanceNumber: string;
  workerId: number;
  workerCode: string;
  workerName: string;
  advanceDate: string;
  amount: string;
  effectiveAmount?: string;
  isVoided?: boolean;
  adjustmentsCount?: number;
  isSettledInApprovedPayroll?: boolean;
  reason: string;
  authorizedByUserId?: string;
  authorizedByUsername?: string;
  authorizedByName?: string;
  authorizedByRole?: string;
  authorizedByOwnerName?: string;
  createdAt: string;
}

export interface SalaryPaymentRecord {
  id: number;
  salaryReceiptNumber: string;
  payrollEntryId: number;
  periodLabel: string;
  workerId: number;
  workerName: string;
  paymentDate: string;
  amount: string;
  effectiveAmount?: string;
  paymentMethod: "CASH" | "BANK_TRANSFER";
  referenceNote: string | null;
  paidByOwnerId?: string;
  paidByOwnerUsername?: string;
  paidByOwnerName?: string;
  paidByOwnerRole?: string;
  createdAt: string;
}

export interface OperationalExpenseRecord {
  id: number;
  expenseNumber: string;
  expenseDate: string;
  category: string;
  description: string;
  amount: string;
  totalAdjustedAmount?: string;
  effectiveAmount?: string;
  isReversed?: boolean;
  adjustmentsCount?: number;
  replacedByExpenseId?: number | null;
  replacedByExpenseNumber?: string | null;
  replacedFromExpenseId?: number | null;
  replacedFromExpenseNumber?: string | null;
  recordedByUserId?: string;
  recordedByUsername?: string;
  recordedByName?: string;
  recordedByRole?: string;
  recordedByOwnerName?: string;
  createdAt: string;
}

export type ExpenseAdjustmentType = "ENTRY_REVERSAL" | "CASH_RECOVERY";

export interface OperationalExpenseAdjustmentRecord {
  id: number;
  adjustmentNumber: string;
  originalExpenseId: number;
  adjustmentType: ExpenseAdjustmentType;
  adjustmentAmount: string;
  replacementExpenseId: number | null;
  replacementExpenseNumber: string | null;
  authorizedByOwnerId: string;
  authorizedByUsername?: string;
  authorizedByName?: string;
  authorizedByRole?: string;
  reason: string;
  createdAt: string;
}

export interface CorrectOperationalExpensePayload {
  adjustmentType: ExpenseAdjustmentType;
  adjustmentAmount: string;
  reason: string;
  idempotencyKey: string;
  replacement?: {
    expenseDate: string;
    category: string;
    description: string;
    amount: string;
  };
}

export interface WorkerAdvanceAdjustmentRecord {
  id: number;
  adjustmentNumber: string;
  workerAdvanceId: number;
  workerId: number;
  workerName: string;
  adjustmentType: "VOID" | "AMOUNT_CORRECTION";
  priorEffectiveAmount: string;
  correctedAmount: string;
  adjustmentDelta: string;
  authorizedByOwnerId: string;
  authorizedByUsername?: string;
  authorizedByName?: string;
  authorizedByRole?: string;
  reason: string;
  createdAt: string;
}

export interface AdjustWorkerAdvancePayload {
  adjustmentType: "VOID" | "AMOUNT_CORRECTION";
  correctedAmount?: string;
  expectedPriorAmount?: string;
  reason: string;
  idempotencyKey: string;
}

export interface FinancialReportSummary {
  dateFrom: string;
  dateTo: string;
  billedSalesTotal: string;
  issuedInvoiceCount: number;
  cashCollectedTotal: string;
  receiptCount: number;
  outstandingReceivablesTotal: string;
  openInvoicesCount: number;
  recordedExpensesTotal: string;
  payrollApprovedLiabilityTotal: string;
  payrollCashPaidTotal: string;
  dailySales: Array<{
    businessDate: string;
    invoiceCount: number;
    billedTotal: string;
    cashCollectedTotal: string;
  }>;
  cashierCollections: Array<{
    userId: string;
    fullName: string;
    receiptCount: number;
    physicalCashMovement: string;
  }>;
  expensesBreakdown: Array<{
    category: string;
    totalAmount: string;
    entryCount: number;
  }>;
  period?: {
    preset:
      | "today"
      | "yesterday"
      | "this_week"
      | "this_month"
      | "specific_date"
      | "custom"
      | "all_time";
    isAllTime: boolean;
    dateFrom: string | null;
    dateTo: string | null;
    asOfDate: string;
    timezone: string;
  };
  sales?: {
    originalSales: string;
    creditNotesAndCancellations: string;
    salesAdjustments: string;
    netSales: string;
    issuedInvoiceCount: number;
    creditNoteCount: number;
  };
  receipts?: {
    grossReceipts: string;
    samePeriodCollections: string;
    previousInvoiceCollections: string;
    entryReversals: string;
    correctedReceipts: string;
    cashRefunds: string;
    netEffectiveReceipts: string;
    receiptCount: number;
  };
  outstanding?: {
    periodInvoicesOutstanding: string;
    periodOpenInvoicesCount: number;
    overallCurrentOutstanding: string;
    overallOpenInvoicesCount: number;
    customerRefundLiabilities: string;
    refundLiabilityInvoicesCount: number;
    historicalAsOfOutstanding: {
      available: boolean;
      asOfDate: string;
      total: string | null;
      openInvoicesCount: number | null;
      refundLiabilitiesTotal: string | null;
      unavailableReason: string | null;
    };
  };
  expenses?: {
    operationalExpenses: string;
    salaryAdvances: string;
    salaryPayments: string;
    totalCashExpenses: string;
    categories: Array<{
      category: string;
      totalAmount: string;
    }>;
  };
  cashFlow?: {
    netEffectiveReceipts: string;
    totalCashExpenses: string;
    netCashFlow: string;
    disclaimer: string;
  };
  payroll?: {
    approvedLiabilityTotal: string;
    salaryAdvancesTotal: string;
    netSalaryPaidTotal: string;
  };
  dailySummary?: {
    page: number;
    pageSize: number;
    totalDays: number;
    totalPages: number;
    rows: Array<{
      date: string;
      originalSales: string;
      creditNotesAndCancellations: string;
      netSales: string;
      grossReceipts: string;
      samePeriodCollections: string;
      previousInvoiceCollections: string;
      entryReversals: string;
      cashRefunds: string;
      netEffectiveReceipts: string;
      operationalExpenses: string;
      salaryAdvances: string;
      salaryPayments: string;
      totalCashExpenses: string;
      netCashFlow: string;
    }>;
  };
}

export interface OperationsReportSummary {
  dateFrom: string;
  dateTo: string;
  approvedAttendanceDays: number;
  approvedWorkerHours: string;
  approvedOvertimeHours: string;
  approvedMachineHours: string;
  approvedMachineDowntimeMinutes: number;
  approvedProductionTotalM3: string;
  pendingApprovalCounts: {
    attendance: number;
    machineLogs: number;
    productionLogs: number;
  };
  productionByMaterial: Array<{
    materialId: number;
    materialName: string;
    totalQuantityM3: string;
    entryCount: number;
  }>;
  productionByMachine: Array<{
    machineId: number | null;
    machineName: string;
    totalQuantityM3: string;
    entryCount: number;
  }>;
  machineSummary: Array<{
    machineId: number;
    machineName: string;
    netOperatingHours: string;
    downtimeMinutes: number;
    scheduledHours: string | null;
    utilizationPercent: string | null;
  }>;
}

export type GeneralExportType =
  | "invoices"
  | "collections"
  | "outstanding"
  | "attendance"
  | "machines"
  | "production"
  | "summary";

export type ReportExportFormat = "csv" | "xlsx" | "pdf";

export interface UpdateManualSalaryPayload {
  expectedVersion: number;
  grossSalary: string | number;
  reason: string;
  notes?: string | null;
}

export interface SalaryAuditHistoryRecord {
  id: number;
  payrollEntryId: number;
  workerId: number;
  workerCode?: string;
  workerName?: string;
  periodId: number;
  periodLabel?: string;
  action: string;
  previousGrossSalary: string | null;
  newGrossSalary: string | null;
  applicableAdvances: string | null;
  calculatedNetPayable: string | null;
  excessAdvances: string | null;
  reason: string;
  notes?: string | null;
  actorUserId: string;
  actorUsername: string;
  actorRole: string;
  createdAt: string;
}

export interface UpdateApprovedSalaryPayload {
  expectedVersion: number;
  newGrossSalary: string | number;
  reason: string;
  notes?: string | null;
}

export type SalaryAdjustmentType = "VOID" | "AMOUNT_CORRECTION";

export interface SalaryPaymentAdjustmentRecord {
  id: number;
  adjustmentNumber: string;
  salaryPaymentId: number;
  payrollEntryId: number;
  workerId: number;
  workerName: string;
  adjustmentType: SalaryAdjustmentType;
  priorEffectiveAmount: string;
  correctedAmount: string;
  adjustmentDelta: string;
  authorizedByUserId: string;
  authorizedByUsername?: string;
  authorizedByName?: string;
  authorizedByRole?: string;
  reason: string;
  createdAt: string;
}

export type Stage03DailySummaryPage = NonNullable<
  FinancialReportSummary["dailySummary"]
>;

export interface AdjustSalaryPaymentPayload {
  adjustmentType: SalaryAdjustmentType;
  correctedAmount?: string | number;
  expectedPriorAmount?: string | number;
  reason: string;
  idempotencyKey: string;
}

// --- Stage 04: Financial Dashboard & Drill-Down Types ---

export type ReportingPreset =
  | "today"
  | "yesterday"
  | "this_week"
  | "this_month"
  | "last_month"
  | "this_year"
  | "specific_date"
  | "custom"
  | "all_time";

export type DateFilterMode = "effective" | "recorded";

export interface ReportingPeriodFilterState {
  preset: ReportingPreset;
  date?: string;
  dateFrom?: string;
  dateTo?: string;
  dateFilterMode?: DateFilterMode;
  dailyPage?: number;
}

export interface DrillDownPagination {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface DrillDownPeriodMeta {
  preset: ReportingPreset;
  isAllTime: boolean;
  dateFrom: string | null;
  dateTo: string | null;
  asOfDate: string;
  timezone: string;
}

export interface SalesDrillDownRow {
  eventId: string;
  eventType: "INVOICE" | "CREDIT_NOTE";
  referenceNumber: string;
  eventAt: string;
  invoiceId: number;
  invoiceNumber: string;
  invoiceIssuedAt: string;
  customerId: number;
  customerName: string;
  customerPhone: string;
  originalInvoiceAmount: string;
  paidAmount: string;
  outstandingBalance: string;
  invoiceStatus: string;
  adjustmentAmount: string;
  netContribution: string;
  reason: string | null;
}

export interface SalesDrillDownResult {
  period: DrillDownPeriodMeta;
  eventType: "ALL" | "INVOICE" | "CREDIT_NOTE";
  search: string | null;
  pagination: DrillDownPagination;
  totals: {
    unfilteredOriginalSales: string;
    unfilteredCreditNotes: string;
    unfilteredNetSales: string;
    filteredOriginalSales: string;
    filteredCreditNotes: string;
    filteredNetSales: string;
  };
  rows: SalesDrillDownRow[];
}

export interface ReceiptsDrillDownRow {
  eventId: string;
  eventType: "PAYMENT" | "ENTRY_REVERSAL" | "CASH_REFUND";
  referenceNumber: string;
  eventAt: string;
  invoiceId: number;
  invoiceNumber: string;
  invoiceIssuedAt: string;
  customerId: number;
  customerName: string;
  customerPhone: string;
  amount: string;
  signedAmount: string;
  recordedByName: string;
  collectionClassification: "SAME_PERIOD" | "PREVIOUS_INVOICE" | "ADJUSTMENT";
  originalPaymentReceipt: string | null;
  reason: string | null;
}

export interface ReceiptsDrillDownResult {
  period: DrillDownPeriodMeta;
  transactionType: "ALL" | "PAYMENT" | "ENTRY_REVERSAL" | "CASH_REFUND";
  collectionScope: "ALL" | "SAME_PERIOD" | "PREVIOUS_INVOICE";
  search: string | null;
  pagination: DrillDownPagination;
  totals: {
    unfilteredGrossReceipts: string;
    unfilteredSamePeriodCollections: string;
    unfilteredPreviousInvoiceCollections: string;
    unfilteredEntryReversals: string;
    unfilteredCashRefunds: string;
    unfilteredNetEffectiveReceipts: string;
    filteredGrossReceipts: string;
    filteredEntryReversals: string;
    filteredCashRefunds: string;
    filteredNetEffectiveReceipts: string;
  };
  rows: ReceiptsDrillDownRow[];
}

export type OutstandingDrillDownMode =
  | "period_invoices"
  | "overall_current"
  | "historical_as_of";

export interface OutstandingDrillDownRow {
  invoiceId: number;
  invoiceNumber: string;
  issuedAt: string;
  customerId: number;
  customerName: string;
  customerPhone: string;
  grandTotal: string;
  creditTotal: string;
  netPaid: string;
  balanceDue: string;
  refundDueToCustomer: string;
  paymentStatus: "UNPAID" | "PARTIAL" | "PAID";
}

export interface OutstandingDrillDownResult {
  period: DrillDownPeriodMeta;
  mode: OutstandingDrillDownMode;
  statusFilter: "ALL" | "UNPAID" | "PARTIAL";
  search: string | null;
  asOfDate: string;
  available: boolean;
  unavailableReason: string | null;
  pagination: DrillDownPagination;
  totals: {
    unfilteredTotal: string;
    unfilteredOpenInvoicesCount: number;
    filteredTotal: string;
    filteredOpenInvoicesCount: number;
    customerRefundLiabilities: string;
  };
  rows: OutstandingDrillDownRow[];
}

export interface ExpensesDrillDownRow {
  eventId: string;
  eventType:
    | "OPERATIONAL_EXPENSE"
    | "OPERATIONAL_EXPENSE_ADJUSTMENT"
    | "SALARY_ADVANCE"
    | "SALARY_ADVANCE_ADJUSTMENT"
    | "SALARY_PAYMENT";
  referenceNumber: string;
  date: string;
  category: string;
  description: string;
  amount: string;
  originalAmount: string;
  hasAdjustment: boolean;
  recordedByName: string;
  workerId: number | null;
  workerName: string | null;
}

export interface ExpensesDrillDownResult {
  period: DrillDownPeriodMeta;
  categoryFilter: string | null;
  search: string | null;
  pagination: DrillDownPagination;
  totals: {
    unfilteredOperationalExpenses: string;
    unfilteredSalaryAdvances: string;
    unfilteredSalaryPayments: string;
    unfilteredTotalCashExpenses: string;
    filteredTotalCashExpenses: string;
  };
  rows: ExpensesDrillDownRow[];
}

export interface CashFlowDrillDownRow {
  eventId: string;
  eventType:
    | "PAYMENT"
    | "ENTRY_REVERSAL"
    | "CASH_REFUND"
    | "OPERATIONAL_EXPENSE"
    | "OPERATIONAL_EXPENSE_ADJUSTMENT"
    | "SALARY_ADVANCE"
    | "SALARY_ADVANCE_ADJUSTMENT"
    | "SALARY_PAYMENT";
  direction: "INFLOW" | "OUTFLOW";
  referenceNumber: string;
  eventAt: string;
  category: string;
  description: string;
  amount: string;
  signedAmount: string;
  actorName: string;
}

export interface CashFlowDrillDownResult {
  period: DrillDownPeriodMeta;
  flowDirection: "ALL" | "INFLOW" | "OUTFLOW";
  search: string | null;
  pagination: DrillDownPagination;
  breakdown: {
    grossReceipts: string;
    entryReversals: string;
    correctedReceipts: string;
    cashRefunds: string;
    netEffectiveReceipts: string;
    operationalExpenses: string;
    salaryAdvances: string;
    salaryPayments: string;
    totalCashExpenses: string;
    netCashFlow: string;
    filteredNetContribution: string;
  };
  rows: CashFlowDrillDownRow[];
}

export interface FinancialTrendPoint {
  bucket: string;
  label: string;
  originalSales: string;
  netSales: string;
  netEffectiveReceipts: string;
  totalCashExpenses: string;
  netCashFlow: string;
}

export interface FinancialTrendsResult {
  period: DrillDownPeriodMeta;
  granularity: "daily" | "monthly";
  isTruncated: boolean;
  points: FinancialTrendPoint[];
  expenseCategories: Array<{
    category: string;
    totalAmount: string;
  }>;
}

export interface OperationalRecordCorrectionRecord {
  id: number;
  correctionNumber: string;
  recordType: "ATTENDANCE" | "MACHINE_LOG" | "PRODUCTION_LOG";
  originalRecordId: number;
  correctionType: "VOID" | "REPLACEMENT";
  replacementRecordId: number | null;
  authorizedByOwnerId: string;
  authorizedByName: string;
  reason: string;
  idempotencyKey: string;
  createdAt: string;
}

export interface WorkerHistoryRecord {
  worker: WorkerRecord;
  compensationProfile: {
    payArrangement: string;
    baseRate: string | null;
    overtimeHourlyRate: string | null;
    effectiveFrom: string;
    notes: string | null;
  } | null;
  recentAttendance: AttendanceRecord[];
  advances: Array<{
    id: number;
    advanceNumber: string;
    advanceDate: string;
    amount: string;
    effectiveAmount: string;
    reason: string;
    createdAt: string;
  }>;
  payrollEntries: Array<{
    id: number;
    payrollPeriodId: number;
    periodLabel: string;
    startDate: string;
    endDate: string;
    grossPay: string;
    advanceDeduction: string;
    netPayable: string;
    status: string;
  }>;
}

