import { useCallback, useEffect, useState } from "react";
import {
  fetchStage17DrillDown,
  type Stage17DrillDownResultDto,
  type Stage17DrillDownTopic,
} from "../../../api/stage17Reports.ts";
import type { ReportingPeriodFilterState } from "../../../types/operations.ts";
import { formatLkr } from "../../../utils/formatters.ts";

export interface Stage17DrillDownSelection {
  topic: Stage17DrillDownTopic;
  title: string;
  scope?: string;
  method?: string;
  mode?: string;
  overrideFilter?: ReportingPeriodFilterState;
}

interface Stage17DrillDownPanelProps {
  selection: Stage17DrillDownSelection;
  filter: ReportingPeriodFilterState;
  isSi: boolean;
  dashboardWatermark?: number;
  onRefreshDashboard?: () => void;
  onClose: () => void;
}

export function Stage17DrillDownPanel({
  selection,
  filter,
  isSi,
  dashboardWatermark,
  onRefreshDashboard,
  onClose,
}: Stage17DrillDownPanelProps) {
  const effectiveFilter = selection.overrideFilter ?? filter;
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<Stage17DrillDownResultDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchStage17DrillDown(selection.topic, effectiveFilter, {
        scope: selection.scope,
        method: selection.method,
        mode: selection.mode,
        search: search.trim() || undefined,
        page,
        pageSize: 15,
      });
      setResult(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load drilldown records."
      );
    } finally {
      setLoading(false);
    }
  }, [selection, effectiveFilter, search, page]);

  useEffect(() => {
    setPage(1);
  }, [selection.topic, selection.scope, selection.method, selection.mode, effectiveFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const totalPages = result ? Math.max(1, Math.ceil(result.totalCount / result.pageSize)) : 1;

  return (
    <section
      data-testid="stage17-drilldown-panel"
      aria-label={`Drilldown: ${selection.title}`}
      className="rounded-2xl border-2 border-[#092547]/20 bg-white p-5 shadow-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#f58220]">
            {isSi ? "සැසඳෙන විස්තරාත්මක වාර්තාව" : "Reconciling Transaction Drilldown"}
          </p>
          <h3 className="text-base font-extrabold text-[#092547]">
            {selection.title}
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {result && (
            <div className="rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-bold text-[#092547]">
              {isSi ? "සැසඳෙන මුළු එකතුව: " : "Reconciling Total: "}
              <span data-testid="drilldown-reconciling-total">
                {formatLkr(result.reconcilingTotal)}
              </span>{" "}
              ({result.totalCount} {isSi ? "වාර්තා" : "records"})
            </div>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            {isSi ? "වසන්න" : "Close"}
          </button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <input
          type="search"
          aria-label="Search drilldown records"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder={
            isSi ? "යොමු අංකය හෝ නම සොයන්න..." : "Search reference # or party..."
          }
          className="w-full max-w-xs rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
        />
        <span className="text-[11px] font-semibold text-slate-500">
          {isSi ? "දින පරාසය: " : "Period: "}
          {effectiveFilter.preset === "all_time"
            ? isSi
              ? "සියලුම කාලය"
              : "All Time"
            : effectiveFilter.preset === "custom"
              ? `${effectiveFilter.dateFrom ?? ""} – ${effectiveFilter.dateTo ?? ""}`
              : effectiveFilter.preset === "specific_date"
                ? (effectiveFilter.date ?? "")
                : effectiveFilter.preset}{" "}
          · {isSi ? "දින පදනම: " : "Basis: "}
          {effectiveFilter.dateFilterMode === "recorded"
            ? isSi
              ? "පද්ධති සටහන් දිනය"
              : "System Recorded Date"
            : isSi
              ? "සත්‍ය ව්‍යාපාරික දිනය"
              : "Actual Business Date"}
        </span>
      </div>

      {dashboardWatermark !== undefined &&
        result?.attributionRevisionWatermark !== undefined &&
        result.attributionRevisionWatermark !== dashboardWatermark && (
          <div
            role="status"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
          >
            <span>
              {isSi
                ? "සටහන් සංශෝධන යාවත්කාලීන වී ඇත. නවතම දත්ත ලබා ගැනීමට නැවුම් කරන්න."
                : "Concurrent attribution updates detected since dashboard load. Refresh for latest totals."}
            </span>
            {onRefreshDashboard && (
              <button
                type="button"
                onClick={() => {
                  onRefreshDashboard();
                  void load();
                }}
                className="rounded bg-amber-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-amber-800"
              >
                {isSi ? "නැවුම් කරන්න" : "Refresh"}
              </button>
            )}
          </div>
        )}

      {error && (
        <div role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-xs text-red-800">
          {error}
        </div>
      )}

      {loading && !result ? (
        <p className="py-6 text-center text-xs text-slate-400">
          {isSi ? "පූරණය වෙමින් පවතී..." : "Loading drilldown records..."}
        </p>
      ) : result ? (
        <>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-3 py-2">Ref #</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2">Party / Description</th>
                  <th className="px-3 py-2">Business Date</th>
                  <th className="px-3 py-2">Recorded</th>
                  <th className="px-3 py-2">Status / Provenance</th>
                  <th className="px-3 py-2 text-right">Amount (LKR)</th>
                </tr>
              </thead>
              <tbody>
                {result.items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-slate-400">
                      {isSi ? "වාර්තා හමු නොවීය." : "No matching records."}
                    </td>
                  </tr>
                ) : (
                  result.items.map((item, idx) => (
                    <tr
                      key={`${item.record_type}:${item.entityId}:${idx}`}
                      className="border-b border-slate-100 hover:bg-slate-50/70"
                    >
                      <td className="px-3 py-2 font-bold text-[#092547]">
                        {item.reference_number}
                      </td>
                      <td className="px-3 py-2">{item.record_type}</td>
                      <td className="px-3 py-2">{item.party_name}</td>
                      <td className="px-3 py-2 font-semibold">{item.business_date}</td>
                      <td className="px-3 py-2 text-slate-500">
                        {item.recorded_at.slice(0, 10)}
                      </td>
                      <td className="px-3 py-2">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                          {item.status} · {item.provenance}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-bold">
                        {formatLkr(item.amount)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="mt-3 flex items-center justify-between text-xs text-slate-600">
              <span>
                Page {result.page} of {totalPages}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
