import { useCallback, useEffect, useState } from "react";
import { fetchCustomerDirectory } from "../../api/billing.ts";
import { ApiError } from "../../api/client.ts";
import { Icon } from "../../components/ui/Icon.tsx";
import { useLanguage } from "../../i18n/LanguageContext.tsx";
import type {
  CustomerDirectoryItem,
  CustomerDirectorySummary,
} from "../../types/billing.ts";
import { formatLkr } from "../../utils/formatters.ts";
import { CustomerDetailModal } from "./components/CustomerDetailModal.tsx";
import { CustomerModal } from "./components/CustomerModal.tsx";

interface CustomersPageProps {
  onSelectInvoice: (invoiceId: number) => void;
  isOwner: boolean;
}

export function CustomersPage({ onSelectInvoice, isOwner }: CustomersPageProps) {
  const { t } = useLanguage();

  const [customers, setCustomers] = useState<CustomerDirectoryItem[]>([]);
  const [summary, setSummary] = useState<CustomerDirectorySummary | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [limit] = useState(25);

  const [searchQuery, setSearchQuery] = useState("");
  const [hasBalanceFilter, setHasBalanceFilter] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modals state
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null);
  const [customerModalData, setCustomerModalData] = useState<
    CustomerDirectoryItem | null | undefined
  >(undefined); // undefined = closed, null = register new, object = edit

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetchCustomerDirectory({
        q: searchQuery,
        hasBalance: hasBalanceFilter,
        page,
        limit,
      });
      setCustomers(response.customers);
      setTotal(response.total);
      setTotalPages(response.totalPages);
      setSummary(response.summary);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to load customer directory."
      );
    } finally {
      setLoading(false);
    }
  }, [searchQuery, hasBalanceFilter, page, limit]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData();
    }, 180);
    return () => clearTimeout(timer);
  }, [loadData]);

  // When search or balance filter changes, reset to page 1
  const handleSearchChange = (val: string) => {
    setSearchQuery(val);
    setPage(1);
  };

  const handleToggleBalanceFilter = () => {
    setHasBalanceFilter((prev) => !prev);
    setPage(1);
  };

  return (
    <div className="mx-auto max-w-[1500px] p-4 md:p-8 lg:p-10">
      {/* Header Section */}
      <section className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.08em] text-[#f58220]">
            Customer Directory & Receivables
          </p>
          <h1 className="mt-1 text-2xl font-extrabold text-[#092547] md:text-[30px]">
            {t("navCustomers")}
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Search customer records, track dynamic outstanding balances, and view linked invoices
          </p>
        </div>

        {isOwner && (
          <button
            type="button"
            onClick={() => setCustomerModalData(null)}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#f58220] px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#e77418]"
          >
            <Icon name="plus" className="h-4 w-4" />
            <span>Register Customer</span>
          </button>
        )}
      </section>

      {/* Global Dataset Summary KPI Cards */}
      <section className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        {/* Total Customers */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Total Customers
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-[#124f8c]">
              <Icon name="customers" className="h-5 w-5" />
            </div>
          </div>
          <p className="mt-2 text-2xl font-black text-[#092547]">
            {summary?.totalCustomers ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-400">Total registered in workshop directory</p>
        </div>

        {/* Total Outstanding Receivables */}
        <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-amber-900">
              Total Outstanding Receivables
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
              <Icon name="balance" className="h-5 w-5" />
            </div>
          </div>
          <p className="mt-2 text-2xl font-black text-amber-950">
            {formatLkr(summary?.totalReceivables ?? "0.00")}
          </p>
          <p className="mt-1 text-xs text-amber-800">Unpaid balance across all client invoices</p>
        </div>

        {/* Customers with Balance */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Accounts With Balance
            </span>
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-50 text-rose-700">
              <Icon name="payments" className="h-5 w-5" />
            </div>
          </div>
          <p className="mt-2 text-2xl font-black text-[#092547]">
            {summary?.customersWithBalanceCount ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-400">Clients currently carrying open credit</p>
        </div>
      </section>

      {/* Search and Filters Bar */}
      <section className="mb-6 flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <input
            type="search"
            aria-label="Search customers by name, phone, or location"
            value={searchQuery}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="Search customers by name, phone, or location..."
            className="form-control bg-slate-50/70"
          />
        </div>

        <button
          type="button"
          onClick={handleToggleBalanceFilter}
          className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-bold transition ${
            hasBalanceFilter
              ? "border-amber-400 bg-amber-500 text-white shadow-sm"
              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          <Icon name="balance" className="h-4 w-4" />
          <span>With Outstanding Balance Only</span>
        </button>

        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          title="Refresh Directory"
        >
          <span>Refresh</span>
        </button>
      </section>

      {/* Error state */}
      {error && (
        <div
          role="alert"
          className="mb-6 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-semibold text-rose-700"
        >
          {error}
        </div>
      )}

      {/* Customer Table */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loading && (
          <div className="flex h-48 items-center justify-center text-sm font-semibold text-slate-500">
            Loading customers directory...
          </div>
        )}

        {!loading && customers.length === 0 && (
          <div className="flex h-48 flex-col items-center justify-center p-6 text-center">
            <Icon name="customers" className="h-10 w-10 text-slate-300" />
            <p className="mt-2 text-sm font-bold text-[#092547]">No customers found</p>
            <p className="mt-1 text-xs text-slate-500">
              {searchQuery || hasBalanceFilter
                ? "Try adjusting your search criteria or clearing filters."
                : "Register your first customer to begin tracking balances and invoices."}
            </p>
          </div>
        )}

        {!loading && customers.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-[#f8fafc] text-[11px] font-bold uppercase tracking-wider text-slate-600">
                <tr>
                  <th className="px-5 py-3.5">Customer Name</th>
                  <th className="px-5 py-3.5">Phone & Location</th>
                  <th className="px-5 py-3.5 text-center">Invoices</th>
                  <th className="px-5 py-3.5 text-right">Total Billed</th>
                  <th className="px-5 py-3.5 text-right">Total Paid</th>
                  <th className="px-5 py-3.5 text-right">Outstanding Balance</th>
                  <th className="px-5 py-3.5 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {customers.map((c) => {
                  const hasDebt = Number(c.outstandingBalance) > 0;
                  return (
                    <tr
                      key={c.id}
                      className="transition hover:bg-slate-50/80"
                    >
                      {/* Name & ID */}
                      <td className="px-5 py-4">
                        <button
                          type="button"
                          onClick={() => setSelectedCustomerId(c.id)}
                          className="text-left font-bold text-[#092547] hover:text-[#124f8c]"
                        >
                          <span className="text-sm font-extrabold">{c.name}</span>
                          <span className="ml-2 inline-block rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-500">
                            #{c.id}
                          </span>
                        </button>
                      </td>

                      {/* Phone & Location */}
                      <td className="px-5 py-4">
                        <p className="font-semibold text-slate-800">{c.phone}</p>
                        <p className="text-[11px] text-slate-500">{c.location}</p>
                      </td>

                      {/* Invoices Count */}
                      <td className="px-5 py-4 text-center">
                        <span className="inline-block rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                          {c.activeInvoiceCount} active
                        </span>
                        {c.cancelledInvoiceCount > 0 && (
                          <span className="ml-1 text-[10px] text-slate-400">
                            ({c.cancelledInvoiceCount} void)
                          </span>
                        )}
                      </td>

                      {/* Total Billed */}
                      <td className="px-5 py-4 text-right font-bold text-[#092547]">
                        {formatLkr(c.totalBilled)}
                      </td>

                      {/* Total Paid */}
                      <td className="px-5 py-4 text-right font-semibold text-emerald-700">
                        {formatLkr(c.totalPaid)}
                      </td>

                      {/* Outstanding Balance */}
                      <td className="px-5 py-4 text-right">
                        {hasDebt ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-black text-amber-900">
                            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                            {formatLkr(c.outstandingBalance)}
                          </span>
                        ) : (
                          <span className="inline-block rounded-full bg-slate-100 px-3 py-1 text-[11px] font-bold text-slate-500">
                            Rs. 0.00
                          </span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="px-5 py-4 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedCustomerId(c.id)}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#124f8c] shadow-sm hover:bg-slate-50"
                          >
                            View Details
                          </button>
                          {isOwner && (
                            <button
                              type="button"
                              onClick={() => setCustomerModalData(c)}
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 shadow-sm hover:bg-slate-50"
                            >
                              Edit
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Row */}
        {!loading && total > 0 && (
          <div className="flex flex-col items-center justify-between gap-3 border-t border-slate-100 px-5 py-3.5 text-xs text-slate-600 sm:flex-row">
            <p>
              Showing Page <strong>{page}</strong> of <strong>{totalPages}</strong> (
              <strong>{total}</strong> customers matching filter)
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 font-bold shadow-sm hover:bg-slate-50 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 font-bold shadow-sm hover:bg-slate-50 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Customer Detail Modal */}
      {selectedCustomerId !== null && (
        <CustomerDetailModal
          customerId={selectedCustomerId}
          isOwner={isOwner}
          onClose={() => setSelectedCustomerId(null)}
          onEdit={(cust) => {
            setSelectedCustomerId(null);
            setCustomerModalData(cust);
          }}
          onSelectInvoice={onSelectInvoice}
        />
      )}

      {/* Register / Edit Customer Modal */}
      {customerModalData !== undefined && (
        <CustomerModal
          customer={customerModalData}
          existingCustomers={customers}
          onClose={() => setCustomerModalData(undefined)}
          onSuccess={() => {
            void loadData();
          }}
        />
      )}
    </div>
  );
}
