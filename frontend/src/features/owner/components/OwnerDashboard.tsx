import { useCallback, useEffect, useRef, useState } from "react";
import { fetchInvoices, fetchOwnerOverview } from "../../../api/billing.ts";
import { ApiError } from "../../../api/client.ts";
import {
  downloadGeneralReportExport,
  fetchFinancialReport,
  fetchFinancialTrends,
  fetchOperationsReport,
} from "../../../api/operations.ts";
import { Icon } from "../../../components/ui/Icon.tsx";
import {
  ErrorBanner,
  LoadingSkeleton,
} from "../../../components/ui/StateFeedback.tsx";
import type { AppScreen, AuthUser } from "../../../types/auth.ts";
import type {
  InvoiceSummary,
  OwnerOverviewMetrics,
} from "../../../types/billing.ts";
import type {
  FinancialReportSummary,
  FinancialTrendsResult,
  GeneralExportType,
  OperationsReportSummary,
  ReportExportFormat,
  ReportingPeriodFilterState,
} from "../../../types/operations.ts";
import {
  formatColomboDateTime,
  formatLkr,
} from "../../../utils/formatters.ts";
import { colomboTodayIsoDate } from "../../operations/spreadsheetUtils.ts";
import { DailyFinancialSummaryTable } from "./DailyFinancialSummaryTable.tsx";
import {
  DateRangeFilterBar,
  getSavedOwnerReportFilter,
  saveOwnerReportFilter,
} from "./DateRangeFilterBar.tsx";
import { FinancialCharts } from "./FinancialCharts.tsx";
import { FinancialSummaryCard } from "./FinancialSummaryCard.tsx";
import { Stage17OwnerFinancialView } from "./Stage17OwnerFinancialView.tsx";
import {
  TransactionDrillDown,
  type DrillDownTopic,
} from "./TransactionDrillDown.tsx";

interface OwnerDashboardProps {
  user: AuthUser;
  stage17Enabled?: boolean;
  onOpenHistory: () => void;
  onSelectInvoice: (invoiceId: number) => void;
  onNavigate?: (screen: AppScreen) => void;
}

type ReportTab = "overview" | "financial" | "operations";

