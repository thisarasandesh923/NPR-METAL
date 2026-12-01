import { useCallback, useEffect, useState } from "react";
import { fetchInvoiceDetail } from "../../../api/billing.ts";
import { ApiError } from "../../../api/client.ts";
import { reversePaymentEntry } from "../../../api/operations.ts";
import { Icon } from "../../../components/ui/Icon.tsx";
import { useLanguage } from "../../../i18n/LanguageContext.tsx";
import type { UserRole } from "../../../types/auth.ts";
import type {
  InvoiceDetail,
  InvoicePaymentRecord,
} from "../../../types/billing.ts";
import {
  formatColomboDateTime,
  formatLkr,
} from "../../../utils/formatters.ts";
import { InvoicePrintA5 } from "./InvoicePrintA5.tsx";
import { InvoicePrintThermal80 } from "./InvoicePrintThermal80.tsx";
import { RecordPaymentModal } from "./RecordPaymentModal.tsx";

interface InvoiceDetailPageProps {
  invoiceId?: number;
  initialInvoice?: InvoiceDetail;
  userRole?: UserRole;
  onBack: () => void;
  onCreateAnother?: () => void;
}

function getStatusClasses(status: InvoiceDetail["paymentStatus"]): string {
  switch (status) {
    case "PAID":
      return "bg-emerald-50 text-emerald-700 border-emerald-200";
    case "PARTIALLY_PAID":
      return "bg-amber-50 text-amber-800 border-amber-200";
    case "UNPAID":
      return "bg-rose-50 text-rose-700 border-rose-200";
    default:
      return "bg-slate-100 text-slate-700 border-slate-200";
  }
}

