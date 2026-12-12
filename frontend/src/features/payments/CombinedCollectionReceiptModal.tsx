import { useCallback, useEffect, useState } from "react";
import { fetchCombinedCollectionReceipt } from "../../api/billing.ts";
import { ApiError } from "../../api/client.ts";
import { Icon } from "../../components/ui/Icon.tsx";
import { ErrorBanner } from "../../components/ui/StateFeedback.tsx";
import { useLanguage } from "../../i18n/LanguageContext.tsx";
import type { CombinedCollectionReceiptDto } from "../../types/billing.ts";
import { formatColomboDateTime, formatLkr } from "../../utils/formatters.ts";

interface CombinedCollectionReceiptModalProps {
  collectionBatchId: number;
  onClose: () => void;
  onViewInvoice?: (invoiceId: number) => void;
}

export function CombinedCollectionReceiptModal({
  collectionBatchId,
  onClose,
  onViewInvoice,
}: CombinedCollectionReceiptModalProps) {
  const { t } = useLanguage();
  const [receipt, setReceipt] = useState<CombinedCollectionReceiptDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [printFormat, setPrintFormat] = useState<"a5" | "thermal80">("a5");

  const loadReceipt = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const data = await fetchCombinedCollectionReceipt(collectionBatchId, signal);
        setReceipt(data);
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Failed to load combined collection receipt."
        );
      } finally {
        setLoading(false);
      }
    },
    [collectionBatchId]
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

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("combinedCollectionReceiptTitle")}
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs no-print"
      >
        <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-[#092547] px-6 py-4 text-white">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#f58220] text-white">
                <Icon name="invoice" className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-bold tracking-tight">
                  {t("combinedCollectionReceiptTitle")}
                </h2>
                <p className="text-xs text-slate-300">
                  NPR Metal Crusher ·{" "}
                  {receipt
                    ? `${receipt.collectionNumber} (${receipt.allocationCount} allocations)`
                    : "Loading..."}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-lg border border-white/20 bg-white/10 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setPrintFormat("a5")}
                  className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                    printFormat === "a5"
                      ? "bg-[#f58220] text-white"
                      : "text-slate-200 hover:bg-white/10"
                  }`}
                >
                  A5
                </button>
                <button
                  type="button"
                  onClick={() => setPrintFormat("thermal80")}
                  className={`rounded-md px-2.5 py-1 font-semibold transition-colors ${
                    printFormat === "thermal80"
                      ? "bg-[#f58220] text-white"
                      : "text-slate-200 hover:bg-white/10"
                  }`}
                >
                  80mm
                </button>
              </div>

              <button
                type="button"
                disabled={!receipt || loading}
                onClick={handlePrint}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#124f8c] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1660aa] disabled:opacity-50"
              >
                <Icon name="print" className="h-3.5 w-3.5" />
                {t("printReceiptBtn")}
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="rounded-lg p-2 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
              >
                <Icon name="close" className="h-5 w-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-6">
            {loading && (
              <div className="space-y-3 py-8 text-center text-sm text-slate-500">
                Loading combined collection receipt...
              </div>
            )}

            {error && (
              <ErrorBanner
                message={error}
                onRetry={() => void loadReceipt()}
              />
            )}

            {receipt && !loading && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Collection Receipt #
                    </div>
                    <div className="mt-1 font-mono text-sm font-bold text-[#092547]">
                      {receipt.collectionNumber}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      Mode: {receipt.allocationMode} ({receipt.allocationCount} invoices)
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Customer
                    </div>
                    <div className="mt-1 text-sm font-semibold text-slate-900 break-words">
                      {receipt.customerName}
                    </div>
                    <div className="text-xs text-slate-600">{receipt.customerPhone}</div>
                  </div>

                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Received By & Time
                    </div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">
                      {receipt.receivedByName}
                    </div>
                    <div className="text-xs text-slate-600">
                      {formatColomboDateTime(receipt.paidAt)}
                    </div>
                  </div>

                  <div className="text-left lg:text-right">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      {t("totalAllocatedLabel")} ({receipt.paymentMethod})
                    </div>
                    <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#092547]">
                      {formatLkr(receipt.totalAppliedAmount)}
                    </div>
                    {receipt.cashTendered !== null && receipt.changeReturned !== null && (
                      <div className="mt-0.5 text-xs tabular-nums text-slate-600">
                        Tendered: {formatLkr(receipt.cashTendered)} · Change:{" "}
                        {formatLkr(receipt.changeReturned)}
                      </div>
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-4 py-2.5 text-xs text-blue-900">
                  One physical cash collection ({receipt.collectionNumber}) distributed across{" "}
                  <strong>{receipt.allocationCount}</strong> invoice accounting allocation(s).
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-100 text-slate-600">
                      <tr>
                        <th className="px-3 py-2.5 text-left font-semibold">Invoice #</th>
                        <th className="px-3 py-2.5 text-left font-semibold">Receipt #</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Previous Balance</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Applied Amount</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Resulting Balance</th>
                        <th className="px-3 py-2.5 text-left font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {receipt.allocations.map((alloc) => (
                        <tr key={alloc.paymentId} className="hover:bg-slate-50">
                          <td className="px-3 py-2.5 font-mono font-semibold text-[#124f8c]">
                            {onViewInvoice ? (
                              <button
                                type="button"
                                onClick={() => onViewInvoice(alloc.invoiceId)}
                                className="hover:underline"
                              >
                                {alloc.invoiceNumber}
                              </button>
                            ) : (
                              alloc.invoiceNumber
                            )}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-slate-700">
                            {alloc.receiptNumber}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                            {alloc.previousBalanceSnapshot !== null
                              ? formatLkr(alloc.previousBalanceSnapshot)
                              : "—"}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-emerald-700">
                            {formatLkr(alloc.amountApplied)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                            {alloc.resultingBalanceSnapshot !== null
                              ? formatLkr(alloc.resultingBalanceSnapshot)
                              : "—"}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600">
                            {alloc.adjustmentStatus === "NONE" ? (
                              <span className="text-emerald-700">Valid</span>
                            ) : (
                              <span className="font-semibold text-amber-800">
                                {alloc.adjustmentStatus} ({formatLkr(alloc.totalAdjustedAmount)})
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {receipt.notes && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700">
                    <span className="font-semibold">Notes:</span> {receipt.notes}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Print-Only Combined Collection Receipt (A5 & 80mm Thermal) */}
      {receipt && (
        <div className="hidden print:block">
          {printFormat === "a5" ? (
            <div className="mx-auto max-w-[148mm] p-4 text-slate-900">
              <div className="border-b-2 border-[#092547] pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-base font-extrabold tracking-tight text-[#092547]">
                      NPR METAL CRUSHER
                    </div>
                    <div className="text-[11px] text-slate-600">
                      Combined Cash Collection Receipt · Official Accounting Record
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono text-sm font-bold text-[#092547]">
                      {receipt.collectionNumber}
                    </div>
                    <div className="text-[10px] text-slate-600">
                      {formatColomboDateTime(receipt.paidAt)}
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 border-b border-slate-300 pb-2 text-[11px]">
                <div>
                  <div>
                    <span className="font-semibold">Customer:</span> {receipt.customerName}
                  </div>
                  <div>
                    <span className="font-semibold">Phone:</span> {receipt.customerPhone}
                  </div>
                </div>
                <div className="text-right">
                  <div>
                    <span className="font-semibold">Received By:</span> {receipt.receivedByName}
                  </div>
                  <div>
                    <span className="font-semibold">Method / Mode:</span> {receipt.paymentMethod} (
                    {receipt.allocationMode})
                  </div>
                </div>
              </div>

              <table className="mt-3 w-full border-collapse text-[10px]">
                <thead>
                  <tr className="border-b border-slate-400 text-left">
                    <th className="py-1 pr-2">Invoice #</th>
                    <th className="py-1 pr-2">Receipt #</th>
                    <th className="py-1 pr-2 text-right">Prev Bal</th>
                    <th className="py-1 pr-2 text-right">Applied</th>
                    <th className="py-1 text-right">New Bal</th>
                  </tr>
                </thead>
                <tbody>
                  {receipt.allocations.map((alloc) => (
                    <tr key={alloc.paymentId} className="break-inside-avoid border-b border-slate-200">
                      <td className="py-1 pr-2 font-mono">{alloc.invoiceNumber}</td>
                      <td className="py-1 pr-2 font-mono">{alloc.receiptNumber}</td>
                      <td className="py-1 pr-2 text-right font-mono tabular-nums">
                        {alloc.previousBalanceSnapshot !== null
                          ? formatLkr(alloc.previousBalanceSnapshot)
                          : "—"}
                      </td>
                      <td className="py-1 pr-2 text-right font-mono font-semibold tabular-nums">
                        {formatLkr(alloc.amountApplied)}
                      </td>
                      <td className="py-1 text-right font-mono tabular-nums">
                        {alloc.resultingBalanceSnapshot !== null
                          ? formatLkr(alloc.resultingBalanceSnapshot)
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="mt-3 flex justify-end text-[11px]">
                <div className="w-56 space-y-1">
                  <div className="flex justify-between font-bold">
                    <span>Total Applied ({receipt.allocationCount}):</span>
                    <span className="font-mono tabular-nums">
                      {formatLkr(receipt.totalAppliedAmount)}
                    </span>
                  </div>
                  {receipt.cashTendered !== null && receipt.changeReturned !== null && (
                    <>
                      <div className="flex justify-between">
                        <span>Cash Tendered:</span>
                        <span className="font-mono tabular-nums">
                          {formatLkr(receipt.cashTendered)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Change Returned:</span>
                        <span className="font-mono tabular-nums">
                          {formatLkr(receipt.changeReturned)}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="mx-auto w-[74mm] font-mono text-[10px] leading-tight text-black">
              <div className="border-b border-dashed border-black pb-2 text-center">
                <div className="text-xs font-bold">NPR METAL CRUSHER</div>
                <div>COMBINED COLLECTION RECEIPT</div>
                <div className="font-bold">{receipt.collectionNumber}</div>
                <div>{formatColomboDateTime(receipt.paidAt)}</div>
              </div>
              <div className="border-b border-dashed border-black py-1.5">
                <div className="break-words">Cust: {receipt.customerName}</div>
                <div>Tel: {receipt.customerPhone}</div>
                <div>Cashier: {receipt.receivedByName}</div>
              </div>
              <div className="border-b border-dashed border-black py-1.5">
                {receipt.allocations.map((alloc) => (
                  <div key={alloc.paymentId} className="mb-1 break-inside-avoid">
                    <div className="flex justify-between">
                      <span>{alloc.invoiceNumber}</span>
                      <span className="font-bold tabular-nums">
                        {formatLkr(alloc.amountApplied)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[9px]">
                      <span>{alloc.receiptNumber}</span>
                      <span className="tabular-nums">
                        Bal:{" "}
                        {alloc.resultingBalanceSnapshot !== null
                          ? formatLkr(alloc.resultingBalanceSnapshot)
                          : "—"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
              <div className="py-1.5">
                <div className="flex justify-between font-bold">
                  <span>TOTAL APPLIED:</span>
                  <span className="tabular-nums">{formatLkr(receipt.totalAppliedAmount)}</span>
                </div>
                {receipt.cashTendered !== null && receipt.changeReturned !== null && (
                  <>
                    <div className="flex justify-between">
                      <span>TENDERED:</span>
                      <span className="tabular-nums">{formatLkr(receipt.cashTendered)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>CHANGE:</span>
                      <span className="tabular-nums">{formatLkr(receipt.changeReturned)}</span>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