export function OwnerDashboard({
  user,
  stage17Enabled = false,
  onOpenHistory,
  onSelectInvoice,
  onNavigate,
}: OwnerDashboardProps) {
  const today = colomboTodayIsoDate();

  const [periodFilter, setPeriodFilter] = useState<ReportingPeriodFilterState>(
    () =>
      getSavedOwnerReportFilter(user.id) ?? {
        preset: "today",
        dailyPage: 1,
      }
  );
  const [reportTab, setReportTab] = useState<ReportTab>("overview");
  const [activeDrillDown, setActiveDrillDown] =
    useState<DrillDownTopic | null>(null);
  const [showReceiptsBreakdown, setShowReceiptsBreakdown] = useState(false);

  const [overview, setOverview] = useState<OwnerOverviewMetrics | null>(null);
  const [financial, setFinancial] = useState<FinancialReportSummary | null>(
    null
  );
  const [trends, setTrends] = useState<FinancialTrendsResult | null>(null);
  const [operations, setOperations] = useState<OperationsReportSummary | null>(
    null
  );
  const [invoices, setInvoices] = useState<InvoiceSummary[]>([]);

  const [loadingOverview, setLoadingOverview] = useState(true);
  const [loadingFinancial, setLoadingFinancial] = useState(true);
  const [loadingTrends, setLoadingTrends] = useState(true);
  const [exportingKey, setExportingKey] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [financialError, setFinancialError] = useState<string | null>(null);
  const [operationsError, setOperationsError] = useState<string | null>(null);

  const financialReqSeqRef = useRef(0);

  function updatePeriodFilter(
    updater:
      | ReportingPeriodFilterState
      | ((prev: ReportingPeriodFilterState) => ReportingPeriodFilterState)
  ) {
    setPeriodFilter((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      saveOwnerReportFilter(user.id, next);
      return next;
    });
  }

  const loadOverviewAndRecent = useCallback(async (signal?: AbortSignal) => {
    setLoadingOverview(true);
    setError(null);
    try {
      const [metrics, recent] = await Promise.all([
        fetchOwnerOverview(),
        fetchInvoices({ limit: 15 }),
      ]);
      if (signal?.aborted) return;
      setOverview(metrics);
      setInvoices(recent);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      setError(
        err instanceof ApiError
          ? err.message
          : "Failed to load owner ledger & recent invoices."
      );
    } finally {
      if (!signal?.aborted) setLoadingOverview(false);
    }
  }, []);

  const loadPeriodAnalytics = useCallback(
    async (signal?: AbortSignal) => {
      const seq = ++financialReqSeqRef.current;
      setLoadingFinancial(true);
      setLoadingTrends(true);
      setFinancialError(null);
      setOperationsError(null);

      // Clear prior period values so stale numbers are never shown under a new label
      setFinancial(null);
      setTrends(null);

      const queryParams = {
        preset: periodFilter.preset,
        date: periodFilter.date,
        dateFrom: periodFilter.dateFrom,
        dateTo: periodFilter.dateTo,
        page: periodFilter.dailyPage ?? 1,
        pageSize: 15,
      };

      const opsFrom =
        periodFilter.preset === "custom"
          ? periodFilter.dateFrom ?? today
          : periodFilter.preset === "specific_date"
            ? periodFilter.date ?? today
            : periodFilter.preset === "this_month"
              ? `${today.slice(0, 7)}-01`
              : today;
      const opsTo =
        periodFilter.preset === "custom"
          ? periodFilter.dateTo ?? today
          : periodFilter.preset === "specific_date"
            ? periodFilter.date ?? today
            : today;

      const [finRes, trendRes, opsRes] = await Promise.allSettled([
        fetchFinancialReport(queryParams, undefined, signal),
        fetchFinancialTrends(queryParams, signal),
        fetchOperationsReport(opsFrom, opsTo),
      ]);

      if (signal?.aborted || financialReqSeqRef.current !== seq) return;

      if (finRes.status === "fulfilled") {
        setFinancial(finRes.value);
      } else if (
        !(finRes.reason instanceof Error && finRes.reason.name === "AbortError")
      ) {
        setFinancialError(
          finRes.reason instanceof ApiError
            ? finRes.reason.message
            : "Failed to load financial report."
        );
      }

      if (trendRes.status === "fulfilled") {
        setTrends(trendRes.value);
      }

      if (opsRes.status === "fulfilled") {
        setOperations(opsRes.value);
      } else {
        setOperationsError(
          opsRes.reason instanceof ApiError
            ? opsRes.reason.message
            : "Failed to load operations report."
        );
      }

      setLoadingFinancial(false);
      setLoadingTrends(false);
    },
    [
      periodFilter.preset,
      periodFilter.date,
      periodFilter.dateFrom,
      periodFilter.dateTo,
      periodFilter.dailyPage,
      today,
    ]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadOverviewAndRecent(controller.signal);
    return () => controller.abort();
  }, [loadOverviewAndRecent]);

  useEffect(() => {
    const controller = new AbortController();
    void loadPeriodAnalytics(controller.signal);
    return () => controller.abort();
  }, [loadPeriodAnalytics]);

  async function handleExport(
    type: GeneralExportType,
    format: ReportExportFormat
  ) {
    const key = `${type}-${format}`;
    setExportingKey(key);
    setError(null);
    const expFrom = financial?.period?.dateFrom ?? today;
    const expTo = financial?.period?.dateTo ?? financial?.period?.asOfDate ?? today;
    try {
      await downloadGeneralReportExport({
        type,
        format,
        dateFrom: expFrom,
        dateTo: expTo,
      });
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to download report."
      );
    } finally {
      setExportingKey(null);
    }
  }

  const totalPendingApprovals = operations
    ? operations.pendingApprovalCounts.attendance +
      operations.pendingApprovalCounts.machineLogs +
      operations.pendingApprovalCounts.productionLogs
    : 0;

  const salesNet =
    financial?.sales?.netSales ?? financial?.billedSalesTotal ?? "0.00";
  const salesOrig =
    financial?.sales?.originalSales ?? financial?.billedSalesTotal ?? "0.00";
  const salesAdj = financial?.sales?.creditNotesAndCancellations ?? "0.00";

  const recNet =
    financial?.receipts?.netEffectiveReceipts ??
    financial?.cashCollectedTotal ??
    "0.00";
  const recGross =
    financial?.receipts?.grossReceipts ?? financial?.cashCollectedTotal ?? "0.00";
  const recSame = financial?.receipts?.samePeriodCollections ?? "0.00";
  const recPrev = financial?.receipts?.previousInvoiceCollections ?? "0.00";
  const recRev = financial?.receipts?.entryReversals ?? "0.00";
  const recRef = financial?.receipts?.cashRefunds ?? "0.00";

  const outPeriod =
    financial?.outstanding?.periodInvoicesOutstanding ??
    financial?.outstandingReceivablesTotal ??
    "0.00";
  const outOverall =
    financial?.outstanding?.overallCurrentOutstanding ??
    financial?.outstandingReceivablesTotal ??
    "0.00";
  const outHist = financial?.outstanding?.historicalAsOfOutstanding;
  const refundLiab =
    financial?.outstanding?.customerRefundLiabilities ?? "0.00";

  const expTotal =
    financial?.expenses?.totalCashExpenses ??
    financial?.recordedExpensesTotal ??
    "0.00";
  const expOp =
    financial?.expenses?.operationalExpenses ??
    financial?.recordedExpensesTotal ??
    "0.00";
  const expAdv = financial?.expenses?.salaryAdvances ?? "0.00";
  const expSal =
    financial?.expenses?.salaryPayments ??
    financial?.payrollCashPaidTotal ??
    "0.00";

  const netCashFlow = financial?.cashFlow?.netCashFlow ?? "0.00";
  const isNegativeCashFlow = netCashFlow.startsWith("-");

  const expenseCategoryNames =
    financial?.expenses?.categories.map((c) => c.category) ?? [];

  function toggleDrillDown(topic: DrillDownTopic) {
    setActiveDrillDown((prev) => (prev === topic ? null : topic));
  }

  return (
    <div className="mx-auto max-w-[1500px] space-y-6 p-4 md:p-8 lg:p-10">
      {/* Header */}
      <section className="flex flex-col justify-between gap-5 xl:flex-row xl:items-center">
        <div>
          <p className="mb-1 text-sm font-bold text-[#f58220]">
            Welcome, {user.fullName}
          </p>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#092547] md:text-[32px]">
            Owner Management Portal
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Authoritative sales, cash collection, receivables, expenses &amp; operational analytics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {totalPendingApprovals > 0 && onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate("approvals")}
              className="flex min-h-11 items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-extrabold text-amber-900 transition duration-150 hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 motion-reduce:transition-none"
            >
              Pending Approvals: {totalPendingApprovals} &rarr;
            </button>
          )}
          <button
            type="button"
            onClick={onOpenHistory}
            className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#092547] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition duration-150 hover:bg-[#103462] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c] motion-reduce:transition-none"
          >
            <Icon name="history" className="h-4 w-4 text-[#f58220]" />
            Search All Invoices
          </button>
        </div>
      </section>

      {error && (
        <ErrorBanner
          message={error}
          onRetry={() => void loadOverviewAndRecent()}
        />
      )}

      {/* Stage 04 Date Filter Toolbar */}
      <DateRangeFilterBar
        value={periodFilter}
        onChange={(next) => updatePeriodFilter(next)}
        asOfDate={financial?.period?.asOfDate}
      />

      {stage17Enabled ? (
        <Stage17OwnerFinancialView
          filter={periodFilter}
          onNavigate={onNavigate}
          onExport={(type, fmt) => void handleExport(type, fmt)}
          exportingKey={exportingKey}
        />
      ) : (
        <>
      {/* Primary Stage 04 Financial Overview (5 Clickable Cards) */}
      <section aria-label="Financial overview">
        {financialError && (
          <div className="mb-4">
            <ErrorBanner
              message={financialError}
              onRetry={() => void loadPeriodAnalytics()}
            />
          </div>
        )}

        {loadingFinancial ? (
          <LoadingSkeleton variant="cards" />
        ) : financial ? (
          <div className="space-y-3">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              <FinancialSummaryCard
                title="Total Sales (Net)"
                value={formatLkr(salesNet)}
                subtitle={`${financial.sales?.issuedInvoiceCount ?? financial.issuedInvoiceCount} issued · ${financial.sales?.creditNoteCount ?? 0} adj.`}
                icon="sales"
                tone="blue"
                active={activeDrillDown === "sales"}
                onClick={() => toggleDrillDown("sales")}
                footer={
                  <span className="truncate block">
                    Orig: {formatLkr(salesOrig)} &middot; Adj: -
                    {formatLkr(salesAdj)}
                  </span>
                }
              />

              <FinancialSummaryCard
                title="Money Received"
                value={formatLkr(recNet)}
                subtitle={`Net Effective (${financial.receipts?.receiptCount ?? financial.receiptCount} receipts)`}
                icon="cash"
                tone="emerald"
                active={activeDrillDown === "receipts"}
                onClick={() => toggleDrillDown("receipts")}
                footer={
                  <span className="truncate block">
                    Same: {formatLkr(recSame)} &middot; Prev:{" "}
                    {formatLkr(recPrev)}
                  </span>
                }
              />

              <FinancialSummaryCard
                title="Outstanding Amount"
                value={formatLkr(outPeriod)}
                subtitle="Current balance on period invoices"
                icon="balance"
                tone="orange"
                active={activeDrillDown === "outstanding"}
                onClick={() => toggleDrillDown("outstanding")}
                footer={
                  <span className="truncate block">
                    Overall: {formatLkr(outOverall)}
                  </span>
                }
              />

              <FinancialSummaryCard
                title="Total Expenses"
                value={formatLkr(expTotal)}
                subtitle="Integrated cash disbursements"
                icon="payments"
                tone="navy"
                active={activeDrillDown === "expenses"}
                onClick={() => toggleDrillDown("expenses")}
                footer={
                  <span className="truncate block">
                    Op: {formatLkr(expOp)} &middot; Adv: {formatLkr(expAdv)} &middot; Sal: {formatLkr(expSal)}
                  </span>
                }
              />

              <FinancialSummaryCard
                title="Net Cash Flow"
                value={formatLkr(netCashFlow)}
                subtitle="Net Receipts − Cash Expenses"
                icon="documents"
                tone={isNegativeCashFlow ? "rose" : "navy"}
                active={activeDrillDown === "cash_flow"}
                onClick={() => toggleDrillDown("cash_flow")}
                footer={
                  <span className="truncate block">
                    Not profit or drawer balance
                  </span>
                }
              />
            </div>

            {/* Secondary Authoritative Details Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-2.5 text-xs text-slate-600">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                <span>
                  Overall Current Receivables:{" "}
                  <strong className="tabular-nums text-[#092547]">
                    {formatLkr(outOverall)}
                  </strong>{" "}
                  ({financial.outstanding?.overallOpenInvoicesCount ?? financial.openInvoicesCount} open)
                </span>
                <span>
                  Historical As-Of ({outHist?.asOfDate ?? financial.period?.asOfDate}):{" "}
                  {outHist?.available && outHist.total !== null ? (
                    <strong className="tabular-nums text-[#092547]">
                      {formatLkr(outHist.total)}
                    </strong>
                  ) : (
                    <strong className="text-amber-700">
                      Unavailable ({outHist?.unavailableReason ?? "Not supported"})
                    </strong>
                  )}
                </span>
                <span>
                  Customer Refund Liabilities:{" "}
                  <strong className="tabular-nums text-rose-700">
                    {formatLkr(refundLiab)}
                  </strong>
                </span>
                <span>
                  Approved Payroll Liability (non-cash):{" "}
                  <strong className="tabular-nums text-[#092547]">
                    {formatLkr(
                      financial.payroll?.approvedLiabilityTotal ??
                        financial.payrollApprovedLiabilityTotal
                    )}
                  </strong>
                </span>
              </div>

              <button
                type="button"
                aria-expanded={showReceiptsBreakdown}
                onClick={() => setShowReceiptsBreakdown((v) => !v)}
                className="text-xs font-bold text-[#124f8c] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c]"
              >
                {showReceiptsBreakdown
                  ? "Hide Receipts Breakdown"
                  : "Show Receipts Breakdown"}
              </button>
            </div>

            {showReceiptsBreakdown && (
              <div className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 text-xs sm:grid-cols-3 lg:grid-cols-6">
                <div>
                  <span className="text-slate-500">Gross Receipts:</span>
                  <p className="mt-0.5 font-bold tabular-nums text-[#092547]">
                    {formatLkr(recGross)}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Same-Period (Gross):</span>
                  <p className="mt-0.5 font-bold tabular-nums text-slate-700">
                    {formatLkr(recSame)}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Prev. Invoices (Gross):</span>
                  <p className="mt-0.5 font-bold tabular-nums text-slate-700">
                    {formatLkr(recPrev)}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Entry Reversals:</span>
                  <p className="mt-0.5 font-bold tabular-nums text-amber-700">
                    -{formatLkr(recRev)}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Cash Refunds:</span>
                  <p className="mt-0.5 font-bold tabular-nums text-rose-700">
                    -{formatLkr(recRef)}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Net Effective Receipts:</span>
                  <p className="mt-0.5 font-extrabold tabular-nums text-emerald-700">
                    {formatLkr(recNet)}
                  </p>
                </div>
              </div>
            )}
          </div>
        ) : null}
      </section>

      {/* Active Drill-Down Panel */}
      {activeDrillDown && (
        <TransactionDrillDown
          topic={activeDrillDown}
          periodFilter={periodFilter}
          expenseCategories={expenseCategoryNames}
          onClose={() => setActiveDrillDown(null)}
          onSelectInvoice={onSelectInvoice}
        />
      )}

      {/* Sub-view Tabs & Exports */}
      <section className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:flex-row lg:items-center">
        <div className="inline-flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
          {(
            [
              ["overview", "Today & Invoices"],
              ["financial", "Daily Summary & Charts"],
              ["operations", "Operations & Production"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setReportTab(id)}
              className={`rounded-lg px-4 py-2 text-xs font-extrabold transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c] motion-reduce:transition-none ${
                reportTab === id
                  ? "bg-[#092547] text-white"
                  : "text-slate-600 hover:text-[#092547]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {(["summary", "invoices", "production"] as GeneralExportType[]).map(
            (type) => (
              <div
                key={type}
                className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1"
              >
                <span className="font-bold capitalize text-slate-600">
                  {type}:
                </span>
                {(["csv", "xlsx", "pdf"] as ReportExportFormat[]).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    disabled={exportingKey === `${type}-${fmt}`}
                    onClick={() => void handleExport(type, fmt)}
                    className="rounded px-1.5 py-0.5 font-extrabold uppercase text-[#124f8c] hover:bg-blue-50 disabled:opacity-50"
                  >
                    {exportingKey === `${type}-${fmt}` ? "..." : fmt}
                  </button>
                ))}
              </div>
            )
          )}
        </div>
      </section>

      {/* Tab Content */}
      {reportTab === "financial" ? (
        <div className="space-y-6">
          <FinancialCharts trends={trends} loading={loadingTrends} />

          {financial?.dailySummary && (
            <DailyFinancialSummaryTable
              dailySummary={financial.dailySummary}
              isAllTime={financial.period?.isAllTime ?? false}
              onPageChange={(nextPage) =>
                updatePeriodFilter((prev) => ({ ...prev, dailyPage: nextPage }))
              }
              onViewDay={(businessDate) => {
                updatePeriodFilter({
                  preset: "specific_date",
                  date: businessDate,
                  dailyPage: 1,
                });
                setActiveDrillDown("cash_flow");
              }}
            />
          )}

          {financial && (
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h3 className="text-sm font-bold text-[#092547]">
                  Cashier Collections &amp; Physical Movement
                </h3>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-400">
                        <th className="py-2">Cashier</th>
                        <th className="py-2 text-right">Receipts</th>
                        <th className="py-2 text-right">Physical Cash</th>
                      </tr>
                    </thead>
                    <tbody>
                      {financial.cashierCollections.map((c) => (
                        <tr key={c.userId} className="border-b border-slate-100">
                          <td className="py-2 font-bold text-[#092547]">
                            {c.fullName}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {c.receiptCount}
                          </td>
                          <td className="py-2 text-right font-extrabold tabular-nums text-emerald-700">
                            {formatLkr(c.physicalCashMovement)}
                          </td>
                        </tr>
                      ))}
                      {financial.cashierCollections.length === 0 && (
                        <tr>
                          <td
                            colSpan={3}
                            className="py-4 text-center text-slate-400"
                          >
                            No cashier receipts in range.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h3 className="text-sm font-bold text-[#092547]">
                  Integrated Expense Category Totals
                </h3>
                <div className="mt-3 space-y-2 text-xs">
                  {(financial.expenses?.categories ?? []).length === 0 ? (
                    <p className="text-slate-400">
                      No expenses recorded in range.
                    </p>
                  ) : (
                    (financial.expenses?.categories ?? []).map((cat) => (
                      <div
                        key={cat.category}
                        className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2"
                      >
                        <span className="font-bold text-[#092547]">
                          {cat.category}
                        </span>
                        <span className="font-extrabold tabular-nums text-[#c75d06]">
                          {formatLkr(cat.totalAmount)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      ) : reportTab === "operations" ? (
        operationsError ? (
          <ErrorBanner
            message={operationsError}
            onRetry={() => void loadPeriodAnalytics()}
          />
        ) : operations ? (
          <div className="space-y-6">
            <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <p className="text-[11px] font-bold uppercase text-slate-400">
                  Approved Production
                </p>
                <h3 className="mt-2 text-2xl font-extrabold text-[#092547]">
                  {operations.approvedProductionTotalM3} m³
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Approved operational logs only
                </p>
              </article>
              <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <p className="text-[11px] font-bold uppercase text-slate-400">
                  Approved Worker Hours
                </p>
                <h3 className="mt-2 text-2xl font-extrabold text-[#124f8c]">
                  {operations.approvedWorkerHours} h
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {operations.approvedAttendanceDays} shifts (
                  {operations.approvedOvertimeHours} h OT)
                </p>
              </article>
              <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <p className="text-[11px] font-bold uppercase text-slate-400">
                  Approved Machine Hours
                </p>
                <h3 className="mt-2 text-2xl font-extrabold text-emerald-700">
                  {operations.approvedMachineHours} h
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Downtime: {operations.approvedMachineDowntimeMinutes} mins
                </p>
              </article>
              <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <p className="text-[11px] font-bold uppercase text-slate-400">
                  Pending Approvals
                </p>
                <h3 className="mt-2 text-2xl font-extrabold text-amber-700">
                  {totalPendingApprovals}
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Att: {operations.pendingApprovalCounts.attendance} &middot;
                  Mach: {operations.pendingApprovalCounts.machineLogs} &middot;
                  Prod: {operations.pendingApprovalCounts.productionLogs}
                </p>
              </article>
            </section>

            <div className="grid gap-6 lg:grid-cols-2">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h3 className="text-sm font-bold text-[#092547]">
                  Approved Production by Material
                </h3>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-400">
                        <th className="py-2">Material</th>
                        <th className="py-2 text-right">Batches</th>
                        <th className="py-2 text-right">Volume (m³)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {operations.productionByMaterial.map((pm) => (
                        <tr
                          key={pm.materialName}
                          className="border-b border-slate-100"
                        >
                          <td className="py-2 font-bold text-[#092547]">
                            {pm.materialName}
                          </td>
                          <td className="py-2 text-right">{pm.entryCount}</td>
                          <td className="py-2 text-right font-extrabold">
                            {pm.totalQuantityM3}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h3 className="text-sm font-bold text-[#092547]">
                  Machine Utilization Summary
                </h3>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-400">
                        <th className="py-2">Machine</th>
                        <th className="py-2 text-right">Run Hours</th>
                        <th className="py-2 text-right">Downtime (m)</th>
                        <th className="py-2 text-right">Utilization</th>
                      </tr>
                    </thead>
                    <tbody>
                      {operations.machineSummary.map((ms) => (
                        <tr
                          key={ms.machineName}
                          className="border-b border-slate-100"
                        >
                          <td className="py-2 font-bold text-[#092547]">
                            {ms.machineName}
                          </td>
                          <td className="py-2 text-right font-bold">
                            {ms.netOperatingHours}
                          </td>
                          <td className="py-2 text-right">
                            {ms.downtimeMinutes}
                          </td>
                          <td className="py-2 text-right">
                            {ms.utilizationPercent ? `${ms.utilizationPercent}%` : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <LoadingSkeleton rows={4} variant="table" />
        )
      ) : (
        <>
          <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <article className="stat-card relative rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <span className="stat-icon stat-blue">
                  <Icon name="sales" className="h-5 w-5" />
                </span>
              </div>
              <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400">
                Today&apos;s Sales ({overview?.businessDate ?? "Colombo"})
              </p>
              <h3 className="mt-2 text-2xl font-extrabold tabular-nums text-[#092547]">
                {loadingOverview
                  ? "..."
                  : formatLkr(overview?.todayBilledTotal ?? "0.00")}
              </h3>
              <p className="mt-1.5 text-xs text-slate-500">
                {overview
                  ? `${overview.todayInvoiceCount} issued today`
                  : "Loading..."}
              </p>
            </article>

            <article className="stat-card relative rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <span className="stat-icon stat-green">
                  <Icon name="cash" className="h-5 w-5" />
                </span>
              </div>
              <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400">
                Today&apos;s Net Cash Collected
              </p>
              <h3 className="mt-2 text-2xl font-extrabold tabular-nums text-emerald-700">
                {loadingOverview
                  ? "..."
                  : formatLkr(overview?.todayCashCollected ?? "0.00")}
              </h3>
              <p className="mt-1.5 text-xs text-slate-500">
                {overview
                  ? `${overview.todayReceiptCount} cash receipts today`
                  : "Loading..."}
              </p>
            </article>

            <article className="stat-card relative rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <span className="stat-icon stat-orange">
                  <Icon name="balance" className="h-5 w-5" />
                </span>
              </div>
              <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400">
                Total Customer Receivables
              </p>
              <h3 className="mt-2 text-2xl font-extrabold tabular-nums text-[#e77418]">
                {loadingOverview
                  ? "..."
                  : formatLkr(overview?.totalOutstandingBalance ?? "0.00")}
              </h3>
              <p className="mt-1.5 text-xs text-slate-500">
                {overview
                  ? `${overview.openInvoicesCount} unpaid/partial invoices`
                  : "Loading..."}
              </p>
            </article>

            <article className="stat-card relative rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <span className="stat-icon stat-navy">
                  <Icon name="documents" className="h-5 w-5" />
                </span>
              </div>
              <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-400">
                Total Issued Invoices
              </p>
              <h3 className="mt-2 text-2xl font-extrabold tabular-nums text-[#092547]">
                {loadingOverview
                  ? "..."
                  : String(overview?.totalIssuedInvoicesCount ?? 0)}
              </h3>
              <p className="mt-1.5 text-xs text-slate-500">
                Immutable historical ledger
              </p>
            </article>
          </section>

          <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
            <div className="flex flex-col gap-3 border-b border-slate-100 p-6 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-extrabold text-[#092547]">
                  Recent Invoices &amp; Balances
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Real-time persisted invoices including partially paid and fully settled sales.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenHistory}
                className="text-sm font-bold text-[#124f8c] hover:underline"
              >
                View All &rarr;
              </button>
            </div>

            {loadingOverview ? (
              <LoadingSkeleton rows={4} variant="table" />
            ) : invoices.length === 0 ? (
              <p className="p-8 text-center text-sm font-semibold text-slate-500">
                No issued invoices recorded in the database yet.
              </p>
            ) : (
              <>
                <div className="divide-y divide-slate-100 md:hidden">
                  {invoices.map((inv) => (
                    <div key={inv.id} className="space-y-2 p-4">
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-[#124f8c]">
                          {inv.invoiceNumber}
                        </span>
                        <span className="text-xs font-bold text-slate-500">
                          {inv.paymentStatus.replace("_", " ")}
                        </span>
                      </div>
                      <p className="text-sm font-bold text-[#092547]">
                        {inv.customerName} &middot; {inv.customerPhone}
                      </p>
                      <div className="flex justify-between text-xs">
                        <span>Total: {formatLkr(inv.grandTotal)}</span>
                        <span className="font-bold text-[#e77418]">
                          Due: {formatLkr(inv.balanceDue)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectInvoice(inv.id)}
                        className="w-full rounded-xl bg-[#edf3fa] py-2 text-xs font-bold text-[#124f8c]"
                      >
                        Inspect / Print
                      </button>
                    </div>
                  ))}
                </div>

                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full border-collapse text-left">
                    <thead>
                      <tr className="bg-[#f8fafc]">
                        <th>Invoice No.</th>
                        <th>Customer</th>
                        <th>Issued</th>
                        <th className="text-right">Total</th>
                        <th className="text-right">Paid</th>
                        <th className="text-right">Balance Due</th>
                        <th>Status</th>
                        <th className="text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoices.map((inv) => (
                        <tr
                          key={inv.id}
                          className="border-t border-slate-100 transition hover:bg-slate-50/70"
                        >
                          <td className="font-extrabold text-[#124f8c]">
                            {inv.invoiceNumber}
                          </td>
                          <td>
                            <p className="font-bold text-[#092547]">
                              {inv.customerName}
                            </p>
                            <p className="text-[11px] text-slate-400">
                              {inv.customerPhone} &middot; {inv.customerLocation}
                            </p>
                          </td>
                          <td className="text-slate-500">
                            {formatColomboDateTime(inv.issuedAt)}
                          </td>
                          <td className="text-right font-bold tabular-nums text-[#092547]">
                            {formatLkr(inv.grandTotal)}
                          </td>
                          <td className="text-right font-bold tabular-nums text-emerald-700">
                            {formatLkr(inv.paidAmount)}
                          </td>
                          <td className="text-right font-extrabold tabular-nums text-[#e77418]">
                            {formatLkr(inv.balanceDue)}
                          </td>
                          <td>
                            <span
                              className={`status ${
                                inv.paymentStatus === "PAID"
                                  ? "status-paid"
                                  : inv.paymentStatus === "PARTIALLY_PAID"
                                    ? "status-partial"
                                    : "status-due"
                              }`}
                            >
                              <span />
                              {inv.paymentStatus.replace("_", " ")}
                            </span>
                          </td>
                          <td className="text-right">
                            <button
                              type="button"
                              onClick={() => onSelectInvoice(inv.id)}
                              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-[#124f8c] transition hover:bg-[#edf3fa]"
                            >
                              Inspect / Print
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </>
      )}
        </>
      )}
    </div>
  );
}
