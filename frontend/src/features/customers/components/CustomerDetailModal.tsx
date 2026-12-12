import { useCallback, useEffect, useState } from "react";
import { fetchCustomerDetail } from "../../../api/billing.ts";
import { ApiError } from "../../../api/client.ts";
import { Icon } from "../../../components/ui/Icon.tsx";
import type { CustomerDetail, CustomerDirectoryItem } from "../../../types/billing.ts";
import { formatColomboDateTime, formatLkr } from "../../../utils/formatters.ts";
import { CustomerStatementModal } from "./CustomerStatementModal.tsx";

interface CustomerDetailModalProps {
  customerId: number;
  isOwner: boolean;
  onClose: () => void;
  onEdit: (customer: CustomerDirectoryItem) => void;
  onSelectInvoice: (invoiceId: number) => void;
}

export function CustomerDetailModal({
  customerId,
  isOwner,
  onClose,
  onEdit,
  onSelectInvoice,
}: CustomerDetailModalProps) {
  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showStatement, setShowStatement] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchCustomerDetail(customerId);
      setDetail(data);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to load customer details."
      );
    } finally {
      setLoading(false);
    }
  }, [customerId]);

  useEffect(() => {
    void load();
  }, [load]);

  const customer = detail?.customer;
  const invoices = detail?.invoices ?? [];

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "PAID":
        return "border-emerald-200 bg-emerald-50 text-emerald-800";
      case "PARTIALLY_PAID":
        return "border-amber-200 bg-amber-50 text-amber-900";
      case "UNPAID":
        return "border-rose-200 bg-rose-50 text-rose-800";
      case "CANCELLED":
        return "border-slate-200 bg-slate-100 text-slate-600";
      case "REFUND_DUE":
        return "border-purple-200 bg-purple-50 text-purple-800";
      default:
        return "border-slate-200 bg-slate-50 text-slate-700";
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="customer-detail-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#071b35]/60 p-4 backdrop-blur-sm"
    >
      <div className="relative flex max-h-[90vh] w-full max-w-4xl flex-col rounded-3xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-100 p-6 sm:p-7">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#092547] text-white">
              <Icon name="customers" className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2
                  id="customer-detail-title"
                  className="text-xl font-extrabold text-[#092547]"
                >
                  {customer ? customer.name : `Customer #${customerId}`}
                </h2>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.06em] text-slate-700">
                  #{customerId}
                </span>
              </div>
              {customer && (
                <p className="mt-0.5 text-xs text-slate-500">
                  Tel: <strong>{customer.phone}</strong> · Delivery:{" "}
                  <strong>{customer.location}</strong>
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {customer && (
              <button
                type="button"
                onClick={() => setShowStatement(true)}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#124f8c] bg-white px-3.5 py-2 text-xs font-bold text-[#124f8c] shadow-sm hover:bg-blue-50"
              >
                <span>Account Statement</span>
              </button>
            )}
            {isOwner && customer && (
              <button
                type="button"
                onClick={() => onEdit(customer)}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-sm hover:bg-slate-50"
              >
                <span>Edit Profile</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              aria-label="Close modal"
            >
              <Icon name="close" className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-6 sm:p-7">
          {loading && (
            <div className="flex h-48 items-center justify-center text-sm font-semibold text-slate-500">
              Loading customer account details...
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-semibold text-rose-700"
            >
              {error}
            </div>
          )}

          {!loading && !error && customer && (
            <div className="space-y-6">
              {/* Financial KPI Cards */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Total Invoiced
                  </p>
                  <p className="mt-1 text-base font-extrabold text-[#092547] sm:text-lg">
                    {formatLkr(customer.totalBilled)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {customer.activeInvoiceCount} active invoices
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Total Paid
                  </p>
                  <p className="mt-1 text-base font-extrabold text-emerald-700 sm:text-lg">
                    {formatLkr(customer.totalPaid)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">Cash collections</p>
                </div>

                <div
                  className={`rounded-2xl border p-4 ${
                    Number(customer.outstandingBalance) > 0
                      ? "border-amber-300 bg-amber-50/80"
                      : "border-slate-200 bg-slate-50/70"
                  }`}
                >
                  <p className="text-[11px] font-bold uppercase tracking-wider text-amber-900">
                    Outstanding Balance
                  </p>
                  <p
                    className={`mt-1 text-base font-extrabold sm:text-lg ${
                      Number(customer.outstandingBalance) > 0
                        ? "text-amber-950"
                        : "text-slate-700"
                    }`}
                  >
                    {formatLkr(customer.outstandingBalance)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-amber-800">
                    {Number(customer.outstandingBalance) > 0
                      ? "Payment pending"
                      : "All settled"}
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Last Activity
                  </p>
                  <p className="mt-1 text-xs font-bold text-[#092547] sm:text-sm">
                    {customer.lastInvoiceAt
                      ? formatColomboDateTime(customer.lastInvoiceAt).slice(0, 11)
                      : "No invoices yet"}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">Latest invoice date</p>
                </div>
              </div>

              {/* Notes callout if any */}
              {customer.notes && (
                <div className="rounded-2xl border border-blue-100 bg-blue-50/50 p-4">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-blue-900">
                    Customer Notes
                  </p>
                  <p className="mt-1 text-xs text-slate-700">{customer.notes}</p>
                </div>
              )}

              {/* Linked Invoices Section */}
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-sm font-extrabold text-[#092547]">
                    Linked Invoice History ({invoices.length})
                  </h3>
                  <span className="text-[11px] text-slate-500">
                    Click invoice number to view full invoice breakdown
                  </span>
                </div>

                {invoices.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                    No invoices have been issued for this customer yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-2xl border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-[#f8fafc] text-[11px] font-bold uppercase tracking-wider text-slate-600">
                        <tr>
                          <th className="px-4 py-3">Invoice #</th>
                          <th className="px-4 py-3">Date</th>
                          <th className="px-4 py-3">Vehicle / Units</th>
                          <th className="px-4 py-3 text-right">Grand Total</th>
                          <th className="px-4 py-3 text-right">Paid</th>
                          <th className="px-4 py-3 text-right">Balance Due</th>
                          <th className="px-4 py-3 text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-slate-700">
                        {invoices.map((inv) => (
                          <tr
                            key={inv.id}
                            className="transition hover:bg-slate-50/80"
                          >
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onSelectInvoice(inv.id);
                                }}
                                className="font-extrabold text-[#124f8c] hover:underline"
                              >
                                {inv.invoiceNumber}
                              </button>
                            </td>
                            <td className="px-4 py-3 text-slate-500">
                              {inv.businessDate}
                            </td>
                            <td className="px-4 py-3">
                              <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                                {inv.vehicleCategory
                                  ? `${
                                      inv.vehicleCategory === "MIXED"
                                        ? "Mixed (Tractor & Tipper)"
                                        : inv.vehicleCategory
                                    } (${
                                      inv.unitSnapshot === "LOAD"
                                        ? "Load"
                                        : inv.unitSnapshot === "MIXED"
                                        ? "ft³ + Load"
                                        : (inv.unitSnapshot ?? "ft³")
                                    })`
                                  : "m³"}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right font-bold text-[#092547]">
                              {formatLkr(inv.effectiveGrandTotal)}
                            </td>
                            <td className="px-4 py-3 text-right font-semibold text-emerald-700">
                              {formatLkr(inv.paidAmount)}
                            </td>
                            <td className="px-4 py-3 text-right font-extrabold">
                              {Number(inv.balanceDue) > 0 ? (
                                <span className="text-amber-700">
                                  {formatLkr(inv.balanceDue)}
                                </span>
                              ) : (
                                <span className="text-slate-400">Rs. 0.00</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-center">
                              <span
                                className={`inline-block rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${getStatusBadge(
                                  inv.paymentStatus
                                )}`}
                              >
                                {inv.paymentStatus}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-slate-100 p-4 sm:p-5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-200 bg-white px-5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
        </div>
      </div>

      {showStatement && (
        <CustomerStatementModal
          customerId={customerId}
          customerName={customer?.name}
          onClose={() => setShowStatement(false)}
          onSelectInvoice={(id) => {
            setShowStatement(false);
            onSelectInvoice(id);
          }}
        />
      )}
    </div>
  );
}
