import { EmptyState } from "../../../components/ui/StateFeedback.tsx";
import type { FinancialTrendsResult } from "../../../types/operations.ts";
import { formatLkr } from "../../../utils/formatters.ts";

interface FinancialChartsProps {
  trends: FinancialTrendsResult | null;
  loading?: boolean;
}

function toChartNumber(decimalStr: string): number {
  const parsed = Number(decimalStr);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function FinancialCharts({ trends, loading = false }: FinancialChartsProps) {
  if (loading && !trends) {
    return (
      <div className="grid gap-5 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="h-64 animate-pulse rounded-2xl border border-slate-200 bg-white p-5 motion-reduce:animate-none"
          />
        ))}
      </div>
    );
  }

  if (!trends) {
    return null;
  }

  const points = trends.points;
  const maxSalesReceipt = Math.max(
    1,
    ...points.flatMap((p) => [
      Math.max(0, toChartNumber(p.netSales)),
      Math.max(0, toChartNumber(p.netEffectiveReceipts)),
    ])
  );

  const maxFlowAbs = Math.max(
    1,
    ...points.flatMap((p) => [
      Math.abs(toChartNumber(p.totalCashExpenses)),
      Math.abs(toChartNumber(p.netCashFlow)),
    ])
  );

  const totalCatAbs = trends.expenseCategories.reduce(
    (sum, c) => sum + Math.max(0, toChartNumber(c.totalAmount)),
    0
  );

  const granularityLabel =
    trends.granularity === "daily" ? "Daily" : "Monthly";

  return (
    <section
      aria-label="Financial visualizations"
      className="grid gap-5 lg:grid-cols-3"
    >
      {/* Chart 1: Sales vs Money Received */}
      <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#092547]">
              {granularityLabel} Net Sales vs Money Received
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Full selected period ({points.length}{" "}
              {trends.granularity === "daily" ? "days" : "months"}
              {trends.isTruncated ? ", latest 60 months" : ""})
            </p>
          </div>
          <div className="flex items-center gap-2 text-[10px] font-bold">
            <span className="inline-flex items-center gap-1 text-[#092547]">
              <span className="h-2 w-2 rounded-sm bg-[#124f8c]" /> Sales
            </span>
            <span className="inline-flex items-center gap-1 text-emerald-700">
              <span className="h-2 w-2 rounded-sm bg-emerald-500" /> Receipts
            </span>
          </div>
        </div>

        {points.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              title="No trend data"
              description="No sales or receipt records in this period."
            />
          </div>
        ) : (
          <div
            role="img"
            aria-label={`${granularityLabel} net sales and money received bar chart`}
            className="mt-4 flex h-44 items-end gap-1.5 overflow-x-auto border-b border-slate-200 pb-2"
          >
            {points.map((p) => {
              const salesVal = Math.max(0, toChartNumber(p.netSales));
              const recVal = Math.max(0, toChartNumber(p.netEffectiveReceipts));
              const salesH = Math.round((salesVal / maxSalesReceipt) * 100);
              const recH = Math.round((recVal / maxSalesReceipt) * 100);
              return (
                <div
                  key={p.bucket}
                  title={`${p.label}: Net Sales ${formatLkr(p.netSales)} | Receipts ${formatLkr(p.netEffectiveReceipts)}`}
                  className="flex min-w-[24px] flex-1 flex-col items-center justify-end gap-1"
                >
                  <div className="flex h-32 w-full items-end justify-center gap-0.5">
                    <div
                      style={{ height: `${Math.max(salesVal > 0 ? 4 : 0, salesH)}%` }}
                      className="w-2.5 rounded-t bg-[#124f8c] transition-all duration-150 motion-reduce:transition-none"
                    />
                    <div
                      style={{ height: `${Math.max(recVal > 0 ? 4 : 0, recH)}%` }}
                      className="w-2.5 rounded-t bg-emerald-500 transition-all duration-150 motion-reduce:transition-none"
                    />
                  </div>
                  <span className="max-w-[44px] truncate text-[9px] font-medium text-slate-500 tabular-nums">
                    {p.label.slice(-5)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </article>

      {/* Chart 2: Expenses & Net Cash Flow (handles negative values) */}
      <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#092547]">
              {granularityLabel} Expenses &amp; Net Cash Flow
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Symmetric zero baseline (supports negative cash flow)
            </p>
          </div>
          <div className="flex items-center gap-2 text-[10px] font-bold">
            <span className="inline-flex items-center gap-1 text-[#c75d06]">
              <span className="h-2 w-2 rounded-sm bg-[#f58220]" /> Exp
            </span>
            <span className="inline-flex items-center gap-1 text-[#092547]">
              <span className="h-2 w-2 rounded-sm bg-[#092547]" /> +Flow
            </span>
            <span className="inline-flex items-center gap-1 text-rose-700">
              <span className="h-2 w-2 rounded-sm bg-rose-500" /> -Flow
            </span>
          </div>
        </div>

        {points.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              title="No cash flow data"
              description="No cash movement recorded in this period."
            />
          </div>
        ) : (
          <div
            role="img"
            aria-label={`${granularityLabel} expenses and net cash flow chart`}
            className="mt-4 flex h-44 items-stretch gap-1.5 overflow-x-auto pb-1"
          >
            {points.map((p) => {
              const expVal = Math.max(0, toChartNumber(p.totalCashExpenses));
              const flowVal = toChartNumber(p.netCashFlow);
              const expH = Math.round((expVal / maxFlowAbs) * 100);
              const flowH = Math.round((Math.abs(flowVal) / maxFlowAbs) * 100);
              return (
                <div
                  key={p.bucket}
                  title={`${p.label}: Expenses ${formatLkr(p.totalCashExpenses)} | Net Cash Flow ${formatLkr(p.netCashFlow)}`}
                  className="flex min-w-[24px] flex-1 flex-col items-center justify-between"
                >
                  {/* Positive half */}
                  <div className="flex h-16 w-full items-end justify-center gap-0.5 border-b border-slate-300">
                    <div
                      style={{ height: `${Math.max(expVal > 0 ? 5 : 0, expH)}%` }}
                      className="w-2.5 rounded-t bg-[#f58220]"
                    />
                    {flowVal >= 0 && (
                      <div
                        style={{ height: `${Math.max(flowVal > 0 ? 5 : 0, flowH)}%` }}
                        className="w-2.5 rounded-t bg-[#092547]"
                      />
                    )}
                  </div>
                  {/* Negative half */}
                  <div className="flex h-16 w-full items-start justify-center gap-0.5">
                    <div className="w-2.5" />
                    {flowVal < 0 && (
                      <div
                        style={{ height: `${Math.max(5, flowH)}%` }}
                        className="w-2.5 rounded-b bg-rose-500"
                      />
                    )}
                  </div>
                  <span className="max-w-[44px] truncate text-[9px] font-medium text-slate-500 tabular-nums">
                    {p.label.slice(-5)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </article>

      {/* Chart 3: Expense Category Breakdown */}
      <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <h3 className="text-sm font-bold text-[#092547]">
            Expense Category Breakdown
          </h3>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Integrated operational, advances &amp; net salary disbursements
          </p>
        </div>

        {trends.expenseCategories.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              title="No expenses recorded"
              description="No operational expenses, advances, or salary payments in this period."
            />
          </div>
        ) : (
          <div className="mt-4 max-h-44 space-y-2.5 overflow-y-auto pr-1">
            {trends.expenseCategories.map((cat) => {
              const val = Math.max(0, toChartNumber(cat.totalAmount));
              const pct = totalCatAbs > 0 ? Math.round((val / totalCatAbs) * 100) : 0;
              return (
                <div key={cat.category} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-700">
                      {cat.category}
                    </span>
                    <span className="font-bold tabular-nums text-[#092547]">
                      {formatLkr(cat.totalAmount)}{" "}
                      <span className="text-[10px] font-medium text-slate-400">
                        ({pct}%)
                      </span>
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      style={{ width: `${Math.max(val > 0 ? 3 : 0, pct)}%` }}
                      className="h-full rounded-full bg-[#f58220] transition-all duration-150 motion-reduce:transition-none"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </article>
    </section>
  );
}