export function InvoiceDetailPage({
  invoiceId,
  initialInvoice,
  userRole,
  onBack,
  onCreateAnother,
}: InvoiceDetailPageProps) {
  const { t } = useLanguage();
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(
    initialInvoice ?? null
  );
  const [loading, setLoading] = useState(!initialInvoice && Boolean(invoiceId));
  const [error, setError] = useState<string | null>(null);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentSuccessNotice, setPaymentSuccessNotice] = useState<
    string | null
  >(null);
  const [reversingPayment, setReversingPayment] =
    useState<InvoicePaymentRecord | null>(null);
  const [reversalAmount, setReversalAmount] = useState("");
  const [reversalReason, setReversalReason] = useState("");
  const [reversalError, setReversalError] = useState<string | null>(null);
  const [reversingBusy, setReversingBusy] = useState(false);

  const loadFromServer = useCallback(async (id: number) => {
    setLoading(true);
    setError(null);
    try {
      const fresh = await fetchInvoiceDetail(id);
      setInvoice(fresh);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to load invoice details."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (invoiceId !== undefined && (!initialInvoice || initialInvoice.id !== invoiceId)) {
      void loadFromServer(invoiceId);
    }
  }, [initialInvoice, invoiceId, loadFromServer]);

  const getStatusLabel = (status: InvoiceDetail["paymentStatus"]): string => {
    switch (status) {
      case "PAID":
        return t("statusPaid");
      case "PARTIALLY_PAID":
        return t("statusPartiallyPaid");
      case "UNPAID":
        return t("statusUnpaid");
      case "CANCELLED":
        return t("statusCancelled");
      default:
        return status;
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-[1200px] p-6 md:p-10">
        <p className="text-sm font-semibold text-slate-500">
          {t("loading")}
        </p>
      </div>
    );
  }

  if (error || !invoice) {
    return (
      <div className="mx-auto max-w-[1200px] p-6 md:p-10">
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-white p-6"
        >
          <p className="font-bold text-rose-700">
            {error ?? "Invoice not found."}
          </p>
          <button
            type="button"
            onClick={onBack}
            className="mt-4 rounded-xl bg-[#092547] px-4 py-2.5 text-xs font-bold text-white"
          >
            {t("back")}
          </button>
        </div>
      </div>
    );
  }

  const canRecordPayment =
    invoice.invoiceStatus === "ISSUED" && Number(invoice.balanceDue) > 0;

  const handlePrint = (format: "a5" | "thermal80") => {
    if (typeof document === "undefined" || typeof window === "undefined") {
      return;
    }

    document.body.setAttribute("data-print-format", format);

    let styleEl = document.getElementById(
      "npr-print-page-style"
    ) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = "npr-print-page-style";
      document.head.appendChild(styleEl);
    }

    if (format === "thermal80") {
      styleEl.textContent = "@page { size: 80mm auto; margin: 2mm 0mm; }";
    } else {
      styleEl.textContent = "@page { size: A5 portrait; margin: 8mm; }";
    }

    const cleanup = () => {
      document.body.removeAttribute("data-print-format");
      if (styleEl && styleEl.parentNode) {
        styleEl.parentNode.removeChild(styleEl);
      }
      window.removeEventListener("afterprint", cleanup);
    };

    window.addEventListener("afterprint", cleanup);

    if (typeof window.print === "function") {
      window.print();
    }
  };

  return (
    <>
      <div className="no-print mx-auto max-w-[1250px] p-4 md:p-8 lg:p-10">
        {paymentSuccessNotice && (
          <div
            role="status"
            className="mb-5 flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-bold text-emerald-900"
          >
            <Icon name="check" className="h-5 w-5 shrink-0 text-emerald-600" />
            <span>{paymentSuccessNotice}</span>
          </div>
        )}

        <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.08em] text-[#f58220]">
              {t("invoiceDetailsCard")}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-extrabold text-[#092547] md:text-3xl">
                {invoice.invoiceNumber}
              </h1>
              {invoice.vehicleCategory && (
                <span className="rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-extrabold text-[#124f8c]">
                  {invoice.vehicleCategory === "TRACTOR" ? "🚜 Tractor Rate" : "🚚 Tipper Rate"}
                </span>
              )}
              <span
                className={`rounded-full border px-3 py-1 text-xs font-extrabold ${getStatusClasses(invoice.paymentStatus)}`}
              >
                {getStatusLabel(invoice.paymentStatus)}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {formatColomboDateTime(invoice.issuedAt)} · {t("issuedByLabel")}{" "}
              <strong>{invoice.issuedByName}</strong>
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={onBack}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              {t("backToInvoiceHistory")}
            </button>
            {onCreateAnother && (
              <button
                type="button"
                onClick={onCreateAnother}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-[#092547] hover:bg-slate-50"
              >
                {t("createAnotherBtn")}
              </button>
            )}
            {canRecordPayment && (
              <button
                type="button"
                onClick={() => setShowPaymentModal(true)}
                className="inline-flex items-center gap-2 rounded-xl bg-[#124f8c] px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#0d3f72]"
              >
                <Icon name="cash" className="h-4 w-4" />
                {t("recordPaymentBtn")}
              </button>
            )}
            <button
              type="button"
              onClick={() => handlePrint("a5")}
              className="inline-flex items-center gap-2 rounded-xl bg-[#f58220] px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#e77418]"
            >
              <Icon name="print" className="h-4 w-4" />
              {t("printA5Btn")}
            </button>
            <button
              type="button"
              onClick={() => handlePrint("thermal80")}
              className="inline-flex items-center gap-2 rounded-xl bg-[#092547] px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#103462]"
            >
              <Icon name="print" className="h-4 w-4" />
              {t("printThermalBtn")}
            </button>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
          <div className="space-y-6">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-extrabold uppercase tracking-[0.06em] text-slate-400">
                {t("customerInfoCard")}
              </h2>
              <p className="mt-2 text-lg font-extrabold text-[#092547]">
                {invoice.customerName}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                {t("customerPhone")}: <strong>{invoice.customerPhone}</strong> · {t("deliveryLocation")}:{" "}
                <strong>{invoice.customerLocation}</strong>
              </p>
              <p className="mt-1 text-xs text-slate-600">
                {t("stepTransport")}:{" "}
                <strong>
                  {invoice.hasTransport
                    ? `${t("withTransport")} (${formatLkr(invoice.transportFee)})`
                    : t("withoutTransport")}
                </strong>
              </p>
              {invoice.vehicleCategory && (
                <p className="mt-1 text-xs text-slate-600">
                  Vehicle Category / වාහන වර්ගය:{" "}
                  <strong>
                    {invoice.vehicleCategory === "TRACTOR" ? "Tractor (ට්‍රැක්ටර්)" : "Tipper (ටිපර්)"}
                  </strong>
                </p>
              )}
              {invoice.remarks && invoice.remarks.trim() !== "" && (
                <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
                  <p className="font-bold text-[#092547]">
                    Remarks / විශේෂ සටහන්:
                  </p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-slate-700">
                    {invoice.remarks}
                  </p>
                </div>
              )}
            </section>

            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                <h2 className="text-base font-extrabold text-[#092547]">
                  {t("purchasedItemsCard")}
                </h2>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-500">
                  <Icon name="lock" className="h-3.5 w-3.5" />
                  {t("serverLockedPrices")}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="bg-[#f8fafc]">
                      <th>#</th>
                      <th>{t("materialCol")}</th>
                      <th className="text-right">
                        {invoice.unitSnapshot ? `Quantity (${invoice.unitSnapshot})` : t("quantityCol")}
                      </th>
                      <th className="text-right">
                        {invoice.unitSnapshot ? `Unit Price (Rs./${invoice.unitSnapshot})` : t("unitPriceCol")}
                      </th>
                      <th className="text-right">{t("lineTotalCol")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.items.map((item, idx) => (
                      <tr key={item.id} className="border-t border-slate-100">
                        <td className="font-bold text-slate-400">{idx + 1}</td>
                        <td className="font-bold text-[#092547]">
                          {item.materialName}
                        </td>
                        <td className="text-right font-semibold">
                          {item.quantity} {item.unitSnapshot || invoice.unitSnapshot || "m³"}
                        </td>
                        <td className="text-right">{formatLkr(item.unitPrice)}</td>
                        <td className="text-right font-extrabold text-[#092547]">
                          {formatLkr(item.lineTotal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                <h2 className="text-base font-extrabold text-[#092547]">
                  {t("paymentLedgerCard")} ({invoice.payments.length})
                </h2>
                <span className="text-xs text-slate-400">Cash Only</span>
              </div>
              {invoice.payments.length === 0 ? (
                <p className="p-5 text-xs text-slate-500">
                  {t("noPaymentsYet")}
                </p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {invoice.payments.map((pay) => {
                    const hasCashTendered =
                      pay.cashTendered !== null &&
                      pay.cashTendered !== undefined &&
                      pay.cashTendered.trim() !== "";
                    const hasChangeReturned =
                      pay.changeReturned !== null &&
                      pay.changeReturned !== undefined &&
                      pay.changeReturned.trim() !== "";

                    return (
                      <li
                        key={pay.id}
                        data-testid={`payment-receipt-${pay.receiptNumber}`}
                        className="p-4 transition-colors hover:bg-slate-50/60 sm:px-5"
                      >
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                              <span className="text-sm font-extrabold text-[#124f8c]">
                                {pay.receiptNumber}
                              </span>
                              <span className="text-xs font-semibold text-slate-700">
                                {pay.cashierName}
                              </span>
                              <span className="text-xs text-slate-500">
                                {formatColomboDateTime(pay.createdAt)}
                              </span>
                            </div>
                            {pay.notes && pay.notes.trim() !== "" && (
                              <p className="break-words text-xs text-slate-500">
                                {t("remarks")}: {pay.notes}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-col gap-2 sm:items-end">
                            <div className="grid grid-cols-1 gap-1.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs tabular-nums sm:min-w-[270px]">
                              <div className="flex items-center justify-between gap-4">
                                <span className="font-semibold text-slate-600">
                                  Payment Applied
                                </span>
                                <span className="font-extrabold text-emerald-700">
                                  {formatLkr(pay.amount)}
                                </span>
                              </div>
                              {hasCashTendered && (
                                <div className="flex items-center justify-between gap-4">
                                  <span className="text-slate-600">
                                    Cash Tendered / ලැබුණු මුදල
                                  </span>
                                  <span className="font-bold text-[#092547]">
                                    {formatLkr(pay.cashTendered!)}
                                  </span>
                                </div>
                              )}
                              {hasChangeReturned && (
                                <div className="flex items-center justify-between gap-4">
                                  <span className="text-slate-600">
                                    Change Returned / ඉතිරි මුදල
                                  </span>
                                  <span className="font-bold text-amber-800">
                                    {formatLkr(pay.changeReturned!)}
                                  </span>
                                </div>
                              )}
                            </div>

                            {userRole === "OWNER" && (
                              <button
                                type="button"
                                onClick={() => {
                                  setReversingPayment(pay);
                                  setReversalAmount(pay.amount);
                                  setReversalReason("");
                                  setReversalError(null);
                                }}
                                className="self-start rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-100 sm:self-end"
                              >
                                Reverse Entry
                              </button>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              {invoice.adjustments && invoice.adjustments.length > 0 && (
                <div className="border-t border-slate-200 bg-amber-50/40 px-5 py-4">
                  <h3 className="mb-2 text-xs font-extrabold uppercase tracking-wider text-amber-900">
                    Auditable Payment Reversals ({invoice.adjustments.length})
                  </h3>
                  <ul className="space-y-1.5 text-xs">
                    {invoice.adjustments.map((adj) => (
                      <li key={adj.id} className="flex flex-wrap justify-between gap-2 text-slate-700">
                        <span>
                          <strong>{adj.adjustmentNumber}</strong> ({adj.adjustmentType} on{" "}
                          {adj.receiptNumber}): &ldquo;{adj.reason}&rdquo; &mdash;{" "}
                          {adj.authorizedByOwnerName}
                        </span>
                        <strong className="text-rose-700">
                          -{formatLkr(adj.adjustmentAmount)}
                        </strong>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          </div>

          <aside className="h-fit rounded-2xl bg-[#092547] p-6 text-white shadow-lg">
            <h2 className="border-b border-white/10 pb-4 text-base font-extrabold">
              {t("summaryTitle")}
            </h2>
            <div className="mt-4 space-y-3 text-sm">
              <div className="flex justify-between text-blue-100/75">
                <span>{t("subtotalPreview")}</span>
                <strong className="text-white">{formatLkr(invoice.subtotal)}</strong>
              </div>
              <div className="flex justify-between text-blue-100/75">
                <span>{t("transportFee")}</span>
                <strong className="text-white">
                  {formatLkr(invoice.transportFee)}
                </strong>
              </div>
              <div className="flex justify-between border-t border-dashed border-white/20 pt-3">
                <span className="font-bold">{t("grandTotal")}</span>
                <strong className="text-xl font-extrabold text-[#ff9b43]">
                  {formatLkr(invoice.grandTotal)}
                </strong>
              </div>
              <div className="flex justify-between text-blue-100/75">
                <span>{t("paidAmount")}</span>
                <strong className="text-emerald-300">
                  {formatLkr(invoice.paidAmount)}
                </strong>
              </div>
              <div className="rounded-xl bg-white/[0.08] p-4">
                <div className="flex items-end justify-between">
                  <span className="text-xs font-bold text-blue-100/80">
                    {t("balanceDue")}
                  </span>
                  <strong className="text-lg font-extrabold">
                    {formatLkr(invoice.balanceDue)}
                  </strong>
                </div>
              </div>
            </div>
          </aside>
        </div>
      </div>

      <InvoicePrintA5 invoice={invoice} />
      <InvoicePrintThermal80 invoice={invoice} />

      {showPaymentModal && (
        <RecordPaymentModal
          invoice={invoice}
          onClose={() => setShowPaymentModal(false)}
          onSuccess={(updatedInvoice, receiptNumber) => {
            setInvoice(updatedInvoice);
            setShowPaymentModal(false);
            setPaymentSuccessNotice(
              `Cash payment recorded cleanly (${receiptNumber}). Updated balance: ${formatLkr(updatedInvoice.balanceDue)}.`
            );
          }}
        />
      )}

      {reversingPayment && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Reverse payment entry ${reversingPayment.receiptNumber}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#092547]/55 p-4 backdrop-blur-sm"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (reversalReason.trim().length < 10) {
                setReversalError("Adjustment reason must be at least 10 characters.");
                return;
              }
              setReversingBusy(true);
              setReversalError(null);
              try {
                const res = await reversePaymentEntry(reversingPayment.id, {
                  adjustmentType: "ENTRY_REVERSAL",
                  amount: reversalAmount.trim(),
                  reason: reversalReason.trim(),
                  idempotencyKey: `adj-${crypto.randomUUID()}`,
                });
                setInvoice(res.invoice);
                setReversingPayment(null);
                setPaymentSuccessNotice(
                  `Recorded auditable entry reversal on ${reversingPayment.receiptNumber}. Updated balance due: ${formatLkr(res.invoice.balanceDue)}.`
                );
              } catch (err) {
                setReversalError(
                  err instanceof ApiError
                    ? err.message
                    : "Failed to record payment entry reversal."
                );
              } finally {
                setReversingBusy(false);
              }
            }}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
          >
            <h3 className="text-base font-extrabold text-[#092547]">
              Owner Entry Reversal &mdash; {reversingPayment.receiptNumber}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Creates a permanent append-only <code>ENTRY_REVERSAL</code> audit record without modifying or deleting the original receipt ({formatLkr(reversingPayment.amount)}).
            </p>
            {reversalError && (
              <div role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs font-semibold text-rose-700">
                {reversalError}
              </div>
            )}
            <div className="mt-4 space-y-3 text-xs">
              <label className="block font-bold text-slate-600">
                Reversal Amount (LKR)
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={reversingPayment.amount}
                  required
                  value={reversalAmount}
                  onChange={(e) => setReversalAmount(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-bold text-[#092547]"
                />
              </label>
              <label className="block font-bold text-slate-600">
                Audit Reason (Min 10 characters)
                <textarea
                  rows={3}
                  required
                  minLength={10}
                  placeholder="e.g., Cashier mistyped Rs. 15,000 instead of Rs. 5,000 cash received."
                  value={reversalReason}
                  onChange={(e) => setReversalReason(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-[#092547]"
                />
              </label>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReversingPayment(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-bold text-slate-600"
              >
                {t("cancel")}
              </button>
              <button
                type="submit"
                disabled={reversingBusy}
                className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-bold text-white hover:bg-amber-700"
              >
                {reversingBusy ? t("saving") : "Confirm Entry Reversal"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
