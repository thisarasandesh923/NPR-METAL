import { Fragment, useState } from "react";
import { Pagination } from "../../../components/ui/Pagination.tsx";
import { EmptyState } from "../../../components/ui/StateFeedback.tsx";
import type { Stage03DailySummaryPage } from "../../../types/operations.ts";
import { formatLkr } from "../../../utils/formatters.ts";

interface DailyFinancialSummaryTableProps {
  dailySummary: Stage03DailySummaryPage;
  isAllTime: boolean;
  onPageChange: (nextPage: number) => void;
  onViewDay: (businessDate: string) => void;
}

export function DailyFinancialSummaryTable({
  dailySummary,
  isAllTime,
  onPageChange,
  onViewDay,
}: DailyFinancialSummaryTableProps) {
  const [expandedDate, setExpandedDate] = useState<string | null>(null);

  return (
    <section
      aria-label="Daily financial summary"
      className="rounded-2xl border border-slate-200 bg-white shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
        <div>
          <h3 className="text-sm font-bold text-[#092547]">
            Daily Financial Summary (Asia/Colombo)
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Note: Daily &ldquo;Prev. Invoice Collections&rdquo; reflects receipts collected on that day for invoices issued on earlier days.
            {isAllTime || dailySummary.totalDays > 366
              ? " Long/All-Time periods show dates with recorded financial activity."
              : ""}
          </p>
        </div>
        <span className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-bold text-slate-600 tabular-nums">
          {dailySummary.totalDays} {dailySummary.totalDays === 1 ? "day" : "days"}
        </span>
      </div>

      {dailySummary.rows.length === 0 ? (
        <div className="p-5">
          <EmptyState
            title="No daily financial activity in this period"
            description="Try selecting a broader reporting preset or custom date range."
          />
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase text-slate-500">
                  <th className="px-4 py-3">Business Date</th>
                  <th className="px-4 py-3 text-right">Net Sales</th>
                  <th className="px-4 py-3 text-right">Money Received</th>
                  <th className="px-4 py-3 text-right">Prev. Inv. Coll.</th>
                  <th className="px-4 py-3 text-right">Total Expenses</th>
                  <th className="px-4 py-3 text-right">Net Cash Flow</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dailySummary.rows.map((row) => {
                  const isExpanded = expandedDate === row.date;
                  const isNegativeFlow = row.netCashFlow.startsWith("-");
                  return (
                    <Fragment key={row.date}>
                      <tr className="transition duration-150 hover:bg-slate-50/90 motion-reduce:transition-none">
                        <td className="px-4 py-3 font-bold text-[#092547] tabular-nums">
                          {row.date}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums text-slate-700">
                          {formatLkr(row.netSales)}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums text-emerald-700">
                          {formatLkr(row.netEffectiveReceipts)}
                        </td>
                        <td className="px-4 py-3 text-right font-medium tabular-nums text-slate-600">
                          {formatLkr(row.previousInvoiceCollections)}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums text-amber-700">
                          {formatLkr(row.totalCashExpenses)}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-extrabold tabular-nums ${
                            isNegativeFlow ? "text-rose-700" : "text-[#092547]"
                          }`}
                        >
                          {formatLkr(row.netCashFlow)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              onClick={() =>
                                setExpandedDate(isExpanded ? null : row.date)
                              }
                              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition duration-150 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c] motion-reduce:transition-none"
                            >
                              {isExpanded ? "Hide" : "Breakdown"}
                            </button>
                            <button
                              type="button"
                              onClick={() => onViewDay(row.date)}
                              className="rounded-md bg-[#124f8c] px-2.5 py-1 text-[11px] font-bold text-white transition duration-150 hover:bg-[#092547] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#124f8c] motion-reduce:transition-none"
                            >
                              View Day
                            </button>
                          </div>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={7} className="px-5 py-3">
                            <div className="grid gap-2 text-[11px] sm:grid-cols-3 lg:grid-cols-6">
                              <div>
                                <span className="text-slate-500">Original Sales:</span>{" "}
                                <strong className="tabular-nums text-[#092547]">
                                  {formatLkr(row.originalSales)}
                                </strong>
                              </div>
                              <div>
                                <span className="text-slate-500">Sales Adj.:</span>{" "}
                                <strong className="tabular-nums text-rose-700">
                                  {formatLkr(row.creditNotesAndCancellations)}
                                </strong>
                              </div>
                              <div>
                                <span className="text-slate-500">Entry Reversals:</span>{" "}
                                <strong className="tabular-nums text-slate-700">
                                  {formatLkr(row.entryReversals)}
                                </strong>
                              </div>
                              <div>
                                <span className="text-slate-500">Cash Refunds:</span>{" "}
                                <strong className="tabular-nums text-rose-700">
                                  {formatLkr(row.cashRefunds)}
                                </strong>
                              </div>
                              <div>
                                <span className="text-slate-500">Salary Advances:</span>{" "}
                                <strong className="tabular-nums text-amber-700">
                                  {formatLkr(row.salaryAdvances)}
                                </strong>
                              </div>
                              <div>
                                <span className="text-slate-500">Salary Payments:</span>{" "}
                                <strong className="tabular-nums text-amber-700">
                                  {formatLkr(row.salaryPayments)}
                                </strong>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination
            page={dailySummary.page}
            pageSize={dailySummary.pageSize}
            totalItems={dailySummary.totalDays}
            totalPages={dailySummary.totalPages}
            onPageChange={onPageChange}
            itemLabel="days"
          />
        </>
      )}
    </section>
  );
}
