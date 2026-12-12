import { useCallback, useEffect, useState } from "react";
import { fetchCustomerStatement } from "../../../api/billing.ts";
import { ApiError } from "../../../api/client.ts";
import { Icon } from "../../../components/ui/Icon.tsx";
import { Pagination } from "../../../components/ui/Pagination.tsx";
import { ErrorBanner } from "../../../components/ui/StateFeedback.tsx";
import type {
  CustomerStatementQueryParams,
  CustomerStatementResult,
} from "../../../types/billing.ts";
import { formatColomboDateTime, formatLkr } from "../../../utils/formatters.ts";
import { PaymentReceiptModal } from "../../payments/PaymentReceiptModal.tsx";

interface CustomerStatementModalProps {
  customerId: number;
  customerName?: string;
  onClose: () => void;
  onSelectInvoice?: (invoiceId: number) => void;
}

const EVENT_BADGE: Record<string, { label: string; className: string }> = {
  INVOICE: {
    label: "Invoice",
    className: "bg-slate-100 text-slate-800",
  },
  PAYMENT: {
    label: "Cash Payment",
    className: "bg-emerald-100 text-emerald-800",
  },
  CREDIT_NOTE: {
    label: "Credit Note",
    className: "bg-blue-100 text-blue-800",
  },
  ENTRY_REVERSAL: {
    label: "Entry Reversal",
    className: "bg-amber-100 text-amber-900",
  },
  CASH_REFUND: {
    label: "Cash Refund",
    className: "bg-rose-100 text-rose-800",
  },
};

