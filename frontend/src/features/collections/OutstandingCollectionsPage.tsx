import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchCustomerDetail,
  fetchInvoiceDetail,
  fetchOutstandingInvoicesForCollection,
} from "../../api/billing.ts";
import { ApiError } from "../../api/client.ts";
import { Icon } from "../../components/ui/Icon.tsx";
import { Pagination } from "../../components/ui/Pagination.tsx";
import {
  EmptyState,
  ErrorBanner,
  LoadingSkeleton,
} from "../../components/ui/StateFeedback.tsx";
import { useLanguage } from "../../i18n/LanguageContext.tsx";
import type {
  CustomerDetail,
  InvoiceDetail,
  OutstandingInvoiceCollectionRow,
  OutstandingInvoicesResult,
} from "../../types/billing.ts";
import {
  formatColomboDateTime,
  formatLkr,
} from "../../utils/formatters.ts";
import { RecordPaymentModal } from "../invoices/components/RecordPaymentModal.tsx";
import { PaymentReceiptModal } from "../payments/PaymentReceiptModal.tsx";
import { CombinedCollectionReceiptModal } from "../payments/CombinedCollectionReceiptModal.tsx";
import { CustomerStatementModal } from "../customers/components/CustomerStatementModal.tsx";
import { CollectCustomerPaymentModal } from "./CollectCustomerPaymentModal.tsx";

interface OutstandingCollectionsPageProps {
  onSelectInvoice: (invoiceId: number) => void;
}

interface CollectionSuccessBanner {
  paymentId?: number;
  receiptNumber: string;
  invoiceId: number;
  invoiceNumber: string;
  amountPaid: string;
  updatedBalance: string;
  updatedStatus: string;
  paidAt: string;
}

