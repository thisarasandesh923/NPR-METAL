import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../../../api/client.ts";
import {
  fetchCashFlowDrillDown,
  fetchExpensesDrillDown,
  fetchOutstandingDrillDown,
  fetchReceiptsDrillDown,
  fetchSalesDrillDown,
} from "../../../api/operations.ts";
import { Icon } from "../../../components/ui/Icon.tsx";
import { Pagination } from "../../../components/ui/Pagination.tsx";
import {
  EmptyState,
  ErrorBanner,
  LoadingSkeleton,
} from "../../../components/ui/StateFeedback.tsx";
import type {
  CashFlowDrillDownResult,
  ExpensesDrillDownResult,
  OutstandingDrillDownMode,
  OutstandingDrillDownResult,
  ReceiptsDrillDownResult,
  ReportingPeriodFilterState,
  SalesDrillDownResult,
} from "../../../types/operations.ts";
import {
  formatColomboDateTime,
  formatLkr,
} from "../../../utils/formatters.ts";

export type DrillDownTopic =
  | "sales"
  | "receipts"
  | "outstanding"
  | "expenses"
  | "cash_flow";

interface TransactionDrillDownProps {
  topic: DrillDownTopic;
  periodFilter: ReportingPeriodFilterState;
  expenseCategories?: string[];
  onClose: () => void;
  onSelectInvoice: (invoiceId: number) => void;
}

const TOPIC_TITLES: Record<DrillDownTopic, string> = {
  sales: "Total Sales — Transaction Drill-Down",
  receipts: "Money Received — Receipts & Adjustments Drill-Down",
  outstanding: "Outstanding Receivables — Open Invoices Drill-Down",
  expenses: "Total Expenses — Disbursements Drill-Down",
  cash_flow: "Net Cash Flow — Inflow & Outflow Reconciliation",
};

