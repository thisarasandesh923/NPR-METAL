import { useCallback, useEffect, useState } from "react";
import { fetchPaymentReceipt } from "../../api/billing.ts";
import { ApiError } from "../../api/client.ts";
import { Icon } from "../../components/ui/Icon.tsx";
import { ErrorBanner } from "../../components/ui/StateFeedback.tsx";
import type { PaymentReceiptDto } from "../../types/billing.ts";
import { formatColomboDateTime, formatLkr } from "../../utils/formatters.ts";

interface PaymentReceiptModalProps {
  paymentId: number;
  onClose: () => void;
  onViewInvoice?: (invoiceId: number) => void;
  onViewCombinedReceipt?: (collectionBatchId: number) => void;
}

const ADJUSTMENT_STATUS_BADGE: Record<
  PaymentReceiptDto["adjustmentStatus"],
  { label: string; className: string }
> = {
  UNADJUSTED: {
    label: "Valid / Unadjusted",
    className: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
  PARTIALLY_ADJUSTED: {
    label: "Partially Adjusted",
    className: "border-amber-200 bg-amber-50 text-amber-900",
  },
  REVERSED: {
    label: "Reversed",
    className: "border-rose-200 bg-rose-50 text-rose-800",
  },
  REFUNDED: {
    label: "Refunded",
    className: "border-rose-200 bg-rose-50 text-rose-800",
  },
};

export function PaymentReceiptModal({
  paymentId,
  onClose,
  onViewInvoice,
  onViewCombinedReceipt,
}: PaymentReceiptModalProps) {
  const [receipt, setReceipt] = useState<PaymentReceiptDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [printFormat, setPrintFormat] = useState<"a5" | "thermal80">("a5");

  const loadReceipt = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const data = await fetchPaymentReceipt(paymentId, signal);
        setReceipt(data);
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Failed to load payment receipt."
        );
      } finally {
        setLoading(false);
      }
    },
    [paymentId]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadReceipt(controller.signal);
    return () => controller.abort();
  }, [loadReceipt]);

  function handlePrint() {
    const prevFormat = document.body.dataset.printFormat;
    if (printFormat === "thermal80") {
      document.body.dataset.printFormat = "thermal80";
    } else {
      delete document.body.dataset.printFormat;
    }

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

  const badge = receipt
    ? ADJUSTMENT_STATUS_BADGE[receipt.adjustmentStatus]
    : null;

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Official Cash Payment Receipt"
        className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#092547]/55 p-4 backdrop-blur-sm"
      >
        <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/80 px-6 py-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#124f8c]/10 text-[#124f8c]">
                <Icon name="payments" className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-extrabold text-[#092547]">
                  Official Cash Payment Receipt
                </h2>
                <p className="text-xs text-slate-500">
                  NPR Metal Crusher · Read-only authoritative ledger receipt
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div
                className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-xs font-bold"
                role="group"
                aria-label="Receipt print format"
              >
                <button
                  type="button"
                  onClick={() => setPrintFormat("a5")}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    printFormat === "a5"
                      ? "bg-[#092547] text-white"
                      : "text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  A5
                </button>
                <button
                  type="button"
                  onClick={() => setPrintFormat("thermal80")}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    printFormat === "thermal80"
                      ? "bg-[#092547] text-white"
                      : "text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  80mm Thermal
                </button>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close receipt modal"
                className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <Icon name="close" className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 space-y-4 overflow-y-auto p-6">
            {loading && (
              <div className="flex h-40 items-center justify-center text-sm font-semibold text-slate-500">
                Loading payment receipt...
              </div>
            )}

            {error && (
              <ErrorBanner
                message={error}
                onRetry={() => void loadReceipt()}
              />
            )}

            {!loading && !error && receipt && (
              <div className="space-y-4">
                {/* Receipt Hero */}
                <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50/80 p-4">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Receipt Number
                    </p>
                    <p className="text-xl font-extrabold text-[#124f8c]">
                      {receipt.receiptNumber}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Paid: {formatColomboDateTime(receipt.paidAt)} ·{" "}
                      {receipt.paymentMethod}
                    </p>
                  </div>
                  {badge && (
                    <span
                      className={`rounded-full border px-3 py-1 text-xs font-extrabold ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  )}
                </div>

                {/* Combined Collection Batch Allocation Notice */}
                {receipt.collectionBatch && (
                  <div
                    role="note"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-blue-200 bg-blue-50/80 px-4 py-3 text-xs text-blue-950"
                  >
                    <div>
                      <p className="font-bold">
                        Part of Combined Collection {receipt.collectionBatch.collectionNumber}
                      </p>
                      <p className="mt-0.5 text-blue-800">
                        This payment record represents an invoice accounting allocation, not a separate physical cash transaction.
                        {receipt.collectionBatch.cashTendered !== null &&
                          receipt.collectionBatch.changeReturned !== null && (
                            <>
                              {" "}
                              Batch Tendered: {formatLkr(receipt.collectionBatch.cashTendered)} · Batch Change:{" "}
                              {formatLkr(receipt.collectionBatch.changeReturned)}.
                            </>
                          )}
                      </p>
                    </div>
                    {onViewCombinedReceipt && (
                      <button
                        type="button"
                        onClick={() =>
                          onViewCombinedReceipt(receipt.collectionBatch!.id)
                        }
                        className="rounded-lg bg-[#124f8c] px-3 py-1.5 font-semibold text-white transition-colors hover:bg-[#1660aa]"
                      >
                        View Combined Receipt
                      </button>
                    )}
                  </div>
                )}

                {/* Legacy vs Immutable Snapshot Notice */}
                {!receipt.snapshotAvailable && receipt.legacyNotice && (
                  <div
                    role="note"
                    className="rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-950"
                  >
                    <p className="font-bold">Legacy Receipt Notice</p>
                    <p className="mt-0.5 leading-relaxed">
                      {receipt.legacyNotice}
                    </p>
                  </div>
                )}

                {/* Customer & Invoice Details */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Customer
                    </p>
                    <p className="mt-1 text-sm font-extrabold text-[#092547]">
                      {receipt.customerName}
                    </p>
                    <p className="text-slate-600">{receipt.customerPhone}</p>
                    <p className="mt-2 text-slate-500">
                      Collected By:{" "}
                      <strong className="text-[#092547]">
                        {receipt.receivedByName}
                      </strong>
                    </p>
                  </div>

                  <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Related Invoice
                    </p>
                    <p className="mt-1 text-sm font-extrabold text-[#092547]">
                      {receipt.invoiceNumber}{" "}
                      <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                        {receipt.invoiceStatus}
                      </span>
                    </p>
                    <p className="text-slate-600">
                      Issued: {formatColomboDateTime(receipt.invoiceIssuedAt)}
                    </p>
                    <p className="mt-2 text-slate-500">
                      Original Total:{" "}
                      <strong className="tabular-nums text-[#092547]">
                        {formatLkr(receipt.originalInvoiceTotal)}
                      </strong>
                    </p>
                  </div>
                </div>

                {/* Payment Financial Breakdown */}
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 text-xs tabular-nums">
                  <div className="flex items-center justify-between py-1">
                    <span className="font-semibold text-slate-700">
                      Cash Received (Applied)
                    </span>
                    <strong className="text-base font-extrabold text-emerald-700">
                      {formatLkr(receipt.amountReceived)}
                    </strong>
                  </div>

                  {receipt.cashTendered !== null && (
                    <div className="flex items-center justify-between py-1">
                      <span className="text-slate-600">Cash Tendered</span>
                      <span className="font-bold text-[#092547]">
                        {formatLkr(receipt.cashTendered)}
                      </span>
                    </div>
                  )}

                  {receipt.changeReturned !== null && (
                    <div className="flex items-center justify-between py-1">
                      <span className="text-slate-600">Change Returned</span>
                      <span className="font-bold text-amber-800">
                        {formatLkr(receipt.changeReturned)}
                      </span>
                    </div>
                  )}

                  <div className="my-2 border-t border-emerald-200/70" />

                  {receipt.snapshotAvailable && (
                    <>
                      {receipt.effectiveInvoiceLiabilitySnapshot !== null && (
                        <div className="flex items-center justify-between py-1">
                          <span className="text-slate-600">
                            Effective Liability (At Payment Time)
                          </span>
                          <span className="font-bold text-[#092547]">
                            {formatLkr(receipt.effectiveInvoiceLiabilitySnapshot)}
                          </span>
                        </div>
                      )}
                      {receipt.previousBalanceSnapshot !== null && (
                        <div className="flex items-center justify-between py-1">
                          <span className="text-slate-600">
                            Previous Balance (Before Payment)
                          </span>
                          <span className="font-bold text-[#092547]">
                            {formatLkr(receipt.previousBalanceSnapshot)}
                          </span>
                        </div>
                      )}
                      {receipt.resultingBalanceSnapshot !== null && (
                        <div className="flex items-center justify-between py-1">
                          <span className="font-semibold text-slate-700">
                            Resulting Balance (After Payment)
                          </span>
                          <strong className="font-extrabold text-[#124f8c]">
                            {formatLkr(receipt.resultingBalanceSnapshot)}
                          </strong>
                        </div>
                      )}
                      <div className="my-2 border-t border-emerald-200/70" />
                    </>
                  )}

                  <div className="flex items-center justify-between py-1">
                    <span className="text-slate-600">
                      Current Effective Liability
                    </span>
                    <span className="font-bold text-[#092547]">
                      {formatLkr(receipt.effectiveInvoiceLiability)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between py-1">
                    <span className="text-slate-600">
                      Current Invoice Balance Due (As of Today)
                    </span>
                    <strong className="font-extrabold text-[#c75d06]">
                      {formatLkr(receipt.currentInvoiceBalanceDue)}
                    </strong>
                  </div>

                  {receipt.notes && receipt.notes.trim() !== "" && (
                    <div className="mt-2 border-t border-emerald-200/70 pt-2 text-slate-600">
                      <span className="font-semibold">Notes:</span>{" "}
                      {receipt.notes}
                    </div>
                  )}
                </div>

                {/* Adjustment Annotations */}
                {receipt.adjustments.length > 0 && (
                  <div className="rounded-2xl border border-rose-200 bg-rose-50/50 p-4 text-xs">
                    <div className="flex items-center justify-between">
                      <p className="font-extrabold uppercase tracking-wider text-rose-900">
                        Subsequent Adjustments ({receipt.adjustments.length})
                      </p>
                      <strong className="tabular-nums text-rose-800">
                        Total Adjusted: -{formatLkr(receipt.totalAdjustedAmount)}
                      </strong>
                    </div>
                    <ul className="mt-2 space-y-1.5">
                      {receipt.adjustments.map((adj) => (
                        <li
                          key={adj.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/80 px-3 py-2 text-slate-700"
                        >
                          <span>
                            <strong>{adj.adjustmentNumber}</strong> (
                            {adj.adjustmentType}) · {adj.reason} ·{" "}
                            <span className="text-slate-500">
                              {formatColomboDateTime(adj.createdAt)}
                            </span>
                          </span>
                          <strong className="tabular-nums text-rose-700">
                            -{formatLkr(adj.adjustmentAmount)}
                          </strong>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Footer Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/60 px-6 py-4">
            <div>
              {receipt && onViewInvoice && (
                <button
                  type="button"
                  onClick={() => onViewInvoice(receipt.invoiceId)}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-[#124f8c] hover:bg-blue-50"
                >
                  View Related Invoice
                </button>
              )}
            </div>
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
                disabled={!receipt || loading}
                onClick={handlePrint}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#092547] px-4 py-2 text-xs font-bold text-white hover:bg-[#124f8c] disabled:opacity-50"
              >
                <Icon name="print" className="h-4 w-4" />
                Print Receipt ({printFormat === "thermal80" ? "80mm" : "A5"})
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Print-only A5 / 80mm Receipt Sheet */}
      {receipt && (
        <div
          aria-hidden="true"
          className={
            printFormat === "thermal80"
              ? "print-thermal-sheet thermal-receipt-container hidden p-3 text-xs text-black"
              : "print-a5-sheet hidden p-6 text-xs text-black"
          }
        >
          <div className="border-b border-black pb-2 text-center">
            <h1 className="text-base font-extrabold">NPR METAL CRUSHER</h1>
            <p className="text-[11px]">Seenimodara, Sri Lanka</p>
            <p className="mt-1 font-bold uppercase">
              Official Cash Payment Receipt
            </p>
          </div>

          <div className="mt-3 space-y-1">
            <div className="flex justify-between">
              <span>Receipt No:</span>
              <strong>{receipt.receiptNumber}</strong>
            </div>
            <div className="flex justify-between">
              <span>Paid At:</span>
              <span>{formatColomboDateTime(receipt.paidAt)}</span>
            </div>
            <div className="flex justify-between">
              <span>Customer:</span>
              <strong>{receipt.customerName}</strong>
            </div>
            <div className="flex justify-between">
              <span>Invoice No:</span>
              <strong>
                {receipt.invoiceNumber} ({receipt.invoiceStatus})
              </strong>
            </div>
            <div className="flex justify-between">
              <span>Collected By:</span>
              <span>{receipt.receivedByName}</span>
            </div>
            <div className="flex justify-between">
              <span>Status:</span>
              <strong>{receipt.adjustmentStatus}</strong>
            </div>
          </div>

          <div className="mt-3 space-y-1 border-t border-dashed border-black pt-2 tabular-nums">
            <div className="flex justify-between text-sm font-extrabold">
              <span>Cash Received:</span>
              <span>{formatLkr(receipt.amountReceived)}</span>
            </div>
            {receipt.cashTendered !== null && (
              <div className="flex justify-between">
                <span>Cash Tendered:</span>
                <span>{formatLkr(receipt.cashTendered)}</span>
              </div>
            )}
            {receipt.changeReturned !== null && (
              <div className="flex justify-between">
                <span>Change Returned:</span>
                <span>{formatLkr(receipt.changeReturned)}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-dotted border-black pt-1">
              <span>Original Invoice Total:</span>
              <span>{formatLkr(receipt.originalInvoiceTotal)}</span>
            </div>
            {receipt.snapshotAvailable && (
              <>
                {receipt.effectiveInvoiceLiabilitySnapshot !== null && (
                  <div className="flex justify-between">
                    <span>Liability at Payment:</span>
                    <span>
                      {formatLkr(receipt.effectiveInvoiceLiabilitySnapshot)}
                    </span>
                  </div>
                )}
                {receipt.previousBalanceSnapshot !== null && (
                  <div className="flex justify-between">
                    <span>Previous Balance:</span>
                    <span>{formatLkr(receipt.previousBalanceSnapshot)}</span>
                  </div>
                )}
                {receipt.resultingBalanceSnapshot !== null && (
                  <div className="flex justify-between">
                    <span>Resulting Balance:</span>
                    <strong>
                      {formatLkr(receipt.resultingBalanceSnapshot)}
                    </strong>
                  </div>
                )}
              </>
            )}
            <div className="flex justify-between">
              <span>Current Balance Due:</span>
              <strong>{formatLkr(receipt.currentInvoiceBalanceDue)}</strong>
            </div>
          </div>

          {receipt.adjustments.length > 0 && (
            <div className="mt-2 border-t border-dashed border-black pt-2 text-[11px]">
              <p className="font-bold">
                Adjustments (-{formatLkr(receipt.totalAdjustedAmount)}):
              </p>
              {receipt.adjustments.map((adj) => (
                <p key={adj.id}>
                  {adj.adjustmentNumber} ({adj.adjustmentType}): -
                  {formatLkr(adj.adjustmentAmount)}
                </p>
              ))}
            </div>
          )}

          {!receipt.snapshotAvailable && (
            <p className="mt-2 border-t border-dashed border-black pt-2 text-[10px]">
              {receipt.legacyNotice}
            </p>
          )}
        </div>
      )}
    </>
  );
}