export function OutstandingCollectionsPage({
  onSelectInvoice,
}: OutstandingCollectionsPageProps) {
  const { t } = useLanguage();

  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "UNPAID" | "PARTIAL">(
    "ALL"
  );
  const [sortOrder, setSortOrder] = useState<"oldest_first" | "recent_first">(
    "oldest_first"
  );
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(
    null
  );
  const [page, setPage] = useState(1);

  const [data, setData] = useState<OutstandingInvoicesResult | null>(null);
  const [customerDetail, setCustomerDetail] =
    useState<CustomerDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingCustomer, setLoadingCustomer] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activePaymentInvoice, setActivePaymentInvoice] =
    useState<InvoiceDetail | null>(null);
  const [loadingModalInvoiceId, setLoadingModalInvoiceId] = useState<
    number | null
  >(null);
  const [modalLoadError, setModalLoadError] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] =
    useState<CollectionSuccessBanner | null>(null);
  const [activeReceiptPaymentId, setActiveReceiptPaymentId] = useState<
    number | null
  >(null);
  const [activeCollectionBatchId, setActiveCollectionBatchId] = useState<
    number | null
  >(null);
  const [showCollectCustomerModal, setShowCollectCustomerModal] =
    useState(false);
  const [showCustomerStatement, setShowCustomerStatement] = useState(false);

  const reqSeqRef = useRef(0);

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setPage(1);
      setDebouncedSearch(searchInput.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadOutstanding = useCallback(
    async (signal?: AbortSignal) => {
      if (dateFrom && dateTo && dateFrom > dateTo) {
        setError("From date cannot be after To date.");
        setLoading(false);
        return;
      }

      const seq = ++reqSeqRef.current;
      setLoading(true);
      setError(null);

      try {
        const res = await fetchOutstandingInvoicesForCollection(
          {
            search: debouncedSearch || undefined,
            status: statusFilter,
            customerId: selectedCustomerId ?? undefined,
            dateFrom: dateFrom || undefined,
            dateTo: dateTo || undefined,
            sort: sortOrder,
            page,
            pageSize: 20,
          },
          signal
        );
        if (signal?.aborted || reqSeqRef.current !== seq) return;
        setData(res);
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        if (reqSeqRef.current === seq) {
          setError(
            err instanceof ApiError
              ? err.message
              : "Failed to load outstanding invoices."
          );
        }
      } finally {
        if (!signal?.aborted && reqSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [
      debouncedSearch,
      statusFilter,
      selectedCustomerId,
      dateFrom,
      dateTo,
      sortOrder,
      page,
    ]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadOutstanding(controller.signal);
    return () => controller.abort();
  }, [loadOutstanding]);

  const loadSelectedCustomer = useCallback(async (customerId: number) => {
    setLoadingCustomer(true);
    try {
      const detail = await fetchCustomerDetail(customerId);
      setCustomerDetail(detail);
    } catch {
      setCustomerDetail(null);
    } finally {
      setLoadingCustomer(false);
    }
  }, []);

  useEffect(() => {
    if (selectedCustomerId !== null) {
      void loadSelectedCustomer(selectedCustomerId);
    } else {
      setCustomerDetail(null);
    }
  }, [selectedCustomerId, loadSelectedCustomer]);

  async function openRecordPayment(row: OutstandingInvoiceCollectionRow) {
    setLoadingModalInvoiceId(row.invoiceId);
    setModalLoadError(null);
    try {
      const fresh = await fetchInvoiceDetail(row.invoiceId);
      setActivePaymentInvoice(fresh);
    } catch (err) {
      setModalLoadError(
        err instanceof ApiError
          ? err.message
          : "Failed to load latest invoice balance."
      );
    } finally {
      setLoadingModalInvoiceId(null);
    }
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-4 md:p-8 lg:p-10">
      {/* Header */}
      <section className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div>
          <p className="mb-1 text-xs font-extrabold uppercase tracking-[0.06em] text-[#f58220]">
            Credit Recovery &amp; Counter Settlement (CASH ONLY)
          </p>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#092547] md:text-[30px]">
            {t("navOutstandingCollections")}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Search unpaid or partially paid invoices by customer, phone, or invoice number and record cash settlements against the original invoice.
          </p>
        </div>

        {data && (
          <div className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white px-5 py-3 shadow-sm">
            <div>
              <p className="text-[11px] font-bold uppercase text-slate-400">
                Collectible Invoices
              </p>
              <p className="text-lg font-extrabold tabular-nums text-[#092547]">
                {data.pagination.totalItems}
              </p>
            </div>
            <div className="h-8 w-px bg-slate-200" />
            <div>
              <p className="text-[11px] font-bold uppercase text-slate-400">
                Filtered Outstanding
              </p>
              <p className="text-lg font-extrabold tabular-nums text-[#c75d06]">
                {formatLkr(data.filteredOutstandingTotal)}
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Successful Payment Confirmation Banner */}
      {successBanner && (
        <section
          role="status"
          aria-live="polite"
          className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1 text-xs text-emerald-900">
              <p className="text-sm font-extrabold">
                Payment Recorded &middot; Receipt {successBanner.receiptNumber}
              </p>
              <p>
                Invoice <strong>{successBanner.invoiceNumber}</strong> &middot;
                Received{" "}
                <strong className="tabular-nums">
                  {formatLkr(successBanner.amountPaid)}
                </strong>{" "}
                &middot; Updated Balance:{" "}
                <strong className="tabular-nums">
                  {formatLkr(successBanner.updatedBalance)}
                </strong>{" "}
                ({successBanner.updatedStatus.replace("_", " ")}) &middot;{" "}
                {formatColomboDateTime(successBanner.paidAt)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {successBanner.paymentId !== undefined && (
                <button
                  type="button"
                  onClick={() =>
                    setActiveReceiptPaymentId(successBanner.paymentId ?? null)
                  }
                  className="rounded-lg border border-[#124f8c] bg-white px-3 py-1.5 text-xs font-bold text-[#124f8c] transition duration-150 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c] motion-reduce:transition-none"
                >
                  {t("viewPrintReceiptBtn")}
                </button>
              )}
              <button
                type="button"
                onClick={() => onSelectInvoice(successBanner.invoiceId)}
                className="rounded-lg bg-[#092547] px-3 py-1.5 text-xs font-bold text-white transition duration-150 hover:bg-[#124f8c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c] motion-reduce:transition-none"
              >
                View Invoice &amp; Receipt
              </button>
              <button
                type="button"
                onClick={() => setSuccessBanner(null)}
                className="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
              >
                Continue Collecting
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Search & Filters */}
      <section
        aria-label="Outstanding invoice search and filters"
        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
      >
        <div className="grid gap-3 md:grid-cols-12">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              setDebouncedSearch(searchInput.trim());
            }}
            className="flex items-center gap-2 md:col-span-5"
          >
            <input
              type="search"
              aria-label="Search outstanding invoices"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search customer name, phone, or invoice #..."
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm text-[#092547] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c]"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput("");
                  setDebouncedSearch("");
                  setPage(1);
                }}
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
              >
                Clear
              </button>
            )}
          </form>

          <div className="md:col-span-2">
            <select
              aria-label="Filter payment status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as typeof statusFilter);
                setPage(1);
              }}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-[#092547]"
            >
              <option value="ALL">All Outstanding</option>
              <option value="UNPAID">Unpaid Only</option>
              <option value="PARTIAL">Partially Paid</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              aria-label="Sort outstanding invoices"
              value={sortOrder}
              onChange={(e) => {
                setSortOrder(e.target.value as typeof sortOrder);
                setPage(1);
              }}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-[#092547]"
            >
              <option value="oldest_first">Oldest First</option>
              <option value="recent_first">Recent First</option>
            </select>
          </div>

          <div className="flex items-center gap-2 md:col-span-3">
            <input
              type="date"
              aria-label="Issued from date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs font-semibold text-[#092547]"
            />
            <span className="text-xs text-slate-400">to</span>
            <input
              type="date"
              aria-label="Issued to date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs font-semibold text-[#092547]"
            />
          </div>
        </div>
      </section>

      {/* Customer-Level Context Panel */}
      {selectedCustomerId !== null && (
        <section
          aria-label="Selected customer outstanding summary"
          className="rounded-2xl border border-[#124f8c]/25 bg-blue-50/40 p-4 shadow-sm"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            {loadingCustomer ? (
              <p className="text-xs font-semibold text-slate-600">
                Loading customer balance profile...
              </p>
            ) : customerDetail ? (
              <div className="space-y-1 text-xs">
                <p className="text-sm font-extrabold text-[#092547]">
                  {customerDetail.customer.name} &middot;{" "}
                  <span className="font-semibold text-slate-600">
                    {customerDetail.customer.phone}
                  </span>
                </p>
                <p className="text-slate-600">
                  Location: {customerDetail.customer.location} &middot; Active
                  Invoices:{" "}
                  <strong>{customerDetail.customer.activeInvoiceCount}</strong>{" "}
                  &middot; Total Paid:{" "}
                  <strong className="tabular-nums text-emerald-700">
                    {formatLkr(customerDetail.customer.totalPaid)}
                  </strong>{" "}
                  &middot; Customer Outstanding:{" "}
                  <strong className="tabular-nums text-[#c75d06]">
                    {formatLkr(customerDetail.customer.outstandingBalance)}
                  </strong>
                </p>
              </div>
            ) : (
              <p className="text-xs font-semibold text-slate-600">
                Filtered by Customer #{selectedCustomerId}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowCollectCustomerModal(true)}
                className="rounded-lg bg-[#f58220] px-3 py-1.5 text-xs font-bold text-white transition-colors hover:bg-[#e07212]"
              >
                {t("collectCustomerPaymentBtn")}
              </button>
              <button
                type="button"
                onClick={() => setShowCustomerStatement(true)}
                className="rounded-lg border border-[#124f8c] bg-white px-3 py-1.5 text-xs font-bold text-[#124f8c] hover:bg-blue-50"
              >
                {t("accountStatementBtn")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedCustomerId(null);
                  setPage(1);
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                Show All Customers
              </button>
            </div>
          </div>
        </section>
      )}

      {error && (
        <ErrorBanner message={error} onRetry={() => void loadOutstanding()} />
      )}
      {modalLoadError && (
        <ErrorBanner
          message={modalLoadError}
          onRetry={() => setModalLoadError(null)}
          retryLabel="Dismiss"
        />
      )}

      {/* Results */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loading && !data ? (
          <LoadingSkeleton rows={6} variant="table" />
        ) : !data || data.rows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No outstanding invoices found"
              description="All matching invoices are either fully settled, cancelled, or outside the current filter."
            />
          </div>
        ) : (
          <>
            {/* Mobile cards */}
            <div className="divide-y divide-slate-100 md:hidden">
              {data.rows.map((row) => (
                <div key={row.invoiceId} className="space-y-2.5 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-extrabold text-[#124f8c]">
                      {row.invoiceNumber}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        row.paymentStatus === "UNPAID"
                          ? "bg-rose-100 text-rose-800"
                          : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {row.paymentStatus === "PARTIAL"
                        ? "PARTIALLY PAID"
                        : "UNPAID"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCustomerId(row.customerId);
                      setPage(1);
                    }}
                    className="text-left text-sm font-bold text-[#092547] hover:underline"
                  >
                    {row.customerName} &middot; {row.customerPhone}
                  </button>
                  <div className="flex justify-between text-xs text-slate-600">
                    <span>
                      Issued: {row.businessDate} ({row.ageDays}d)
                    </span>
                    <span className="font-extrabold tabular-nums text-[#c75d06]">
                      Due: {formatLkr(row.balanceDue)}
                    </span>
                  </div>
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onSelectInvoice(row.invoiceId)}
                      className="flex-1 rounded-xl border border-slate-200 py-2 text-xs font-bold text-[#124f8c]"
                    >
                      View Invoice
                    </button>
                    <button
                      type="button"
                      disabled={loadingModalInvoiceId === row.invoiceId}
                      onClick={() => void openRecordPayment(row)}
                      className="flex-1 rounded-xl bg-[#092547] py-2 text-xs font-bold text-white disabled:opacity-50"
                    >
                      {loadingModalInvoiceId === row.invoiceId
                        ? "Loading..."
                        : "Record Payment"}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[920px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase text-slate-500">
                    <th className="px-4 py-3">Invoice</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Issued / Age</th>
                    <th className="px-4 py-3 text-right">Original Total</th>
                    <th className="px-4 py-3 text-right">Effective Paid</th>
                    <th className="px-4 py-3 text-right">Balance Due</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.rows.map((row) => (
                    <tr
                      key={row.invoiceId}
                      className="transition duration-150 hover:bg-slate-50/90 motion-reduce:transition-none"
                    >
                      <td className="px-4 py-3 font-extrabold text-[#124f8c]">
                        {row.invoiceNumber}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCustomerId(row.customerId);
                            setPage(1);
                          }}
                          className="text-left font-bold text-[#092547] hover:text-[#124f8c] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c]"
                        >
                          {row.customerName}
                        </button>
                        <div className="text-[11px] text-slate-500">
                          {row.customerPhone}
                        </div>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-slate-600">
                        <div>{row.businessDate}</div>
                        <div className="text-[11px] text-slate-400">
                          {row.ageDays === 0 ? "Today" : `${row.ageDays}d ago`}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-slate-700">
                        {formatLkr(row.originalGrandTotal)}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-emerald-700">
                        <div>{formatLkr(row.effectivePaid)}</div>
                        {row.hasAdjustmentsOrCredits && (
                          <div className="text-[10px] font-medium text-slate-500">
                            Net of adj./credits
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-extrabold tabular-nums text-[#c75d06]">
                        {formatLkr(row.balanceDue)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                            row.paymentStatus === "UNPAID"
                              ? "bg-rose-100 text-rose-800"
                              : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {row.paymentStatus === "PARTIAL"
                            ? "PARTIALLY PAID"
                            : "UNPAID"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectInvoice(row.invoiceId)}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#124f8c] transition duration-150 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c] motion-reduce:transition-none"
                          >
                            View Invoice
                          </button>
                          <button
                            type="button"
                            disabled={loadingModalInvoiceId === row.invoiceId}
                            onClick={() => void openRecordPayment(row)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#092547] px-3 py-1.5 text-[11px] font-bold text-white transition duration-150 hover:bg-[#124f8c] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c] disabled:opacity-50 motion-reduce:transition-none"
                          >
                            <Icon name="payments" className="h-3.5 w-3.5" />
                            {loadingModalInvoiceId === row.invoiceId
                              ? "Loading..."
                              : "Record Payment"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <Pagination
              page={data.pagination.page}
              pageSize={data.pagination.pageSize}
              totalItems={data.pagination.totalItems}
              totalPages={data.pagination.totalPages}
              onPageChange={setPage}
              itemLabel="outstanding invoices"
            />
          </>
        )}
      </section>

      {activePaymentInvoice && (
        <RecordPaymentModal
          invoice={activePaymentInvoice}
          onClose={() => setActivePaymentInvoice(null)}
          onRefreshInvoice={async () => {
            const refreshed = await fetchInvoiceDetail(activePaymentInvoice.id);
            setActivePaymentInvoice(refreshed);
            void loadOutstanding();
          }}
          onSuccess={(updatedInvoice, receiptNumber) => {
            const latestPayment = updatedInvoice.payments[0];
            setActivePaymentInvoice(null);
            setSuccessBanner({
              paymentId: latestPayment?.id,
              receiptNumber,
              invoiceId: updatedInvoice.id,
              invoiceNumber: updatedInvoice.invoiceNumber,
              amountPaid: latestPayment?.amount ?? "0.00",
              updatedBalance: updatedInvoice.balanceDue,
              updatedStatus: updatedInvoice.paymentStatus,
              paidAt: latestPayment?.createdAt ?? new Date().toISOString(),
            });
            void loadOutstanding();
            if (selectedCustomerId !== null) {
              void loadSelectedCustomer(selectedCustomerId);
            }
          }}
        />
      )}

      {activeReceiptPaymentId !== null && (
        <PaymentReceiptModal
          paymentId={activeReceiptPaymentId}
          onClose={() => setActiveReceiptPaymentId(null)}
          onViewInvoice={(invId) => {
            setActiveReceiptPaymentId(null);
            onSelectInvoice(invId);
          }}
          onViewCombinedReceipt={(batchId) => {
            setActiveReceiptPaymentId(null);
            setActiveCollectionBatchId(batchId);
          }}
        />
      )}

      {showCollectCustomerModal && selectedCustomerId !== null && (
        <CollectCustomerPaymentModal
          customerId={selectedCustomerId}
          onClose={() => setShowCollectCustomerModal(false)}
          onSuccess={(receipt) => {
            setShowCollectCustomerModal(false);
            setActiveCollectionBatchId(receipt.collectionBatchId);
            void loadOutstanding();
            void loadSelectedCustomer(selectedCustomerId);
          }}
        />
      )}

      {activeCollectionBatchId !== null && (
        <CombinedCollectionReceiptModal
          collectionBatchId={activeCollectionBatchId}
          onClose={() => setActiveCollectionBatchId(null)}
          onViewInvoice={(invId) => {
            setActiveCollectionBatchId(null);
            onSelectInvoice(invId);
          }}
        />
      )}

      {showCustomerStatement && selectedCustomerId !== null && (
        <CustomerStatementModal
          customerId={selectedCustomerId}
          customerName={customerDetail?.customer.name}
          onClose={() => setShowCustomerStatement(false)}
          onSelectInvoice={(invId) => {
            setShowCustomerStatement(false);
            onSelectInvoice(invId);
          }}
        />
      )}
    </div>
  );
}