export function TransactionDrillDown({
  topic,
  periodFilter,
  expenseCategories = [],
  onClose,
  onSelectInvoice,
}: TransactionDrillDownProps) {
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");

  // Topic-specific filters
  const [salesEventType, setSalesEventType] = useState<
    "ALL" | "INVOICE" | "CREDIT_NOTE"
  >("ALL");
  const [receiptTxType, setReceiptTxType] = useState<
    "ALL" | "PAYMENT" | "ENTRY_REVERSAL" | "CASH_REFUND"
  >("ALL");
  const [receiptScope, setReceiptScope] = useState<
    "ALL" | "SAME_PERIOD" | "PREVIOUS_INVOICE"
  >("ALL");
  const [outstandingMode, setOutstandingMode] =
    useState<OutstandingDrillDownMode>("period_invoices");
  const [outstandingStatus, setOutstandingStatus] = useState<
    "ALL" | "UNPAID" | "PARTIAL"
  >("ALL");
  const [expenseCategory, setExpenseCategory] = useState("ALL");
  const [cashFlowDirection, setCashFlowDirection] = useState<
    "ALL" | "INFLOW" | "OUTFLOW"
  >("ALL");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [salesData, setSalesData] = useState<SalesDrillDownResult | null>(null);
  const [receiptsData, setReceiptsData] =
    useState<ReceiptsDrillDownResult | null>(null);
  const [outstandingData, setOutstandingData] =
    useState<OutstandingDrillDownResult | null>(null);
  const [expensesData, setExpensesData] =
    useState<ExpensesDrillDownResult | null>(null);
  const [cashFlowData, setCashFlowData] =
    useState<CashFlowDrillDownResult | null>(null);

  const reqSeqRef = useRef(0);

  // Reset pagination & search when topic or period changes
  useEffect(() => {
    setPage(1);
    setSearchInput("");
    setAppliedSearch("");
    setSalesEventType("ALL");
    setReceiptTxType("ALL");
    setReceiptScope("ALL");
    setOutstandingMode("period_invoices");
    setOutstandingStatus("ALL");
    setExpenseCategory("ALL");
    setCashFlowDirection("ALL");
  }, [
    topic,
    periodFilter.preset,
    periodFilter.date,
    periodFilter.dateFrom,
    periodFilter.dateTo,
  ]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const loadDrillDown = useCallback(
    async (signal?: AbortSignal) => {
      const seq = ++reqSeqRef.current;
      setLoading(true);
      setError(null);

      const baseParams = {
        preset: periodFilter.preset,
        date: periodFilter.date,
        dateFrom: periodFilter.dateFrom,
        dateTo: periodFilter.dateTo,
        page,
        pageSize: 20,
        search: appliedSearch || undefined,
      };

      try {
        if (topic === "sales") {
          const res = await fetchSalesDrillDown(
            { ...baseParams, eventType: salesEventType },
            signal
          );
          if (reqSeqRef.current === seq) setSalesData(res);
        } else if (topic === "receipts") {
          const res = await fetchReceiptsDrillDown(
            {
              ...baseParams,
              transactionType: receiptTxType,
              collectionScope: receiptScope,
            },
            signal
          );
          if (reqSeqRef.current === seq) setReceiptsData(res);
        } else if (topic === "outstanding") {
          const res = await fetchOutstandingDrillDown(
            {
              ...baseParams,
              mode: outstandingMode,
              statusFilter: outstandingStatus,
            },
            signal
          );
          if (reqSeqRef.current === seq) setOutstandingData(res);
        } else if (topic === "expenses") {
          const res = await fetchExpensesDrillDown(
            { ...baseParams, category: expenseCategory },
            signal
          );
          if (reqSeqRef.current === seq) setExpensesData(res);
        } else {
          const res = await fetchCashFlowDrillDown(
            { ...baseParams, flowDirection: cashFlowDirection },
            signal
          );
          if (reqSeqRef.current === seq) setCashFlowData(res);
        }
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        if (reqSeqRef.current === seq) {
          setError(
            err instanceof ApiError
              ? err.message
              : "Failed to load transaction drill-down."
          );
        }
      } finally {
        if (reqSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [
      topic,
      periodFilter.preset,
      periodFilter.date,
      periodFilter.dateFrom,
      periodFilter.dateTo,
      page,
      appliedSearch,
      salesEventType,
      receiptTxType,
      receiptScope,
      outstandingMode,
      outstandingStatus,
      expenseCategory,
      cashFlowDirection,
    ]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadDrillDown(controller.signal);
    return () => controller.abort();
  }, [loadDrillDown]);

  const hasActiveFilter =
    Boolean(appliedSearch) ||
    (topic === "sales" && salesEventType !== "ALL") ||
    (topic === "receipts" &&
      (receiptTxType !== "ALL" || receiptScope !== "ALL")) ||
    (topic === "outstanding" && outstandingStatus !== "ALL") ||
    (topic === "expenses" && expenseCategory !== "ALL") ||
    (topic === "cash_flow" && cashFlowDirection !== "ALL");

  return (
    <section
      aria-label={TOPIC_TITLES[topic]}
      className="rounded-2xl border-2 border-[#124f8c]/25 bg-white shadow-md"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-4">
        <div>
          <h3 className="text-base font-extrabold text-[#092547]">
            {TOPIC_TITLES[topic]}
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Authoritative snapshot reconciliation &middot; Deterministic ordering
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close drill-down"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 transition duration-150 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c] motion-reduce:transition-none"
        >
          <Icon name="close" className="h-3.5 w-3.5" />
          Close
        </button>
      </div>

      {/* Search & Topic Filters */}
      <div className="flex flex-wrap items-end gap-3 border-b border-slate-200 px-5 py-3.5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setAppliedSearch(searchInput.trim());
          }}
          className="flex flex-1 min-w-[220px] items-center gap-2"
        >
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={
              topic === "expenses"
                ? "Search ref, description, worker, staff..."
                : topic === "cash_flow"
                  ? "Search reference, category, description..."
                  : "Search invoice/receipt ref, customer, phone..."
            }
            className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-[#092547] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c]"
          />
          <button
            type="submit"
            className="rounded-lg bg-[#092547] px-3 py-1.5 text-xs font-bold text-white transition duration-150 hover:bg-[#124f8c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c] motion-reduce:transition-none"
          >
            Search
          </button>
          {appliedSearch && (
            <button
              type="button"
              onClick={() => {
                setSearchInput("");
                setAppliedSearch("");
                setPage(1);
              }}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Clear
            </button>
          )}
        </form>

        {topic === "sales" && (
          <select
            aria-label="Filter sales event type"
            value={salesEventType}
            onChange={(e) => {
              setSalesEventType(e.target.value as typeof salesEventType);
              setPage(1);
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#092547]"
          >
            <option value="ALL">All Sales Events</option>
            <option value="INVOICE">Original Invoices</option>
            <option value="CREDIT_NOTE">Credit Notes / Cancellations</option>
          </select>
        )}

        {topic === "receipts" && (
          <>
            <select
              aria-label="Filter receipt transaction type"
              value={receiptTxType}
              onChange={(e) => {
                setReceiptTxType(e.target.value as typeof receiptTxType);
                setPage(1);
              }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#092547]"
            >
              <option value="ALL">All Transactions</option>
              <option value="PAYMENT">Cash Payments</option>
              <option value="ENTRY_REVERSAL">Entry Reversals</option>
              <option value="CASH_REFUND">Cash Refunds</option>
            </select>
            <select
              aria-label="Filter collection period scope"
              value={receiptScope}
              onChange={(e) => {
                setReceiptScope(e.target.value as typeof receiptScope);
                setPage(1);
              }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#092547]"
            >
              <option value="ALL">All Collection Scopes</option>
              <option value="SAME_PERIOD">Same-Period Invoices</option>
              <option value="PREVIOUS_INVOICE">Previous Invoices</option>
            </select>
          </>
        )}

        {topic === "outstanding" && (
          <>
            <select
              aria-label="Outstanding mode"
              value={outstandingMode}
              onChange={(e) => {
                setOutstandingMode(e.target.value as OutstandingDrillDownMode);
                setPage(1);
              }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#092547]"
            >
              <option value="period_invoices">
                Period Invoices (Current Balance)
              </option>
              <option value="overall_current">
                Overall Current Receivables
              </option>
              <option value="historical_as_of">
                Historical As-Of Period End
              </option>
            </select>
            <select
              aria-label="Filter invoice payment status"
              value={outstandingStatus}
              onChange={(e) => {
                setOutstandingStatus(e.target.value as typeof outstandingStatus);
                setPage(1);
              }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#092547]"
            >
              <option value="ALL">Unpaid &amp; Partial</option>
              <option value="UNPAID">Unpaid Only</option>
              <option value="PARTIAL">Partial Only</option>
            </select>
          </>
        )}

        {topic === "expenses" && (
          <select
            aria-label="Filter expense category"
            value={expenseCategory}
            onChange={(e) => {
              setExpenseCategory(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#092547]"
          >
            <option value="ALL">All Categories</option>
            {expenseCategories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        )}

        {topic === "cash_flow" && (
          <select
            aria-label="Filter cash flow direction"
            value={cashFlowDirection}
            onChange={(e) => {
              setCashFlowDirection(e.target.value as typeof cashFlowDirection);
              setPage(1);
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#092547]"
          >
            <option value="ALL">Inflows &amp; Outflows</option>
            <option value="INFLOW">Inflows Only</option>
            <option value="OUTFLOW">Outflows Only</option>
          </select>
        )}
      </div>

      {/* Body */}
      <div className="p-5">
        {error && (
          <ErrorBanner message={error} onRetry={() => void loadDrillDown()} />
        )}

        {loading && !error && <LoadingSkeleton rows={5} variant="table" />}

        {/* SALES */}
        {!loading && !error && topic === "sales" && salesData && (
          <>
            <div className="mb-4 grid gap-3 rounded-xl bg-slate-50 p-3.5 text-xs sm:grid-cols-3">
              <div>
                <span className="text-slate-500">Period Original Sales:</span>{" "}
                <strong className="tabular-nums text-[#092547]">
                  {formatLkr(salesData.totals.unfilteredOriginalSales)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Credit Notes / Cancellations:</span>{" "}
                <strong className="tabular-nums text-rose-700">
                  -{formatLkr(salesData.totals.unfilteredCreditNotes)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">
                  {hasActiveFilter ? "Filtered Net Contribution:" : "Authoritative Net Sales:"}
                </span>{" "}
                <strong className="tabular-nums text-[#124f8c]">
                  {formatLkr(
                    hasActiveFilter
                      ? salesData.totals.filteredNetSales
                      : salesData.totals.unfilteredNetSales
                  )}
                </strong>
              </div>
            </div>

            {salesData.rows.length === 0 ? (
              <EmptyState
                title="No matching sales events"
                description="No invoices or credit notes matched the current filter."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                      <th className="py-2.5 pr-3">Event</th>
                      <th className="py-2.5 pr-3">Reference</th>
                      <th className="py-2.5 pr-3">Date / Time</th>
                      <th className="py-2.5 pr-3">Customer</th>
                      <th className="py-2.5 pr-3 text-right">Invoice Total</th>
                      <th className="py-2.5 pr-3 text-right">Paid</th>
                      <th className="py-2.5 pr-3 text-right">Balance</th>
                      <th className="py-2.5 pr-3 text-right">Net Impact</th>
                      <th className="py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {salesData.rows.map((row) => (
                      <tr key={row.eventId} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              row.eventType === "CREDIT_NOTE"
                                ? "bg-rose-100 text-rose-800"
                                : "bg-blue-50 text-[#124f8c]"
                            }`}
                          >
                            {row.eventType === "CREDIT_NOTE"
                              ? "CREDIT NOTE"
                              : row.invoiceStatus}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 font-bold text-[#092547]">
                          {row.referenceNumber}
                          {row.eventType === "CREDIT_NOTE" && (
                            <div className="text-[10px] font-normal text-slate-500">
                              On {row.invoiceNumber}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600 tabular-nums">
                          {formatColomboDateTime(row.eventAt)}
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-[#092547]">
                            {row.customerName}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {row.customerPhone}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 text-right tabular-nums">
                          {formatLkr(row.originalInvoiceAmount)}
                        </td>
                        <td className="py-2.5 pr-3 text-right tabular-nums text-emerald-700">
                          {formatLkr(row.paidAmount)}
                        </td>
                        <td className="py-2.5 pr-3 text-right tabular-nums text-slate-700">
                          {formatLkr(row.outstandingBalance)}
                        </td>
                        <td
                          className={`py-2.5 pr-3 text-right font-bold tabular-nums ${
                            row.netContribution.startsWith("-")
                              ? "text-rose-700"
                              : "text-[#092547]"
                          }`}
                        >
                          {formatLkr(row.netContribution)}
                        </td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => onSelectInvoice(row.invoiceId)}
                            className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-[#124f8c] hover:bg-blue-50"
                          >
                            View Invoice
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pagination
              page={salesData.pagination.page}
              pageSize={salesData.pagination.pageSize}
              totalItems={salesData.pagination.totalItems}
              totalPages={salesData.pagination.totalPages}
              onPageChange={setPage}
              itemLabel="events"
            />
          </>
        )}

        {/* RECEIPTS */}
        {!loading && !error && topic === "receipts" && receiptsData && (
          <>
            <div className="mb-4 grid gap-3 rounded-xl bg-slate-50 p-3.5 text-xs sm:grid-cols-4">
              <div>
                <span className="text-slate-500">Gross Receipts:</span>{" "}
                <strong className="tabular-nums text-[#092547]">
                  {formatLkr(receiptsData.totals.unfilteredGrossReceipts)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Entry Reversals:</span>{" "}
                <strong className="tabular-nums text-amber-700">
                  -{formatLkr(receiptsData.totals.unfilteredEntryReversals)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Cash Refunds:</span>{" "}
                <strong className="tabular-nums text-rose-700">
                  -{formatLkr(receiptsData.totals.unfilteredCashRefunds)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">
                  {hasActiveFilter ? "Filtered Net Receipts:" : "Net Effective Receipts:"}
                </span>{" "}
                <strong className="tabular-nums text-emerald-700">
                  {formatLkr(
                    hasActiveFilter
                      ? receiptsData.totals.filteredNetEffectiveReceipts
                      : receiptsData.totals.unfilteredNetEffectiveReceipts
                  )}
                </strong>
              </div>
            </div>

            {receiptsData.rows.length === 0 ? (
              <EmptyState
                title="No matching receipt transactions"
                description="No payments, reversals, or refunds matched the current filter."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                      <th className="py-2.5 pr-3">Type</th>
                      <th className="py-2.5 pr-3">Reference</th>
                      <th className="py-2.5 pr-3">Date / Time</th>
                      <th className="py-2.5 pr-3">Invoice / Customer</th>
                      <th className="py-2.5 pr-3">Classification</th>
                      <th className="py-2.5 pr-3">Recorded By</th>
                      <th className="py-2.5 pr-3 text-right">Amount</th>
                      <th className="py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {receiptsData.rows.map((row) => (
                      <tr key={row.eventId} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              row.eventType === "PAYMENT"
                                ? "bg-emerald-50 text-emerald-800"
                                : row.eventType === "ENTRY_REVERSAL"
                                  ? "bg-amber-50 text-amber-800"
                                  : "bg-rose-100 text-rose-800"
                            }`}
                          >
                            {row.eventType}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 font-bold text-[#092547]">
                          {row.referenceNumber}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600 tabular-nums">
                          {formatColomboDateTime(row.eventAt)}
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-[#092547]">
                            {row.invoiceNumber} &middot; {row.customerName}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {row.customerPhone}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 text-[11px] font-semibold text-slate-600">
                          {row.collectionClassification === "SAME_PERIOD"
                            ? "Same-Period"
                            : row.collectionClassification === "PREVIOUS_INVOICE"
                              ? "Previous Invoice"
                              : `Adj. (${row.originalPaymentReceipt ?? "Receipt"})`}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-700">
                          {row.recordedByName}
                        </td>
                        <td
                          className={`py-2.5 pr-3 text-right font-bold tabular-nums ${
                            row.signedAmount.startsWith("-")
                              ? "text-rose-700"
                              : "text-emerald-700"
                          }`}
                        >
                          {formatLkr(row.signedAmount)}
                        </td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => onSelectInvoice(row.invoiceId)}
                            className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-[#124f8c] hover:bg-blue-50"
                          >
                            View Invoice
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pagination
              page={receiptsData.pagination.page}
              pageSize={receiptsData.pagination.pageSize}
              totalItems={receiptsData.pagination.totalItems}
              totalPages={receiptsData.pagination.totalPages}
              onPageChange={setPage}
              itemLabel="transactions"
            />
          </>
        )}

        {/* OUTSTANDING */}
        {!loading && !error && topic === "outstanding" && outstandingData && (
          <>
            {!outstandingData.available ? (
              <ErrorBanner
                message={
                  outstandingData.unavailableReason ??
                  "Historical as-of balance reconstruction is unavailable for this period."
                }
              />
            ) : (
              <>
                <div className="mb-4 grid gap-3 rounded-xl bg-slate-50 p-3.5 text-xs sm:grid-cols-3">
                  <div>
                    <span className="text-slate-500">Selected Mode:</span>{" "}
                    <strong className="text-[#092547]">
                      {outstandingData.mode === "period_invoices"
                        ? "Period Invoices (Current)"
                        : outstandingData.mode === "overall_current"
                          ? "Overall Current Receivables"
                          : `Historical As-Of ${outstandingData.asOfDate}`}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">
                      {hasActiveFilter ? "Filtered Outstanding:" : "Mode Total Outstanding:"}
                    </span>{" "}
                    <strong className="tabular-nums text-[#c75d06]">
                      {formatLkr(
                        hasActiveFilter
                          ? outstandingData.totals.filteredTotal
                          : outstandingData.totals.unfilteredTotal
                      )}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Customer Refund Liabilities:</span>{" "}
                    <strong className="tabular-nums text-rose-700">
                      {formatLkr(outstandingData.totals.customerRefundLiabilities)}
                    </strong>
                  </div>
                </div>

                {outstandingData.rows.length === 0 ? (
                  <EmptyState
                    title="No outstanding invoices"
                    description="No unpaid or partial invoices matched this mode and filter."
                  />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[780px] text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                          <th className="py-2.5 pr-3">Invoice</th>
                          <th className="py-2.5 pr-3">Issued</th>
                          <th className="py-2.5 pr-3">Customer</th>
                          <th className="py-2.5 pr-3">Status</th>
                          <th className="py-2.5 pr-3 text-right">Grand Total</th>
                          <th className="py-2.5 pr-3 text-right">Net Paid</th>
                          <th className="py-2.5 pr-3 text-right">Balance Due</th>
                          <th className="py-2.5 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {outstandingData.rows.map((row) => (
                          <tr key={row.invoiceId} className="hover:bg-slate-50">
                            <td className="py-2.5 pr-3 font-bold text-[#092547]">
                              {row.invoiceNumber}
                            </td>
                            <td className="py-2.5 pr-3 text-slate-600 tabular-nums">
                              {formatColomboDateTime(row.issuedAt)}
                            </td>
                            <td className="py-2.5 pr-3">
                              <div className="font-semibold text-[#092547]">
                                {row.customerName}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                {row.customerPhone}
                              </div>
                            </td>
                            <td className="py-2.5 pr-3">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  row.paymentStatus === "UNPAID"
                                    ? "bg-rose-100 text-rose-800"
                                    : "bg-amber-100 text-amber-800"
                                }`}
                              >
                                {row.paymentStatus}
                              </span>
                            </td>
                            <td className="py-2.5 pr-3 text-right tabular-nums">
                              {formatLkr(row.grandTotal)}
                            </td>
                            <td className="py-2.5 pr-3 text-right tabular-nums text-emerald-700">
                              {formatLkr(row.netPaid)}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-bold tabular-nums text-[#c75d06]">
                              {formatLkr(row.balanceDue)}
                            </td>
                            <td className="py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => onSelectInvoice(row.invoiceId)}
                                className="rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-[#124f8c] hover:bg-blue-50"
                              >
                                View Invoice
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <Pagination
                  page={outstandingData.pagination.page}
                  pageSize={outstandingData.pagination.pageSize}
                  totalItems={outstandingData.pagination.totalItems}
                  totalPages={outstandingData.pagination.totalPages}
                  onPageChange={setPage}
                  itemLabel="invoices"
                />
              </>
            )}
          </>
        )}

        {/* EXPENSES */}
        {!loading && !error && topic === "expenses" && expensesData && (
          <>
            <div className="mb-4 grid gap-3 rounded-xl bg-slate-50 p-3.5 text-xs sm:grid-cols-4">
              <div>
                <span className="text-slate-500">Operational:</span>{" "}
                <strong className="tabular-nums text-[#092547]">
                  {formatLkr(expensesData.totals.unfilteredOperationalExpenses)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Salary Advances:</span>{" "}
                <strong className="tabular-nums text-[#092547]">
                  {formatLkr(expensesData.totals.unfilteredSalaryAdvances)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Net Salary Payments:</span>{" "}
                <strong className="tabular-nums text-[#092547]">
                  {formatLkr(expensesData.totals.unfilteredSalaryPayments)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">
                  {hasActiveFilter ? "Filtered Expenses:" : "Total Cash Expenses:"}
                </span>{" "}
                <strong className="tabular-nums text-[#c75d06]">
                  {formatLkr(
                    hasActiveFilter
                      ? expensesData.totals.filteredTotalCashExpenses
                      : expensesData.totals.unfilteredTotalCashExpenses
                  )}
                </strong>
              </div>
            </div>

            {expensesData.rows.length === 0 ? (
              <EmptyState
                title="No matching expense records"
                description="No operational expenses, advances, or salary disbursements matched this filter."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                      <th className="py-2.5 pr-3">Reference</th>
                      <th className="py-2.5 pr-3">Date</th>
                      <th className="py-2.5 pr-3">Category</th>
                      <th className="py-2.5 pr-3">Description</th>
                      <th className="py-2.5 pr-3">Worker</th>
                      <th className="py-2.5 pr-3">Recorded By</th>
                      <th className="py-2.5 text-right">Effective Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {expensesData.rows.map((row) => (
                      <tr key={row.eventId} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3 font-bold text-[#092547]">
                          {row.referenceNumber}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600 tabular-nums">
                          {row.date}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                            {row.category}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-700">
                          {row.description}
                          {row.hasAdjustment && (
                            <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              Adjusted from {formatLkr(row.originalAmount)}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600">
                          {row.workerName ?? "—"}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600">
                          {row.recordedByName}
                        </td>
                        <td className="py-2.5 text-right font-bold tabular-nums text-[#c75d06]">
                          {formatLkr(row.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pagination
              page={expensesData.pagination.page}
              pageSize={expensesData.pagination.pageSize}
              totalItems={expensesData.pagination.totalItems}
              totalPages={expensesData.pagination.totalPages}
              onPageChange={setPage}
              itemLabel="entries"
            />
          </>
        )}

        {/* CASH FLOW */}
        {!loading && !error && topic === "cash_flow" && cashFlowData && (
          <>
            <div className="mb-4 grid gap-2 rounded-xl bg-slate-50 p-3.5 text-xs sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <span className="text-slate-500">Gross Receipts:</span>{" "}
                <strong className="tabular-nums text-emerald-700">
                  {formatLkr(cashFlowData.breakdown.grossReceipts)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Reversals &amp; Refunds:</span>{" "}
                <strong className="tabular-nums text-rose-700">
                  -{formatLkr(cashFlowData.breakdown.entryReversals)} / -
                  {formatLkr(cashFlowData.breakdown.cashRefunds)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Net Effective Receipts:</span>{" "}
                <strong className="tabular-nums text-[#092547]">
                  {formatLkr(cashFlowData.breakdown.netEffectiveReceipts)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Total Cash Expenses:</span>{" "}
                <strong className="tabular-nums text-[#c75d06]">
                  -{formatLkr(cashFlowData.breakdown.totalCashExpenses)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">
                  {hasActiveFilter ? "Filtered Net:" : "Net Cash Flow:"}
                </span>{" "}
                <strong
                  className={`tabular-nums ${
                    (hasActiveFilter
                      ? cashFlowData.breakdown.filteredNetContribution
                      : cashFlowData.breakdown.netCashFlow
                    ).startsWith("-")
                      ? "text-rose-700"
                      : "text-[#092547]"
                  }`}
                >
                  {formatLkr(
                    hasActiveFilter
                      ? cashFlowData.breakdown.filteredNetContribution
                      : cashFlowData.breakdown.netCashFlow
                  )}
                </strong>
              </div>
            </div>

            {cashFlowData.rows.length === 0 ? (
              <EmptyState
                title="No matching cash flow events"
                description="No inflows or outflows matched the current filter."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500">
                      <th className="py-2.5 pr-3">Direction</th>
                      <th className="py-2.5 pr-3">Reference</th>
                      <th className="py-2.5 pr-3">Date / Time</th>
                      <th className="py-2.5 pr-3">Category</th>
                      <th className="py-2.5 pr-3">Description</th>
                      <th className="py-2.5 pr-3">Actor</th>
                      <th className="py-2.5 text-right">Signed Impact</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {cashFlowData.rows.map((row) => (
                      <tr key={row.eventId} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              row.direction === "INFLOW"
                                ? "bg-emerald-50 text-emerald-800"
                                : "bg-rose-100 text-rose-800"
                            }`}
                          >
                            {row.direction}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 font-bold text-[#092547]">
                          {row.referenceNumber}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600 tabular-nums">
                          {formatColomboDateTime(row.eventAt)}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-700">
                          {row.category}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-700">
                          {row.description}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-600">
                          {row.actorName}
                        </td>
                        <td
                          className={`py-2.5 text-right font-bold tabular-nums ${
                            row.signedAmount.startsWith("-")
                              ? "text-rose-700"
                              : "text-emerald-700"
                          }`}
                        >
                          {formatLkr(row.signedAmount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pagination
              page={cashFlowData.pagination.page}
              pageSize={cashFlowData.pagination.pageSize}
              totalItems={cashFlowData.pagination.totalItems}
              totalPages={cashFlowData.pagination.totalPages}
              onPageChange={setPage}
              itemLabel="events"
            />
          </>
        )}
      </div>
    </section>
  );
}
