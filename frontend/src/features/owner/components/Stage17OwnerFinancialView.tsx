import { useCallback, useEffect, useState } from "react";
import {
  fetchStage17FinancialReport,
  fetchStage17LifetimeSummary,
  type Stage17FinancialReportDto,
  type Stage17LifetimeSummaryDto,
} from "../../../api/stage17Reports.ts";
import { useLanguage } from "../../../i18n/LanguageContext.tsx";
import type { AppScreen } from "../../../types/auth.ts";
import type {
  GeneralExportType,
  ReportExportFormat,
  ReportingPeriodFilterState,
} from "../../../types/operations.ts";
import { formatLkr } from "../../../utils/formatters.ts";
import { Stage17DrillDownPanel, type Stage17DrillDownSelection } from "./Stage17DrillDownPanel.tsx";
import { Stage17FinancialCharts } from "./Stage17FinancialCharts.tsx";

interface Stage17OwnerFinancialViewProps {
  filter: ReportingPeriodFilterState;
  onNavigate?: (screen: AppScreen) => void;
  onExport?: (type: GeneralExportType, format: ReportExportFormat) => void;
  exportingKey?: string | null;
}

export function Stage17OwnerFinancialView({
  filter,
  onNavigate,
  onExport,
  exportingKey,
}: Stage17OwnerFinancialViewProps) {
  const { language } = useLanguage();
  const isSi = language === "si";

  const [report, setReport] = useState<Stage17FinancialReportDto | null>(null);
  const [lifetime, setLifetime] = useState<Stage17LifetimeSummaryDto | null>(null);
  const [loadingReport, setLoadingReport] = useState(true);
  const [loadingLifetime, setLoadingLifetime] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [drillDown, setDrillDown] = useState<Stage17DrillDownSelection | null>(null);
  const [lifetimeDrillDown, setLifetimeDrillDown] =
    useState<Stage17DrillDownSelection | null>(null);

  const loadReport = useCallback(async () => {
    setLoadingReport(true);
    setError(null);
    try {
      const data = await fetchStage17FinancialReport(filter);
      setReport(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to load Stage 17 financial report."
      );
    } finally {
      setLoadingReport(false);
    }
  }, [filter]);

  const loadLifetime = useCallback(async () => {
    setLoadingLifetime(true);
    try {
      const data = await fetchStage17LifetimeSummary();
      setLifetime(data);
    } catch {
      // Keep non-fatal if lifetime fails; primary error banner covers report
    } finally {
      setLoadingLifetime(false);
    }
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  useEffect(() => {
    void loadLifetime();
  }, [loadLifetime]);

  function toggleDrillDown(next: Stage17DrillDownSelection) {
    setDrillDown((prev) =>
      prev &&
      prev.topic === next.topic &&
      prev.scope === next.scope &&
      prev.method === next.method &&
      prev.mode === next.mode &&
      prev.overrideFilter?.date === next.overrideFilter?.date
        ? null
        : next
    );
  }

  function toggleLifetimeDrillDown(next: Stage17DrillDownSelection) {
    const withAllTime: Stage17DrillDownSelection = {
      ...next,
      overrideFilter: {
        preset: "all_time",
        dateFilterMode: filter.dateFilterMode,
      },
    };
    setLifetimeDrillDown((prev) =>
      prev &&
      prev.topic === withAllTime.topic &&
      prev.scope === withAllTime.scope &&
      prev.method === withAllTime.method &&
      prev.mode === withAllTime.mode
        ? null
        : withAllTime
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800"
        >
          {error}
        </div>
      )}

      {loadingReport && !report ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-28 animate-pulse rounded-2xl border border-slate-200 bg-slate-100"
            />
          ))}
        </div>
      ) : report ? (
        <>
          {/* Section A — Sales Performance */}
          <section
            aria-label="Section A Sales Performance"
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-widest text-[#f58220]">
                  {isSi ? "A කොටස · විකුණුම් කාර්යසාධනය" : "Section A · Sales Performance"}
                </p>
                <h2 className="text-base font-extrabold text-[#092547]">
                  {isSi
                    ? "කාලසීමාවේ විකුණුම් සහ හිඟ ශේෂයන්"
                    : "Period Sales & Outstanding Balances"}
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "sales",
                      mode: "gross_sales",
                      title: isSi ? "ඉන්වොයිසි (දළ විකුණුම්)" : "Issued Invoices (Gross Sales)",
                    })
                  }
                  className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-200"
                >
                  {report.sectionA.issuedInvoiceCount}{" "}
                  {isSi ? "ඉන්වොයිසි" : "invoices"}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "sales",
                      mode: "credits",
                      title: isSi ? "ණය සටහන් සහ අවලංගු කිරීම්" : "Credit Notes & Cancellations",
                    })
                  }
                  className="rounded-full bg-slate-100 px-3 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-200"
                >
                  {report.sectionA.creditNoteCount}{" "}
                  {isSi ? "ණය සටහන්" : "credit notes"}
                </button>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 transition hover:border-[#092547] hover:bg-white">
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "sales",
                      title: isSi ? "ශුද්ධ විකුණුම්" : "Period Net Sales",
                    })
                  }
                  className="w-full text-left"
                >
                  <p className="text-xs font-bold uppercase text-slate-500">
                    {isSi ? "ශුද්ධ විකුණුම් (ක්ලික් කරන්න)" : "Period Net Sales (Click for details)"}
                  </p>
                  <p className="mt-1 text-2xl font-extrabold text-[#092547]">
                    {formatLkr(report.sectionA.netSales)}
                  </p>
                </button>
                <div className="mt-1.5 flex flex-wrap gap-x-2 gap-y-1 text-[11px] text-slate-600">
                  <button
                    type="button"
                    onClick={() =>
                      toggleDrillDown({
                        topic: "sales",
                        mode: "gross_sales",
                        title: isSi ? "දළ විකුණුම්" : "Gross Sales",
                      })
                    }
                    className="underline decoration-slate-300 underline-offset-2 hover:text-[#092547]"
                  >
                    {isSi ? "දළ: " : "Gross: "}
                    {formatLkr(report.sectionA.grossSales)}
                  </button>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={() =>
                      toggleDrillDown({
                        topic: "sales",
                        mode: "credits",
                        title: isSi ? "ණය සටහන් සහ අවලංගු කිරීම්" : "Credit Notes & Cancellations",
                      })
                    }
                    className="underline decoration-slate-300 underline-offset-2 hover:text-[#092547]"
                  >
                    {isSi ? "ණය සටහන්: " : "Credits: "}
                    {formatLkr(report.sectionA.creditNotesAndCancellations)}
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  toggleDrillDown({
                    topic: "receipts",
                    scope: "SAME_PERIOD",
                    title: isSi
                      ? "කාලසීමාවේ විකුණුම් වලින් ලැබීම්"
                      : "Collected for Period Sales",
                  })
                }
                className="rounded-2xl border border-slate-200 bg-emerald-50/50 p-4 text-left transition hover:border-emerald-700 hover:bg-white"
              >
                <p className="text-xs font-bold uppercase text-emerald-800">
                  {isSi ? "කාලසීමාවේ විකුණුම් වලින් ලැබුණු මුදල" : "Collected for Period Sales"}
                </p>
                <p className="mt-1 text-2xl font-extrabold text-emerald-900">
                  {formatLkr(report.sectionA.collectedForPeriodSales)}
                </p>
                <p className="mt-1 text-[11px] text-emerald-700">
                  {isSi ? "විස්තර සඳහා ක්ලික් කරන්න" : "Click for reconciling receipts"}
                </p>
              </button>

              <div className="rounded-2xl border border-slate-200 bg-amber-50/50 p-4 transition hover:border-amber-700 hover:bg-white">
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "outstanding",
                      mode: "period_invoices",
                      title: isSi
                        ? "කාලසීමාවේ ඉන්වොයිසි වල වත්මන් හිඟය"
                        : "Period Invoices Current Outstanding",
                    })
                  }
                  className="w-full text-left"
                >
                  <p className="text-xs font-bold uppercase text-amber-900">
                    {isSi ? "කාලසීමාවේ ඉන්වොයිසි හිඟය" : "Period Invoices Outstanding"}
                  </p>
                  <p className="mt-1 text-2xl font-extrabold text-amber-950">
                    {formatLkr(report.sectionA.periodInvoicesCurrentOutstanding)}
                  </p>
                  <p className="mt-1 text-[11px] text-amber-800">
                    {report.sectionA.periodOpenInvoicesCount}{" "}
                    {isSi ? "විවෘත ඉන්වොයිසි" : "open period invoices"}
                  </p>
                </button>
                <div className="mt-1 flex flex-wrap gap-x-2 gap-y-1 text-[11px] text-amber-900">
                  <button
                    type="button"
                    onClick={() =>
                      toggleDrillDown({
                        topic: "outstanding",
                        mode: "overall_current",
                        title: isSi
                          ? "සම්පූර්ණ වත්මන් ගනුදෙනුකරු හිඟය"
                          : "Overall Current Outstanding",
                      })
                    }
                    className="font-semibold underline decoration-amber-400 underline-offset-2 hover:text-[#092547]"
                  >
                    {isSi ? "සම්පූර්ණ වත්මන් හිඟය: " : "Overall AR: "}
                    {formatLkr(report.sectionA.overallCurrentOutstanding)}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      toggleDrillDown({
                        topic: "outstanding",
                        mode: "refund_liabilities",
                        title: isSi
                          ? "ගනුදෙනුකරු ආපසු ගෙවීම් වගකීම්"
                          : "Customer Refund Liabilities",
                      })
                    }
                    className="underline decoration-amber-400 underline-offset-2 hover:text-[#092547]"
                  >
                    {isSi ? "ආපසු ගෙවීම් වගකීම්: " : "Refund Liabilities: "}
                    {formatLkr(report.sectionA.customerRefundLiabilities)}
                  </button>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 transition hover:border-[#092547] hover:bg-white">
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "outstanding",
                      mode: "as_of_date",
                      title: isSi
                        ? `එම දිනට ඓතිහාසික හිඟය (${report.sectionA.historicalAsOfOutstanding.asOfDate})`
                        : `Historical As-Of Outstanding (${report.sectionA.historicalAsOfOutstanding.asOfDate})`,
                    })
                  }
                  className="w-full text-left"
                >
                  <p className="text-xs font-bold uppercase text-slate-500">
                    {isSi ? "එම දිනට ඓතිහාසික හිඟය" : "As-Of Historical AR"}
                  </p>
                  <p className="mt-1 text-xl font-extrabold text-[#092547]">
                    {report.sectionA.historicalAsOfOutstanding.available &&
                    report.sectionA.historicalAsOfOutstanding.total !== null
                      ? formatLkr(report.sectionA.historicalAsOfOutstanding.total)
                      : isSi
                        ? "ලබාගත නොහැක"
                        : "Unavailable"}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "late_entries",
                      mode: "delayed_sales",
                      title: isSi
                        ? "කාලසීමාව තුළ සටහන් කළ ප්‍රමාද විකුණුම්"
                        : "Delayed Historical Sales Recorded in Period",
                    })
                  }
                  className="mt-1.5 text-left text-[11px] font-medium text-slate-700 underline decoration-slate-300 underline-offset-2 hover:text-[#092547]"
                >
                  {isSi ? "ප්‍රමාද වී සටහන් කළ විකුණුම්: " : "Delayed historical sales: "}
                  {report.sectionA.delayedHistoricalSalesRecordedInPeriod.count} (
                  {formatLkr(
                    report.sectionA.delayedHistoricalSalesRecordedInPeriod.totalAmount
                  )}
                  )
                </button>
              </div>
            </div>
          </section>

          {/* Section B — Money Received */}
          <section
            aria-label="Section B Money Received"
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-widest text-[#f58220]">
                  {isSi ? "B කොටස · ලැබුණු මුදල්" : "Section B · Money Received"}
                </p>
                <h2 className="text-base font-extrabold text-[#092547]">
                  {isSi
                    ? "තහවුරු කළ මුදල්, බැංකු සහ පොරොත්තු ගෙවීම්"
                    : "Verified Cash, Bank Collections & Pending Verification"}
                </h2>
              </div>
              {report.sectionB.pendingBankVerificationCount > 0 && onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate("bank-verifications")}
                  className="rounded-lg bg-amber-100 px-3 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-200"
                >
                  {report.sectionB.pendingBankVerificationCount}{" "}
                  {isSi ? "බැංකු තහවුරු කිරීම් බලන්න →" : "Pending Bank Verifications →"}
                </button>
              )}
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-2xl border border-slate-200 bg-emerald-50/50 p-4 transition hover:border-emerald-700 hover:bg-white">
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "receipts",
                      scope: "ALL",
                      title: isSi
                        ? "මුළු තහවුරු කළ මුදල් ලැබීම්"
                        : "Total Verified Money Received",
                    })
                  }
                  className="w-full text-left"
                >
                  <p className="text-xs font-bold uppercase text-emerald-800">
                    {isSi ? "මුළු තහවුරු කළ ලැබීම්" : "Total Verified Money Received"}
                  </p>
                  <p className="mt-1 text-2xl font-extrabold text-emerald-900">
                    {formatLkr(report.sectionB.totalVerifiedMoneyReceived)}
                  </p>
                </button>
                <div className="mt-1.5 flex flex-wrap gap-x-2 gap-y-1 text-[11px] text-emerald-900">
                  <button
                    type="button"
                    onClick={() =>
                      toggleDrillDown({
                        topic: "receipts",
                        scope: "ALL",
                        method: "CONFIRMED_CASH",
                        title: isSi ? "තහවුරු කළ භෞතික මුදල්" : "Confirmed Physical Cash",
                      })
                    }
                    className="underline decoration-emerald-400 underline-offset-2 hover:text-[#092547]"
                  >
                    {isSi ? "භෞතික මුදල්: " : "Confirmed Cash: "}
                    {formatLkr(report.sectionB.confirmedPhysicalCash)}
                  </button>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={() =>
                      toggleDrillDown({
                        topic: "receipts",
                        scope: "ALL",
                        method: "BANK",
                        title: isSi ? "තහවුරු කළ බැංකු ලැබීම්" : "Verified Bank Collections",
                      })
                    }
                    className="underline decoration-emerald-400 underline-offset-2 hover:text-[#092547]"
                  >
                    {isSi ? "බැංකු: " : "Bank: "}
                    {formatLkr(report.sectionB.verifiedBankCollections)}
                  </button>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 transition hover:border-[#092547] hover:bg-white">
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "receipts",
                      scope: "PREVIOUS_INVOICE",
                      title: isSi
                        ? "පෙර විකුණුම් වලින් ලැබුණු මුදල්"
                        : "Collections from Earlier Sales",
                    })
                  }
                  className="w-full text-left"
                >
                  <p className="text-xs font-bold uppercase text-slate-500">
                    {isSi ? "පෙර විකුණුම් වලින් ලැබීම්" : "Earlier Sales Collections"}
                  </p>
                  <p className="mt-1 text-2xl font-extrabold text-[#092547]">
                    {formatLkr(report.sectionB.previousInvoiceCollections)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "receipts",
                      mode: "entry_reversals",
                      title: isSi ? "සටහන් ආපසු හැරවීම්" : "Entry Reversals",
                    })
                  }
                  className="mt-1.5 text-[11px] text-slate-600 underline decoration-slate-300 underline-offset-2 hover:text-[#092547]"
                >
                  {isSi ? "සටහන් ආපසු හැරවීම්: " : "Entry Reversals: "}
                  {formatLkr(report.sectionB.entryReversals)}
                </button>
              </div>

              <div className="rounded-2xl border border-sky-200 bg-sky-50/50 p-4 transition hover:border-sky-700 hover:bg-white">
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "receipts",
                      scope: "ALL",
                      method: "BANK",
                      title: isSi ? "තහවුරු කළ බැංකු ලැබීම්" : "Verified Bank Collections",
                    })
                  }
                  className="w-full text-left"
                >
                  <p className="text-xs font-bold uppercase text-sky-900">
                    {isSi ? "තහවුරු කළ බැංකු ලැබීම්" : "Verified Bank Collections"}
                  </p>
                  <p className="mt-1 text-2xl font-extrabold text-sky-950">
                    {formatLkr(report.sectionB.verifiedBankCollections)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "receipts",
                      scope: "ALL",
                      method: "LEGACY_UNVERIFIED_CASH",
                      title: isSi
                        ? "තහවුරු නොකළ පැරණි මුදල් ලැබීම්"
                        : "Unverified Legacy Cash-Marked Receipts",
                    })
                  }
                  className="mt-1.5 text-left text-[11px] text-sky-900 underline decoration-sky-300 underline-offset-2 hover:text-[#092547]"
                >
                  {isSi ? "තහවුරු නොකළ පැරණි මුදල්: " : "Unverified Legacy Cash: "}
                  {formatLkr(report.sectionB.unverifiedLegacyCash)}
                </button>
              </div>

              <button
                type="button"
                onClick={() =>
                  toggleDrillDown({
                    topic: "pending_bank",
                    title: isSi
                      ? "තහවුරු නොකළ බැංකු ගෙවීම් (පොරොත්තු)"
                      : "Pending Bank Verification Submissions (Excluded)",
                  })
                }
                className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4 text-left transition hover:border-amber-700 hover:bg-white"
              >
                <p className="text-xs font-bold uppercase text-amber-900">
                  {isSi
                    ? "තහවුරු නොකළ බැංකු ගෙවීම් (ශේෂයෙන් වෙන්ව)"
                    : "Pending Bank Verification (Excluded)"}
                </p>
                <p className="mt-1 text-2xl font-extrabold text-amber-950">
                  {formatLkr(report.sectionB.pendingBankVerificationTotal)}
                </p>
                <p className="mt-1 text-[11px] text-amber-800">
                  {report.sectionB.pendingBankVerificationCount}{" "}
                  {isSi ? "පොරොත්තු ඉදිරිපත් කිරීම්" : "pending submissions"}
                </p>
              </button>
            </div>
          </section>

          {/* Section C & D — External Outflows & Net Cash Flow */}
          <section
            aria-label="Sections C and D Outflows and Net Cash Flow"
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#f58220]">
              {isSi
                ? "C සහ D කොටස් · වියදම් සහ ශුද්ධ මුදල් ප්‍රවාහය"
                : "Sections C & D · External Outflows & Net Cash Flow"}
            </p>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 transition hover:border-[#092547] hover:bg-white">
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "expenses",
                      title: isSi ? "ගෙවූ ව්‍යාපාරික වියදම්" : "Business Expenses Paid",
                    })
                  }
                  className="w-full text-left"
                >
                  <p className="text-xs font-bold uppercase text-slate-500">
                    {isSi ? "ව්‍යාපාරික වියදම්" : "Business Expenses Paid"}
                  </p>
                  <p className="mt-1 text-xl font-extrabold text-rose-700">
                    {formatLkr(report.sectionC.operationalExpensesTotal)}
                  </p>
                </button>
                <div className="mt-1.5 flex flex-wrap gap-x-2 gap-y-1 text-[11px] text-slate-600">
                  <button
                    type="button"
                    onClick={() =>
                      toggleDrillDown({
                        topic: "expenses",
                        mode: "same_period",
                        title: isSi ? "එම කාලයේ ගෙවූ වියදම්" : "Same-Period Expenses Paid",
                      })
                    }
                    className="underline decoration-slate-300 underline-offset-2 hover:text-[#092547]"
                  >
                    {isSi ? "එම කාලයේ: " : "Same-period: "}
                    {formatLkr(report.sectionC.samePeriodOperationalExpenses)}
                  </button>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={() =>
                      toggleDrillDown({
                        topic: "expenses",
                        mode: "prior_settled",
                        title: isSi ? "පෙර කාලයේ පියවූ වියදම්" : "Prior Expenses Settled in Period",
                      })
                    }
                    className="underline decoration-slate-300 underline-offset-2 hover:text-[#092547]"
                  >
                    {isSi ? "පෙර: " : "Prior: "}
                    {formatLkr(report.sectionC.priorOperationalExpensesSettled)}
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  toggleDrillDown({
                    topic: "worker_advances",
                    title: isSi ? "සේවක අත්තිකාරම්" : "Worker Advances Paid",
                  })
                }
                className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 text-left transition hover:border-[#092547] hover:bg-white"
              >
                <p className="text-xs font-bold uppercase text-slate-500">
                  {isSi ? "සේවක අත්තිකාරම්" : "Worker Advances Paid"}
                </p>
                <p className="mt-1 text-xl font-extrabold text-rose-700">
                  {formatLkr(report.sectionC.workerAdvancesPaid)}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  {isSi ? "දෙවරක් ගණන් නොගැනේ" : "Never double-counted"}
                </p>
              </button>

              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 transition hover:border-[#092547] hover:bg-white">
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "salary_payments",
                      title: isSi ? "ගෙවූ වැටුප්" : "Actual Salary Payments",
                    })
                  }
                  className="w-full text-left"
                >
                  <p className="text-xs font-bold uppercase text-slate-500">
                    {isSi ? "ගෙවූ වැටුප්" : "Actual Salary Payments"}
                  </p>
                  <p className="mt-1 text-xl font-extrabold text-rose-700">
                    {formatLkr(report.sectionC.salaryPaymentsPaid)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "salary_payments",
                      mode: "unpaid_liability",
                      title: isSi
                        ? "නොගෙවූ අනුමත වැටුප් වගකීම්"
                        : "Unpaid Approved Payroll Liabilities",
                    })
                  }
                  className="mt-1.5 text-left text-[11px] text-slate-600 underline decoration-slate-300 underline-offset-2 hover:text-[#092547]"
                >
                  {isSi ? "නොගෙවූ අනුමත වැටුප්: " : "Unpaid approved: "}
                  {formatLkr(report.sectionC.unpaidApprovedPayrollLiability)}
                </button>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 transition hover:border-[#092547] hover:bg-white">
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "refunds",
                      title: isSi ? "ගනුදෙනුකරු ආපසු ගෙවීම්" : "Customer Refunds Paid",
                    })
                  }
                  className="w-full text-left"
                >
                  <p className="text-xs font-bold uppercase text-slate-500">
                    {isSi ? "ආපසු ගෙවීම්" : "Customer Refunds Paid"}
                  </p>
                  <p className="mt-1 text-xl font-extrabold text-rose-700">
                    {formatLkr(report.sectionC.customerRefundsPaid)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "cash_flow",
                      mode: "outflows",
                      title: isSi ? "මුළු බාහිර මුදල් ගෙවීම්" : "Total External Outflows",
                    })
                  }
                  className="mt-1.5 text-left text-[11px] text-slate-600 underline decoration-slate-300 underline-offset-2 hover:text-[#092547]"
                >
                  {isSi ? "මුළු බාහිර ගෙවීම්: " : "Total outflows: "}
                  {formatLkr(report.sectionC.totalExternalOutflows)}
                </button>
              </div>

              <div className="rounded-2xl border-2 border-[#092547] bg-[#092547] p-4 text-white transition hover:bg-[#0c315e]">
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "cash_flow",
                      title: isSi ? "ශුද්ධ මුදල් ප්‍රවාහය" : "Net Cash Flow",
                    })
                  }
                  className="w-full text-left"
                >
                  <p className="text-xs font-bold uppercase text-blue-200">
                    {isSi ? "ශුද්ධ මුදල් ප්‍රවාහය" : "Net Cash Flow"}
                  </p>
                  <p className="mt-1 text-2xl font-extrabold">
                    {formatLkr(report.sectionD.netCashFlow)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "cash_flow",
                      mode: "physical_cash",
                      title: isSi ? "තහවුරු කළ භෞතික මුදල් ප්‍රවාහය" : "Confirmed Physical Cash Flow",
                    })
                  }
                  className="mt-1.5 text-left text-[11px] text-blue-100 underline decoration-blue-300/60 underline-offset-2 hover:text-white"
                >
                  {isSi ? "භෞතික මුදල් ප්‍රවාහය: " : "Confirmed physical cash: "}
                  {formatLkr(report.sectionD.physicalCashFlow)}
                </button>
                {report.sectionD.unverifiedHistoricalOutflows && (
                  <button
                    type="button"
                    onClick={() =>
                      toggleDrillDown({
                        topic: "cash_flow",
                        mode: "unverified_historical_outflows",
                        title: isSi
                          ? "තහවුරු නොකළ ඓතිහාසික ගෙවීම්"
                          : "Unverified Historical Outflows",
                      })
                    }
                    className="mt-1 block text-left text-[11px] text-amber-200 underline decoration-amber-300/50 underline-offset-2 hover:text-white"
                  >
                    {isSi ? "තහවුරු නොකළ පැරණි ගෙවීම්: " : "Unverified historical outflows: "}
                    {formatLkr(report.sectionD.unverifiedHistoricalOutflows)}
                  </button>
                )}
              </div>
            </div>
            <p className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600">
              {report.sectionD.disclaimer}
            </p>
          </section>

          {/* Inline Reconciling Drilldown Panel */}
          {drillDown && (
            <Stage17DrillDownPanel
              selection={drillDown}
              filter={filter}
              isSi={isSi}
              dashboardWatermark={report.attributionRevisionWatermark}
              onRefreshDashboard={() => {
                void loadReport();
                void loadLifetime();
              }}
              onClose={() => setDrillDown(null)}
            />
          )}

          {/* Sections E & F — Historical Entry Monitoring + Cash Accountability */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-widest text-[#f58220]">
                    {isSi ? "E කොටස · ප්‍රමාද සටහන්" : "Section E · Historical & Late Entries"}
                  </p>
                  <h2 className="text-base font-extrabold text-[#092547]">
                    {isSi ? "පසුගිය දින සඳහා සටහන් කළ ගනුදෙනු" : "Late & Historical Entry Monitoring"}
                  </h2>
                </div>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate("historical-recovery")}
                    className="rounded-lg bg-[#092547] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#0d3363]"
                  >
                    {isSi ? "ප්‍රතිසාධන මධ්‍යස්ථානය →" : "Historical Recovery →"}
                  </button>
                )}
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "late_entries",
                      mode: "delayed_sales",
                      title: isSi ? "ප්‍රමාද විකුණුම් සටහන්" : "Delayed Sales Entries",
                    })
                  }
                  className="rounded-xl border border-slate-200 p-3 text-left transition hover:border-[#092547]"
                >
                  <p className="text-slate-500">
                    {isSi ? "විකුණුම්" : "Sales"} ({report.sectionE.lateSalesCount})
                  </p>
                  <p className="font-bold text-[#092547]">
                    {formatLkr(report.sectionE.lateSalesTotal)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "late_entries",
                      mode: "delayed_payments",
                      title: isSi ? "ප්‍රමාද ගෙවීම් සටහන්" : "Delayed Payment Entries",
                    })
                  }
                  className="rounded-xl border border-slate-200 p-3 text-left transition hover:border-[#092547]"
                >
                  <p className="text-slate-500">
                    {isSi ? "ගෙවීම්" : "Payments"} ({report.sectionE.latePaymentsCount})
                  </p>
                  <p className="font-bold text-[#092547]">
                    {formatLkr(report.sectionE.latePaymentsTotal)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "late_entries",
                      mode: "delayed_expenses",
                      title: isSi ? "ප්‍රමාද වියදම් සටහන්" : "Delayed Expense Entries",
                    })
                  }
                  className="rounded-xl border border-slate-200 p-3 text-left transition hover:border-[#092547]"
                >
                  <p className="text-slate-500">
                    {isSi ? "වියදම්" : "Expenses"} ({report.sectionE.lateExpensesCount})
                  </p>
                  <p className="font-bold text-[#092547]">
                    {formatLkr(report.sectionE.lateExpensesTotal)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "late_entries",
                      mode: "delayed_advances",
                      title: isSi ? "ප්‍රමාද සේවක අත්තිකාරම්" : "Delayed Worker Advances",
                    })
                  }
                  className="rounded-xl border border-slate-200 p-3 text-left transition hover:border-[#092547]"
                >
                  <p className="text-slate-500">
                    {isSi ? "අත්තිකාරම්" : "Advances"} ({report.sectionE.lateAdvancesCount})
                  </p>
                  <p className="font-bold text-[#092547]">
                    {formatLkr(report.sectionE.lateAdvancesTotal)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "late_entries",
                      mode: "delayed_salaries",
                      title: isSi ? "ප්‍රමාද වැටුප් ගෙවීම්" : "Delayed Salary Payments",
                    })
                  }
                  className="rounded-xl border border-slate-200 p-3 text-left transition hover:border-[#092547]"
                >
                  <p className="text-slate-500">
                    {isSi ? "වැටුප්" : "Salaries"} ({report.sectionE.lateSalariesCount})
                  </p>
                  <p className="font-bold text-[#092547]">
                    {formatLkr(report.sectionE.lateSalariesTotal)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "late_entries",
                      mode: "delayed_refunds",
                      title: isSi ? "ප්‍රමාද ආපසු ගෙවීම්" : "Delayed Customer Refunds",
                    })
                  }
                  className="rounded-xl border border-slate-200 p-3 text-left transition hover:border-[#092547]"
                >
                  <p className="text-slate-500">
                    {isSi ? "ආපසු ගෙවීම්" : "Refunds"} ({report.sectionE.lateRefundsCount})
                  </p>
                  <p className="font-bold text-[#092547]">
                    {formatLkr(report.sectionE.lateRefundsTotal)}
                  </p>
                </button>
              </div>
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-widest text-[#f58220]">
                    {isSi ? "F කොටස · මුදල් වගවීම" : "Section F · Cash Accountability"}
                  </p>
                  <h2 className="text-base font-extrabold text-[#092547]">
                    {isSi ? "භෞතික මුදල් භාරකාරත්ව සාරාංශය" : "Physical Cash Custody Summary"}
                  </h2>
                </div>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate("cash-accountability")}
                    className="rounded-lg bg-[#f58220] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#dc6e10]"
                  >
                    {isSi ? "මුදල් වගවීම විවෘත කරන්න →" : "Open Cash Accountability →"}
                  </button>
                )}
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "cash_custody",
                      title: isSi ? "මුදල් භාරකාරත්ව චලන" : "Cash Custody Movements",
                    })
                  }
                  className="rounded-xl border border-slate-200 p-3 text-left transition hover:border-[#092547]"
                >
                  <p className="text-slate-500">{isSi ? "තත්ත්වය" : "Status"}</p>
                  <p className="font-extrabold text-[#092547]">
                    {report.sectionF.status}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "cash_custody",
                      mode: "opening_float",
                      title: isSi ? "ආරම්භක භාරකාර මුදල" : "Verified Opening Float",
                    })
                  }
                  className="rounded-xl border border-slate-200 p-3 text-left transition hover:border-[#092547]"
                >
                  <p className="text-slate-500">{isSi ? "ආරම්භක මුදල" : "Opening Float"}</p>
                  <p className="font-bold text-[#092547]">
                    {report.sectionF.verifiedOpeningCash === null
                      ? "Unverified"
                      : formatLkr(report.sectionF.verifiedOpeningCash)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "cash_custody",
                      mode: "counted_closing",
                      title: isSi ? "ගණන් කළ අවසන් මුදල" : "Counted Closing Cash",
                    })
                  }
                  className="rounded-xl border border-slate-200 p-3 text-left transition hover:border-[#092547]"
                >
                  <p className="text-slate-500">{isSi ? "අපේක්ෂිත / ගණන් කළ" : "Expected / Counted"}</p>
                  <p className="font-bold text-[#092547]">
                    {report.sectionF.expectedClosingCash === null
                      ? "Unverified"
                      : formatLkr(report.sectionF.expectedClosingCash)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "cash_custody",
                      mode: "shortage_excess",
                      title: isSi ? "මුදල් හිඟ / අතිරික්ත" : "Cash Shortages & Excess",
                    })
                  }
                  className="rounded-xl border border-slate-200 p-3 text-left transition hover:border-[#092547]"
                >
                  <p className="text-slate-500">{isSi ? "වෙනස (හිඟ/අතිරික්ත)" : "Shortage / Excess"}</p>
                  <p className="font-bold text-[#092547]">
                    {report.sectionF.varianceAmount === null
                      ? "Unverified"
                      : formatLkr(report.sectionF.varianceAmount)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "cash_custody",
                      mode: "pending_custody",
                      title: isSi ? "පොරොත්තු මුදල් භාරකාරත්වය" : "Pending Custody Verification",
                    })
                  }
                  className="rounded-xl border border-slate-200 p-3 text-left transition hover:border-[#092547]"
                >
                  <p className="text-slate-500">
                    {isSi ? "පොරොත්තු භාරකාර" : "Pending Custody"} ({report.sectionF.pendingCustodyCount})
                  </p>
                  <p className="font-bold text-amber-800">
                    {formatLkr(report.sectionF.pendingCustodyAmount)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleDrillDown({
                      topic: "cash_custody",
                      mode: "unknown_historical",
                      title: isSi ? "නොදන්නා ඓතිහාසික භාරකාරත්වය" : "Unknown Historical Custody",
                    })
                  }
                  className="rounded-xl border border-slate-200 p-3 text-left transition hover:border-[#092547]"
                >
                  <p className="text-slate-500">
                    {isSi ? "නොදන්නා පැරණි භාරකාර" : "Unknown Historical"}
                  </p>
                  <p className="font-bold text-slate-700">
                    {formatLkr(report.sectionB.unverifiedLegacyCash)}
                  </p>
                </button>
              </div>
              <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
                {(
                  [
                    ["owner_to_cashier", isSi ? "හිමිකරු → කැෂියර්" : "Owner → Cashier"],
                    ["cashier_to_owner", isSi ? "කැෂියර් → හිමිකරු" : "Cashier → Owner"],
                    ["own_bank_deposit", isSi ? "බැංකු තැන්පතු" : "Own-Bank Deposits"],
                    ["reversals", isSi ? "ආපසු හැරවීම්" : "Movement Reversals"],
                  ] as const
                ).map(([cMode, cLabel]) => (
                  <button
                    key={cMode}
                    type="button"
                    onClick={() =>
                      toggleDrillDown({
                        topic: "cash_custody",
                        mode: cMode,
                        title: cLabel,
                      })
                    }
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-700 hover:border-[#092547] hover:bg-white"
                  >
                    {cLabel}
                  </button>
                ))}
              </div>
            </section>
          </div>

          {/* Section G — 4 Charts & Summaries + Exports */}
          <section aria-label="Section G Analytics and Exports" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-widest text-[#f58220]">
                  {isSi ? "G කොටස · ප්‍රස්ථාර සහ වාර්තා" : "Section G · Financial Analytics & Exports"}
                </p>
                <h2 className="text-base font-extrabold text-[#092547]">
                  {isSi ? "මූල්‍ය ප්‍රවණතා සහ අපනයන" : "Trends, Breakdowns & Exports"}
                </h2>
              </div>
              {onExport && (
                <div className="flex flex-wrap gap-2">
                  {(["csv", "xlsx", "pdf"] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      disabled={Boolean(exportingKey)}
                      onClick={() => onExport("summary", fmt)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold uppercase text-[#092547] hover:bg-slate-50 disabled:opacity-50"
                    >
                      {exportingKey === `summary:${fmt}` ? "..." : `Export ${fmt.toUpperCase()}`}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <Stage17FinancialCharts
              sectionG={report.sectionG}
              dateFilterMode={filter.dateFilterMode ?? "effective"}
              isSi={isSi}
              onSelectDrillDown={toggleDrillDown}
            />
          </section>
        </>
      ) : null}

      {/* Section H — Filter-Independent Overall Lifetime Business Summary */}
      <section
        data-testid="section-h-lifetime-summary"
        aria-label="Section H Overall Lifetime Business Summary"
        className="rounded-2xl border-2 border-[#092547] bg-slate-900 p-6 text-white shadow-md"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#f58220]">
              {isSi ? "H කොටස · සමස්ත ව්‍යාපාර සාරාංශය" : "Section H · Overall Business Summary"}
            </p>
            <h2 className="text-lg font-extrabold">
              {isSi
                ? "සමස්ත ජීවිත කාලීන ව්‍යාපාරික සාරාංශය"
                : "Overall Lifetime Business Summary"}
            </h2>
          </div>
          <span className="rounded-full border border-amber-400/50 bg-amber-400/15 px-3 py-1 text-xs font-bold text-amber-200">
            {isSi
              ? "දින පෙරහනෙන් ස්වාධීන මුළු එකතුව"
              : "Lifetime System Totals — Independent of Selected Date Filter"}
          </span>
        </div>

        {loadingLifetime && !lifetime ? (
          <p className="py-6 text-center text-xs text-slate-300">
            Loading lifetime totals...
          </p>
        ) : lifetime ? (
          <>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-xl bg-white/10 p-4 transition hover:bg-white/15">
                <button
                  type="button"
                  onClick={() =>
                    toggleLifetimeDrillDown({
                      topic: "sales",
                      title: isSi ? "මුළු ජීවිත කාලීන ශුද්ධ විකුණුම්" : "Lifetime Net Sales",
                    })
                  }
                  className="w-full text-left"
                >
                  <p className="text-xs font-semibold text-slate-300">
                    {isSi ? "මුළු ජීවිත කාලීන ශුද්ධ විකුණුම්" : "Lifetime Net Sales"}
                  </p>
                  <p className="mt-1 text-xl font-extrabold">
                    {formatLkr(lifetime.lifetimeNetSales)}
                  </p>
                </button>
                <div className="mt-1.5 flex flex-wrap gap-x-2 text-[11px] text-slate-300">
                  <button
                    type="button"
                    onClick={() =>
                      toggleLifetimeDrillDown({
                        topic: "sales",
                        mode: "gross_sales",
                        title: isSi ? "මුළු ජීවිත කාලීන දළ විකුණුම්" : "Lifetime Gross Sales",
                      })
                    }
                    className="underline decoration-white/30 underline-offset-2 hover:text-white"
                  >
                    Gross: {formatLkr(lifetime.lifetimeGrossSales)}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      toggleLifetimeDrillDown({
                        topic: "sales",
                        mode: "credits",
                        title: isSi ? "මුළු ජීවිත කාලීන ණය සටහන්" : "Lifetime Credit Notes",
                      })
                    }
                    className="underline decoration-white/30 underline-offset-2 hover:text-white"
                  >
                    Credits: {formatLkr(lifetime.lifetimeCreditNotes)}
                  </button>
                </div>
              </div>

              <div className="rounded-xl bg-white/10 p-4 transition hover:bg-white/15">
                <button
                  type="button"
                  onClick={() =>
                    toggleLifetimeDrillDown({
                      topic: "receipts",
                      scope: "ALL",
                      title: isSi ? "මුළු තහවුරු කළ ලැබීම්" : "Lifetime Verified Received",
                    })
                  }
                  className="w-full text-left"
                >
                  <p className="text-xs font-semibold text-slate-300">
                    {isSi ? "මුළු තහවුරු කළ ලැබීම්" : "Lifetime Verified Received"}
                  </p>
                  <p className="mt-1 text-xl font-extrabold text-emerald-300">
                    {formatLkr(lifetime.lifetimeVerifiedMoneyReceived)}
                  </p>
                </button>
                <div className="mt-1.5 flex flex-wrap gap-x-2 text-[11px] text-slate-300">
                  <button
                    type="button"
                    onClick={() =>
                      toggleLifetimeDrillDown({
                        topic: "receipts",
                        scope: "ALL",
                        method: "CONFIRMED_CASH",
                        title: isSi ? "ජීවිත කාලීන තහවුරු කළ මුදල්" : "Lifetime Confirmed Cash",
                      })
                    }
                    className="underline decoration-white/30 underline-offset-2 hover:text-white"
                  >
                    Cash: {formatLkr(lifetime.confirmedPhysicalCash)}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      toggleLifetimeDrillDown({
                        topic: "receipts",
                        scope: "ALL",
                        method: "BANK",
                        title: isSi ? "ජීවිත කාලීන බැංකු ලැබීම්" : "Lifetime Verified Bank",
                      })
                    }
                    className="underline decoration-white/30 underline-offset-2 hover:text-white"
                  >
                    Bank: {formatLkr(lifetime.verifiedBankCollections)}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      toggleLifetimeDrillDown({
                        topic: "receipts",
                        scope: "ALL",
                        method: "LEGACY_UNVERIFIED_CASH",
                        title: isSi ? "ජීවිත කාලීන පැරණි මුදල්" : "Lifetime Unverified Legacy Cash",
                      })
                    }
                    className="underline decoration-white/30 underline-offset-2 hover:text-white"
                  >
                    Legacy: {formatLkr(lifetime.unverifiedLegacyCash)}
                  </button>
                </div>
              </div>

              <div className="rounded-xl bg-white/10 p-4 transition hover:bg-white/15">
                <button
                  type="button"
                  onClick={() =>
                    toggleLifetimeDrillDown({
                      topic: "outstanding",
                      mode: "overall_current",
                      title: isSi ? "සම්පූර්ණ වත්මන් ගනුදෙනුකරු හිඟය" : "Overall Current Outstanding",
                    })
                  }
                  className="w-full text-left"
                >
                  <p className="text-xs font-semibold text-slate-300">
                    {isSi ? "වත්මන් ගනුදෙනුකරු හිඟය" : "Overall Current Outstanding"}
                  </p>
                  <p className="mt-1 text-xl font-extrabold text-amber-300">
                    {formatLkr(lifetime.overallCurrentOutstanding)}
                  </p>
                </button>
                <div className="mt-1.5 flex flex-wrap gap-x-2 text-[11px] text-slate-300">
                  <button
                    type="button"
                    onClick={() =>
                      toggleLifetimeDrillDown({
                        topic: "outstanding",
                        mode: "refund_liabilities",
                        title: isSi ? "ගනුදෙනුකරු ආපසු ගෙවීම් වගකීම්" : "Customer Refund Liabilities",
                      })
                    }
                    className="underline decoration-white/30 underline-offset-2 hover:text-white"
                  >
                    Refund Liabilities: {formatLkr(lifetime.customerRefundLiabilities)}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      toggleLifetimeDrillDown({
                        topic: "pending_bank",
                        mode: "all_pending",
                        title: isSi ? "සියලුම පොරොත්තු බැංකු ගෙවීම්" : "All Pending Bank Submissions",
                      })
                    }
                    className="underline decoration-white/30 underline-offset-2 hover:text-white"
                  >
                    Pending Bank: {formatLkr(lifetime.pendingBankVerificationTotal)}
                  </button>
                </div>
              </div>

              <div className="rounded-xl bg-white/10 p-4 transition hover:bg-white/15">
                <button
                  type="button"
                  onClick={() =>
                    toggleLifetimeDrillDown({
                      topic: "cash_flow",
                      title: isSi ? "සමස්ත ශුද්ධ මුදල් ප්‍රවාහය" : "Lifetime Net Cash Flow",
                    })
                  }
                  className="w-full text-left"
                >
                  <p className="text-xs font-semibold text-slate-300">
                    {isSi ? "සමස්ත ශුද්ධ මුදල් ප්‍රවාහය" : "Lifetime Net Cash Flow"}
                  </p>
                  <p className="mt-1 text-xl font-extrabold text-sky-300">
                    {formatLkr(lifetime.lifetimeNetCashFlow)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleLifetimeDrillDown({
                      topic: "cash_flow",
                      mode: "outflows",
                      title: isSi ? "සමස්ත බාහිර මුදල් ගෙවීම්" : "Lifetime External Outflows",
                    })
                  }
                  className="mt-1.5 text-left text-[11px] text-slate-300 underline decoration-white/30 underline-offset-2 hover:text-white"
                >
                  Outflows: {formatLkr(lifetime.lifetimeExternalOutflows)}
                </button>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white/5 px-4 py-3 text-xs text-slate-300">
              <div className="flex flex-wrap items-center gap-2">
                <span>Invoices:</span>
                {(
                  [
                    ["PAID", lifetime.invoiceCountsByStatus.PAID, "Paid Invoices (Lifetime)"],
                    ["PARTIALLY_PAID", lifetime.invoiceCountsByStatus.PARTIALLY_PAID, "Partially Paid Invoices (Lifetime)"],
                    ["UNPAID", lifetime.invoiceCountsByStatus.UNPAID, "Unpaid Invoices (Lifetime)"],
                    ["CANCELLED", lifetime.invoiceCountsByStatus.CANCELLED, "Cancelled Invoices (Lifetime)"],
                  ] as const
                ).map(([st, cnt, label]) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() =>
                      toggleLifetimeDrillDown({
                        topic: "sales",
                        mode: `status_${st}`,
                        title: label,
                      })
                    }
                    className="rounded bg-white/10 px-2 py-0.5 font-semibold hover:bg-white/20"
                  >
                    {st} {cnt}
                  </button>
                ))}
              </div>
              <div>
                Coverage: {lifetime.coverageDisclosure.legacyInferredCount} legacy ·{" "}
                {lifetime.coverageDisclosure.ownerVerifiedCount} Owner-verified ·{" "}
                {lifetime.coverageDisclosure.pendingBankCount} pending bank ·{" "}
                {lifetime.coverageDisclosure.pendingCustodyCount} pending custody
              </div>
            </div>

            {lifetimeDrillDown && (
              <div className="mt-4 text-slate-900">
                <Stage17DrillDownPanel
                  selection={lifetimeDrillDown}
                  filter={filter}
                  isSi={isSi}
                  dashboardWatermark={report?.attributionRevisionWatermark}
                  onRefreshDashboard={() => {
                    void loadReport();
                    void loadLifetime();
                  }}
                  onClose={() => setLifetimeDrillDown(null)}
                />
              </div>
            )}
          </>
        ) : null}
      </section>
    </div>
  );
}