export function CustomerStatementModal({
  customerId,
  customerName,
  onClose,
  onSelectInvoice,
}: CustomerStatementModalProps) {
  const [preset, setPreset] =
    useState<NonNullable<CustomerStatementQueryParams["preset"]>>("all_time");
  const [specificDate, setSpecificDate] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);

  const [statement, setStatement] = useState<CustomerStatementResult | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeReceiptPaymentId, setActiveReceiptPaymentId] = useState<
    number | null
  >(null);

  const loadStatement = useCallback(
    async (signal?: AbortSignal) => {
      if (preset === "specific_date" && !specificDate) {
        setError("Please choose a specific date.");
        setLoading(false);
        return;
      }
      if (preset === "custom") {
        if (!dateFrom || !dateTo) {
          setError("Please select both From and To dates.");
          setLoading(false);
          return;
        }
        if (dateFrom > dateTo) {
          setError("From date cannot be after To date.");
          setLoading(false);
          return;
        }
      }

      setLoading(true);
      setError(null);
      try {
        const result = await fetchCustomerStatement(
          customerId,
          {
            preset,
            date: preset === "specific_date" ? specificDate : undefined,
            dateFrom: preset === "custom" ? dateFrom : undefined,
            dateTo: preset === "custom" ? dateTo : undefined,
            page,
            pageSize: 25,
          },
          signal
        );
        setStatement(result);
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Failed to load customer account statement."
        );
      } finally {
        setLoading(false);
      }
    },
    [customerId, preset, specificDate, dateFrom, dateTo, page]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadStatement(controller.signal);
    return () => controller.abort();
  }, [loadStatement]);

  function handlePrintStatement() {
    const prevFormat = document.body.dataset.printFormat;
    delete document.body.dataset.printFormat;

    const restore = () => {
      if (prevFormat) {
        document.body.dataset.printFormat = prevFormat;
      } else {
        delete document.body.dataset.printFormat;
      }
      window.removeEventListener("afterprint", restore);
    };

    window.addEventListener("afterprint", restore);
    window.print();
  }

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Customer Account Statement"
        className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#092547]/55 p-3 backdrop-blur-sm sm:p-5"
      >
        <div className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/80 px-6 py-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#124f8c]/10 text-[#124f8c]">
                <Icon name="invoice" className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-extrabold text-[#092547] sm:text-lg">
                  Customer Account Statement
                </h2>
                <p className="text-xs text-slate-500">
                  {statement
                    ? `${statement.customer.name} · ${statement.customer.phone} · ${statement.customer.location}`
                    : customerName ?? `Customer #${customerId}`}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close customer statement"
              className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <Icon name="close" className="h-5 w-5" />
            </button>
          </div>

          {/* Filter Bar */}
          <div className="flex flex-wrap items-end gap-3 border-b border-slate-100 bg-white px-6 py-3">
            <div>
              <label
                htmlFor="statement-preset"
                className="mb-1 block text-[11px] font-bold uppercase text-slate-500"
              >
                Statement Period
              </label>
              <select
                id="statement-preset"
                aria-label="Statement period preset"
                value={preset}
                onChange={(e) => {
                  setPreset(
                    e.target.value as NonNullable<
                      CustomerStatementQueryParams["preset"]
                    >
                  );
                  setPage(1);
                }}
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-[#092547]"
              >
                <option value="all_time">All Time</option>
                <option value="today">Today</option>
                <option value="this_month">This Month</option>
                <option value="specific_date">Specific Date</option>
                <option value="custom">Custom Range</option>
              </select>
            </div>

            {preset === "specific_date" && (
              <div>
                <label
                  htmlFor="statement-date"
                  className="mb-1 block text-[11px] font-bold uppercase text-slate-500"
                >
                  Business Date
                </label>
                <input
                  id="statement-date"
                  type="date"
                  value={specificDate}
                  onChange={(e) => {
                    setSpecificDate(e.target.value);
                    setPage(1);
                  }}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-[#092547]"
                />
              </div>
            )}

            {preset === "custom" && (
              <>
                <div>
                  <label
                    htmlFor="statement-from"
                    className="mb-1 block text-[11px] font-bold uppercase text-slate-500"
                  >
                    From Date
                  </label>
                  <input
                    id="statement-from"
                    type="date"
                    value={dateFrom}
                    onChange={(e) => {
                      setDateFrom(e.target.value);
                      setPage(1);
                    }}
                    className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-[#092547]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="statement-to"
                    className="mb-1 block text-[11px] font-bold uppercase text-slate-500"
                  >
                    To Date
                  </label>
                  <input
                    id="statement-to"
                    type="date"
                    value={dateTo}
                    onChange={(e) => {
                      setDateTo(e.target.value);
                      setPage(1);
                    }}
                    className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-[#092547]"
                  />
                </div>
              </>
            )}

            {statement && (
              <div className="ml-auto text-right text-[11px] text-slate-500">
                <p>
                  Scope:{" "}
                  <strong className="text-[#092547]">
                    {statement.period.isAllTime
                      ? `All Time (through ${statement.period.asOfDate})`
                      : `${statement.period.dateFrom} to ${statement.period.dateTo}`}
                  </strong>
                </p>
                <p>Timezone: {statement.period.timezone}</p>
              </div>
            )}
          </div>

          {/* Body */}
          <div className="flex-1 space-y-4 overflow-y-auto p-6">
            {loading && !statement && (
              <div className="flex h-44 items-center justify-center text-sm font-semibold text-slate-500">
                Loading customer account statement...
              </div>
            )}

            {error && (
              <ErrorBanner
                message={error}
                onRetry={() => void loadStatement()}
              />
            )}

            {statement && (
              <>
                {!statement.historicalReconstructionAvailable &&
                  statement.unavailableReason && (
                    <div
                      role="alert"
                      className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950"
                    >
                      <strong>Statement Reconstruction Notice:</strong>{" "}
                      {statement.unavailableReason}
                    </div>
                  )}

                {/* Period & Current Exposure KPIs */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
                    <p className="text-[11px] font-bold uppercase text-slate-500">
                      Opening Balance
                    </p>
                    <p className="mt-1 text-base font-extrabold tabular-nums text-[#092547]">
                      {formatLkr(statement.summary.openingBalance)}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
                    <p className="text-[11px] font-bold uppercase text-slate-500">
                      Period Invoices (Dr)
                    </p>
                    <p className="mt-1 text-base font-extrabold tabular-nums text-[#092547]">
                      {formatLkr(statement.summary.periodInvoiceDebits)}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
                    <p className="text-[11px] font-bold uppercase text-slate-500">
                      Period Payments (Cr)
                    </p>
                    <p className="mt-1 text-base font-extrabold tabular-nums text-emerald-700">
                      {formatLkr(statement.summary.periodPaymentCredits)}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
                    <p className="text-[11px] font-bold uppercase text-slate-500">
                      Closing Signed Balance
                    </p>
                    <p className="mt-1 text-base font-extrabold tabular-nums text-[#092547]">
                      {formatLkr(statement.summary.closingSignedBalance)}
                    </p>
                  </div>
                </div>

                {/* Operational Collectible vs Refund Liability */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3.5 text-xs">
                    <p className="text-[11px] font-bold uppercase text-amber-900">
                      Current Collectible Outstanding
                    </p>
                    <p className="mt-1 text-base font-extrabold tabular-nums text-[#c75d06]">
                      {formatLkr(
                        statement.summary.currentCollectibleOutstanding
                      )}
                    </p>
                  </div>
                  <div
                    className={`rounded-2xl border p-3.5 text-xs ${
                      Number(statement.summary.currentRefundLiability) > 0
                        ? "border-rose-300 bg-rose-50/80"
                        : "border-slate-200 bg-slate-50/70"
                    }`}
                  >
                    <p className="text-[11px] font-bold uppercase text-slate-600">
                      Current Refund Liability
                    </p>
                    <p
                      className={`mt-1 text-base font-extrabold tabular-nums ${
                        Number(statement.summary.currentRefundLiability) > 0
                          ? "text-rose-700"
                          : "text-slate-700"
                      }`}
                    >
                      {formatLkr(statement.summary.currentRefundLiability)}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs">
                    <p className="text-[11px] font-bold uppercase text-slate-500">
                      Credits / Reversals / Refunds
                    </p>
                    <p className="mt-1 text-xs font-semibold text-slate-700 tabular-nums">
                      CN: {formatLkr(statement.summary.periodCreditNotes)} ·
                      Rev/Ref:{" "}
                      {formatLkr(statement.summary.periodReversalsAndRefunds)}
                    </p>
                  </div>
                </div>

                {/* Statement Table */}
                {statement.rows.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-8 text-center text-xs font-semibold text-slate-500">
                    No ledger transactions found in the selected statement
                    period.
                  </div>
                ) : (
                  <div className="overflow-hidden rounded-2xl border border-slate-200">
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                            <th className="px-3.5 py-2.5">Date / Time</th>
                            <th className="px-3.5 py-2.5">Type</th>
                            <th className="px-3.5 py-2.5">Reference</th>
                            <th className="px-3.5 py-2.5">Description</th>
                            <th className="px-3.5 py-2.5 text-right">
                              Debit (+)
                            </th>
                            <th className="px-3.5 py-2.5 text-right">
                              Credit (-)
                            </th>
                            <th className="px-3.5 py-2.5 text-right">
                              Running Balance
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {statement.rows.map((row) => {
                            const badge = EVENT_BADGE[row.eventType] ?? {
                              label: row.eventType,
                              className: "bg-slate-100 text-slate-700",
                            };
                            return (
                              <tr
                                key={row.eventId}
                                className="hover:bg-slate-50/70"
                              >
                                <td className="whitespace-nowrap px-3.5 py-2.5 text-slate-600">
                                  {formatColomboDateTime(row.eventAt)}
                                </td>
                                <td className="whitespace-nowrap px-3.5 py-2.5">
                                  <span
                                    className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${badge.className}`}
                                  >
                                    {badge.label}
                                  </span>
                                </td>
                                <td className="whitespace-nowrap px-3.5 py-2.5 font-bold">
                                  {row.paymentId ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setActiveReceiptPaymentId(row.paymentId)
                                      }
                                      className="text-[#124f8c] underline-offset-2 hover:underline"
                                    >
                                      {row.referenceNumber}
                                    </button>
                                  ) : onSelectInvoice ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onSelectInvoice(row.invoiceId)
                                      }
                                      className="text-[#124f8c] underline-offset-2 hover:underline"
                                    >
                                      {row.referenceNumber}
                                    </button>
                                  ) : (
                                    <span className="text-[#092547]">
                                      {row.referenceNumber}
                                    </span>
                                  )}
                                </td>
                                <td className="max-w-xs px-3.5 py-2.5 text-slate-600">
                                  {row.description}
                                </td>
                                <td className="whitespace-nowrap px-3.5 py-2.5 text-right font-semibold tabular-nums text-[#092547]">
                                  {row.debit !== "0.00"
                                    ? formatLkr(row.debit)
                                    : "—"}
                                </td>
                                <td className="whitespace-nowrap px-3.5 py-2.5 text-right font-semibold tabular-nums text-emerald-700">
                                  {row.credit !== "0.00"
                                    ? formatLkr(row.credit)
                                    : "—"}
                                </td>
                                <td className="whitespace-nowrap px-3.5 py-2.5 text-right font-extrabold tabular-nums text-[#092547]">
                                  {formatLkr(row.runningBalance)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <Pagination
                      page={statement.pagination.page}
                      pageSize={statement.pagination.pageSize}
                      totalItems={statement.pagination.totalItems}
                      totalPages={statement.pagination.totalPages}
                      onPageChange={setPage}
                      itemLabel="ledger entries"
                    />
                  </div>
                )}
              </>
            )}
          </div>

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/60 px-6 py-4">
            <p className="text-[11px] text-slate-500">
              {statement &&
                `Showing page ${statement.pagination.page} of ${statement.pagination.totalPages} (${statement.pagination.totalItems} total ledger entries).`}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
              <button
                type="button"
                disabled={!statement || loading}
                onClick={handlePrintStatement}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#092547] px-4 py-2 text-xs font-bold text-white hover:bg-[#124f8c] disabled:opacity-50"
              >
                <Icon name="print" className="h-4 w-4" />
                Print Statement
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Print-only Statement Sheet */}
      {statement && activeReceiptPaymentId === null && (
        <div
          aria-hidden="true"
          className="print-a5-sheet hidden p-6 text-xs text-black"
        >
          <div className="border-b border-black pb-2">
            <h1 className="text-base font-extrabold">
              NPR METAL CRUSHER — CUSTOMER ACCOUNT STATEMENT
            </h1>
            <p className="mt-1">
              Customer: <strong>{statement.customer.name}</strong> (
              {statement.customer.phone}) · {statement.customer.location}
            </p>
            <p>
              Period:{" "}
              <strong>
                {statement.period.isAllTime
                  ? `All Time (through ${statement.period.asOfDate})`
                  : `${statement.period.dateFrom} to ${statement.period.dateTo}`}
              </strong>{" "}
              · Page {statement.pagination.page} of{" "}
              {statement.pagination.totalPages} ({statement.pagination.totalItems}{" "}
              total entries)
            </p>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2 border-b border-black pb-2 tabular-nums">
            <div>
              Opening: <strong>{formatLkr(statement.summary.openingBalance)}</strong>
            </div>
            <div>
              Closing Signed:{" "}
              <strong>{formatLkr(statement.summary.closingSignedBalance)}</strong>
            </div>
            <div>
              Collectible:{" "}
              <strong>
                {formatLkr(statement.summary.currentCollectibleOutstanding)}
              </strong>
            </div>
          </div>

          <table className="mt-3 w-full border-collapse text-[11px] tabular-nums">
            <thead>
              <tr className="border-b border-black text-left">
                <th className="py-1">Date</th>
                <th className="py-1">Ref</th>
                <th className="py-1">Description</th>
                <th className="py-1 text-right">Debit</th>
                <th className="py-1 text-right">Credit</th>
                <th className="py-1 text-right">Balance</th>
              </tr>
            </thead>
            <tbody>
              {statement.rows.map((row) => (
                <tr key={row.eventId} className="border-b border-slate-300">
                  <td className="py-1">{formatColomboDateTime(row.eventAt)}</td>
                  <td className="py-1">{row.referenceNumber}</td>
                  <td className="py-1">{row.description}</td>
                  <td className="py-1 text-right">
                    {row.debit !== "0.00" ? formatLkr(row.debit) : "—"}
                  </td>
                  <td className="py-1 text-right">
                    {row.credit !== "0.00" ? formatLkr(row.credit) : "—"}
                  </td>
                  <td className="py-1 text-right font-bold">
                    {formatLkr(row.runningBalance)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeReceiptPaymentId !== null && (
        <PaymentReceiptModal
          paymentId={activeReceiptPaymentId}
          onClose={() => setActiveReceiptPaymentId(null)}
          onViewInvoice={onSelectInvoice}
        />
      )}
    </>
  );
}
