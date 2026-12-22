import { useState } from "react";
import type { Stage17FinancialReportDto } from "../../../api/stage17Reports.ts";
import type { DateFilterMode } from "../../../types/operations.ts";
import { formatLkr } from "../../../utils/formatters.ts";
import type { Stage17DrillDownSelection } from "./Stage17DrillDownPanel.tsx";

interface Stage17FinancialChartsProps {
  sectionG: Stage17FinancialReportDto["sectionG"];
  dateFilterMode: DateFilterMode;
  isSi: boolean;
  onSelectDrillDown?: (sel: Stage17DrillDownSelection) => void;
}

export function Stage17FinancialCharts({
  sectionG,
  dateFilterMode,
  isSi,
  onSelectDrillDown,
}: Stage17FinancialChartsProps) {
  const [summaryTab, setSummaryTab] = useState<"daily" | "weekly" | "monthly">(
    "daily"
  );

  const series = sectionG.salesVsMoneyReceivedVsOutflows.slice(-14);
  const maxBar = Math.max(
    1,
    ...series.flatMap((d) => [
      Math.max(0, Number(d.netSales)),
      Math.max(0, Number(d.verifiedMoneyReceived)),
      Math.max(0, Number(d.externalOutflows)),
    ])
  );

  const cfSeries = sectionG.netCashFlowTrend.slice(-14);
  const maxAbsCf = Math.max(
    1,
    ...cfSeries.map((d) => Math.abs(Number(d.netCashFlow)))
  );

  const outflows = sectionG.outflowCategoryBreakdown;
  const maxOutflow = Math.max(1, ...outflows.map((o) => Number(o.amount)));

  const split = sectionG.periodSalesCollectionSplit;
  const splitNetSales = Math.max(0, Number(split.netSales));
  const splitCollected = Math.max(0, Number(split.collectedForPeriodSales));
  const splitOutstanding = Math.max(0, Number(split.periodInvoicesOutstanding));
  const splitDenom = Math.max(1, splitNetSales, splitCollected + splitOutstanding);
  const collectedPct = Math.min(100, Math.round((splitCollected / splitDenom) * 100));
  const outstandingPct = Math.min(
    100 - collectedPct,
    Math.round((splitOutstanding / splitDenom) * 100)
  );

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {/* Chart 1: Sales vs Verified Money Received vs External Outflows */}
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-[#092547]">
              {isSi
                ? "1. විකුණුම්, තහවුරු කළ ලැබීම් සහ බාහිර ගෙවීම්"
                : "1. Sales vs Verified Money Received vs External Outflows"}
            </h3>
            <div className="flex items-center gap-3 text-[11px] font-semibold">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#092547]" />
                {isSi ? "ශුද්ධ විකුණුම්" : "Net Sales"}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-emerald-600" />
                {isSi ? "ලැබීම්" : "Received"}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#f58220]" />
                {isSi ? "ගෙවීම්" : "Outflows"}
              </span>
            </div>
          </div>

          {series.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-400">
              {isSi ? "තෝරාගත් කාලසීමාව තුළ දත්ත නොමැත." : "No data in selected period."}
            </p>
          ) : (
            <div className="mt-4 flex h-44 items-end gap-2 overflow-x-auto pb-2">
              {series.map((d) => {
                const hS = Math.round((Math.max(0, Number(d.netSales)) / maxBar) * 120);
                const hR = Math.round(
                  (Math.max(0, Number(d.verifiedMoneyReceived)) / maxBar) * 120
                );
                const hO = Math.round(
                  (Math.max(0, Number(d.externalOutflows)) / maxBar) * 120
                );
                return (
                  <div
                    key={d.date}
                    className="flex min-w-[44px] flex-1 flex-col items-center gap-1"
                    title={`${d.date}: Sales ${formatLkr(d.netSales)}, Received ${formatLkr(d.verifiedMoneyReceived)}, Outflows ${formatLkr(d.externalOutflows)}`}
                  >
                    <div className="flex h-32 items-end gap-1">
                      <button
                        type="button"
                        aria-label={`Net Sales ${d.date}`}
                        onClick={() =>
                          onSelectDrillDown?.({
                            topic: "sales",
                            title: `${isSi ? "ශුද්ධ විකුණුම්" : "Net Sales"} (${d.date})`,
                            overrideFilter: {
                              preset: "specific_date",
                              date: d.date,
                              dateFilterMode,
                            },
                          })
                        }
                        className="w-2.5 rounded-t bg-[#092547] transition-all hover:opacity-80"
                        style={{ height: `${Math.max(2, hS)}px` }}
                      />
                      <button
                        type="button"
                        aria-label={`Verified Received ${d.date}`}
                        onClick={() =>
                          onSelectDrillDown?.({
                            topic: "receipts",
                            scope: "ALL",
                            title: `${isSi ? "ලැබීම්" : "Verified Received"} (${d.date})`,
                            overrideFilter: {
                              preset: "specific_date",
                              date: d.date,
                              dateFilterMode,
                            },
                          })
                        }
                        className="w-2.5 rounded-t bg-emerald-600 transition-all hover:opacity-80"
                        style={{ height: `${Math.max(2, hR)}px` }}
                      />
                      <button
                        type="button"
                        aria-label={`External Outflows ${d.date}`}
                        onClick={() =>
                          onSelectDrillDown?.({
                            topic: "cash_flow",
                            mode: "outflows",
                            title: `${isSi ? "බාහිර ගෙවීම්" : "External Outflows"} (${d.date})`,
                            overrideFilter: {
                              preset: "specific_date",
                              date: d.date,
                              dateFilterMode,
                            },
                          })
                        }
                        className="w-2.5 rounded-t bg-[#f58220] transition-all hover:opacity-80"
                        style={{ height: `${Math.max(2, hO)}px` }}
                      />
                    </div>
                    <span className="text-[10px] font-medium text-slate-500">
                      {d.date.slice(5)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </article>

        {/* Chart 2: Net Cash Flow Trend (Symmetric Zero Baseline) */}
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-[#092547]">
              {isSi
                ? "2. ශුද්ධ මුදල් ප්‍රවාහ ප්‍රවණතාව (LKR)"
                : "2. Net Cash Flow Trend (LKR)"}
            </h3>
            <span className="text-[11px] font-semibold text-slate-500">
              {isSi ? "ධන / ඍණ ශුන්‍ය රේඛාව" : "Symmetric zero baseline"}
            </span>
          </div>
          {cfSeries.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-400">
              {isSi ? "තෝරාගත් කාලසීමාව තුළ දත්ත නොමැත." : "No data in selected period."}
            </p>
          ) : (
            <div className="mt-4 flex h-44 items-center gap-2 overflow-x-auto pb-2">
              {cfSeries.map((d) => {
                const val = Number(d.netCashFlow);
                const h = Math.round((Math.abs(val) / maxAbsCf) * 56);
                const isNeg = val < 0;
                return (
                  <button
                    key={d.date}
                    type="button"
                    onClick={() =>
                      onSelectDrillDown?.({
                        topic: "cash_flow",
                        title: `${isSi ? "ශුද්ධ මුදල් ප්‍රවාහය" : "Net Cash Flow"} (${d.date})`,
                        overrideFilter: {
                          preset: "specific_date",
                          date: d.date,
                          dateFilterMode,
                        },
                      })
                    }
                    className="flex min-w-[38px] flex-1 flex-col items-center rounded hover:bg-slate-50"
                    title={`${d.date}: Net Cash Flow ${formatLkr(d.netCashFlow)}`}
                  >
                    <div className="flex h-16 items-end">
                      {!isNeg && (
                        <div
                          className="w-4 rounded-t bg-emerald-600"
                          style={{ height: `${Math.max(2, h)}px` }}
                        />
                      )}
                    </div>
                    <div className="h-[1px] w-full bg-slate-300" />
                    <div className="flex h-16 items-start">
                      {isNeg && (
                        <div
                          className="w-4 rounded-b bg-rose-600"
                          style={{ height: `${Math.max(2, h)}px` }}
                        />
                      )}
                    </div>
                    <span className="mt-1 text-[10px] font-medium text-slate-500">
                      {d.date.slice(5)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </article>

        {/* Chart 3: External Outflow & Expense Category Breakdown */}
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-extrabold text-[#092547]">
            {isSi
              ? "3. බාහිර මුදල් ගෙවීම් සහ වියදම් වර්ගීකරණය"
              : "3. External Outflow & Expense Category Breakdown"}
          </h3>
          {outflows.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-400">
              {isSi ? "බාහිර ගෙවීම් සටහන් නොමැත." : "No external outflows recorded in period."}
            </p>
          ) : (
            <div className="mt-4 space-y-2.5">
              {outflows.map((o) => {
                const pct = Math.max(4, Math.round((Number(o.amount) / maxOutflow) * 100));
                const handleOutflowClick = () => {
                  if (!onSelectDrillDown) return;
                  if (o.group === "ADVANCE") {
                    onSelectDrillDown({
                      topic: "worker_advances",
                      title: isSi ? "සේවක අත්තිකාරම්" : "Worker Advances Paid",
                    });
                  } else if (o.group === "SALARY") {
                    onSelectDrillDown({
                      topic: "salary_payments",
                      title: isSi ? "ගෙවූ වැටුප්" : "Actual Salary Payments",
                    });
                  } else if (o.group === "REFUND") {
                    onSelectDrillDown({
                      topic: "refunds",
                      title: isSi ? "ගනුදෙනුකරු ආපසු ගෙවීම්" : "Customer Refunds Paid",
                    });
                  } else {
                    onSelectDrillDown({
                      topic: "expenses",
                      method: o.label,
                      title: `${isSi ? "වියදම්" : "Expenses"} · ${o.label}`,
                    });
                  }
                };
                return (
                  <button
                    key={`${o.group}:${o.label}`}
                    type="button"
                    onClick={handleOutflowClick}
                    className="block w-full space-y-1 rounded-lg p-1 text-left transition hover:bg-slate-50"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700">
                        {o.label} ({o.group})
                      </span>
                      <span className="font-bold text-[#092547]">
                        {formatLkr(o.amount)}
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-[#f58220]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </article>

        {/* Chart 4: Period Sales: Collected vs Remaining Outstanding */}
        <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-extrabold text-[#092547]">
            {isSi
              ? "4. කාලසීමාවේ විකුණුම්: එකතු කළ මුදල vs හිඟ ශේෂය"
              : "4. Period Sales: Collected vs Remaining Outstanding"}
          </h3>
          <div className="mt-5 space-y-4">
            <div className="flex h-6 w-full overflow-hidden rounded-xl bg-slate-100">
              <div
                className="bg-emerald-600 transition-all"
                style={{ width: `${collectedPct}%` }}
                title={`Collected: ${formatLkr(split.collectedForPeriodSales)}`}
              />
              <div
                className="bg-amber-500 transition-all"
                style={{ width: `${outstandingPct}%` }}
                title={`Outstanding: ${formatLkr(split.periodInvoicesOutstanding)}`}
              />
            </div>
            <div className="grid grid-cols-3 gap-3 text-xs">
              <button
                type="button"
                onClick={() =>
                  onSelectDrillDown?.({
                    topic: "sales",
                    title: isSi ? "කාලසීමාවේ ශුද්ධ විකුණුම්" : "Period Net Sales",
                  })
                }
                className="rounded-xl bg-slate-50 p-3 text-left transition hover:ring-1 hover:ring-[#092547]"
              >
                <p className="font-semibold text-slate-500">
                  {isSi ? "ශුද්ධ විකුණුම්" : "Net Sales"}
                </p>
                <p className="mt-1 font-extrabold text-[#092547]">
                  {formatLkr(split.netSales)}
                </p>
              </button>
              <button
                type="button"
                onClick={() =>
                  onSelectDrillDown?.({
                    topic: "receipts",
                    scope: "SAME_PERIOD",
                    title: isSi
                      ? "කාලසීමාවේ විකුණුම් වලින් ලැබීම්"
                      : "Collected for Period Sales",
                  })
                }
                className="rounded-xl bg-emerald-50 p-3 text-left transition hover:ring-1 hover:ring-emerald-700"
              >
                <p className="font-semibold text-emerald-700">
                  {isSi ? "එකතු කළ මුදල" : "Collected"} ({collectedPct}%)
                </p>
                <p className="mt-1 font-extrabold text-emerald-900">
                  {formatLkr(split.collectedForPeriodSales)}
                </p>
              </button>
              <button
                type="button"
                onClick={() =>
                  onSelectDrillDown?.({
                    topic: "outstanding",
                    mode: "period_invoices",
                    title: isSi
                      ? "කාලසීමාවේ ඉන්වොයිසි වල වත්මන් හිඟය"
                      : "Period Invoices Current Outstanding",
                  })
                }
                className="rounded-xl bg-amber-50 p-3 text-left transition hover:ring-1 hover:ring-amber-700"
              >
                <p className="font-semibold text-amber-800">
                  {isSi ? "හිඟ ශේෂය" : "Outstanding"} ({outstandingPct}%)
                </p>
                <p className="mt-1 font-extrabold text-amber-950">
                  {formatLkr(split.periodInvoicesOutstanding)}
                </p>
              </button>
            </div>
          </div>
        </article>
      </div>

      {/* Daily / Weekly / Monthly Summary Table */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-extrabold text-[#092547]">
            {isSi
              ? "දෛනික / සතිපතා / මාසික මූල්‍ය සාරාංශය"
              : "Daily / Weekly / Monthly Financial Summary"}
          </h3>
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            {(["daily", "weekly", "monthly"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setSummaryTab(tab)}
                className={`rounded-md px-3 py-1 text-xs font-bold capitalize ${
                  summaryTab === tab
                    ? "bg-[#092547] text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3 overflow-x-auto">
          {summaryTab === "daily" ? (
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2 text-right">Net Sales</th>
                  <th className="px-3 py-2 text-right">Confirmed Cash</th>
                  <th className="px-3 py-2 text-right">Verified Bank</th>
                  <th className="px-3 py-2 text-right">Total Received</th>
                  <th className="px-3 py-2 text-right">Outflows</th>
                  <th className="px-3 py-2 text-right">Net Cash Flow</th>
                </tr>
              </thead>
              <tbody>
                {sectionG.dailySummary.map((r) => (
                  <tr key={r.date} className="border-b border-slate-100">
                    <td className="px-3 py-2 font-semibold">{r.date}</td>
                    <td className="px-3 py-2 text-right">{formatLkr(r.netSales)}</td>
                    <td className="px-3 py-2 text-right">{formatLkr(r.confirmedCash)}</td>
                    <td className="px-3 py-2 text-right">{formatLkr(r.verifiedBank)}</td>
                    <td className="px-3 py-2 text-right font-semibold">
                      {formatLkr(r.totalVerifiedReceived)}
                    </td>
                    <td className="px-3 py-2 text-right text-rose-700">
                      {formatLkr(r.externalOutflows)}
                    </td>
                    <td className="px-3 py-2 text-right font-bold text-[#092547]">
                      {formatLkr(r.netCashFlow)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : summaryTab === "weekly" ? (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-3 py-2">Week Starting</th>
                  <th className="px-3 py-2 text-right">Net Sales</th>
                  <th className="px-3 py-2 text-right">Total Received</th>
                  <th className="px-3 py-2 text-right">Outflows</th>
                  <th className="px-3 py-2 text-right">Net Cash Flow</th>
                </tr>
              </thead>
              <tbody>
                {sectionG.weeklySummary.map((r) => (
                  <tr key={r.weekStart} className="border-b border-slate-100">
                    <td className="px-3 py-2 font-semibold">{r.weekStart}</td>
                    <td className="px-3 py-2 text-right">{formatLkr(r.netSales)}</td>
                    <td className="px-3 py-2 text-right">
                      {formatLkr(r.totalVerifiedReceived)}
                    </td>
                    <td className="px-3 py-2 text-right text-rose-700">
                      {formatLkr(r.externalOutflows)}
                    </td>
                    <td className="px-3 py-2 text-right font-bold text-[#092547]">
                      {formatLkr(r.netCashFlow)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-3 py-2">Month</th>
                  <th className="px-3 py-2 text-right">Net Sales</th>
                  <th className="px-3 py-2 text-right">Total Received</th>
                  <th className="px-3 py-2 text-right">Outflows</th>
                  <th className="px-3 py-2 text-right">Net Cash Flow</th>
                </tr>
              </thead>
              <tbody>
                {sectionG.monthlySummary.map((r) => (
                  <tr key={r.month} className="border-b border-slate-100">
                    <td className="px-3 py-2 font-semibold">{r.month}</td>
                    <td className="px-3 py-2 text-right">{formatLkr(r.netSales)}</td>
                    <td className="px-3 py-2 text-right">
                      {formatLkr(r.totalVerifiedReceived)}
                    </td>
                    <td className="px-3 py-2 text-right text-rose-700">
                      {formatLkr(r.externalOutflows)}
                    </td>
                    <td className="px-3 py-2 text-right font-bold text-[#092547]">
                      {formatLkr(r.netCashFlow)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
