import { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchCashAccountabilitySummary,
  recordCashMovement,
  recordCashReconciliation,
  verifyHistoricalCashCustody,
  type CashAccountabilitySummaryDto,
  type CashCustodyType,
  type CashDrilldownItemDto,
  type CashMovementType,
  type OwnerResolutionStatus,
  type PendingCustodyPaymentDto,
} from "../../../api/cashAccountability.ts";
import { useLanguage } from "../../../i18n/LanguageContext.tsx";
import { formatLkr } from "../../../utils/formatters.ts";

function todayColomboIso(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function makeUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `ca-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function CashAccountabilityPage() {
  const { language } = useLanguage();
  const isSi = language === "si";
  const today = useMemo(() => todayColomboIso(), []);

  const [dateFrom, setDateFrom] = useState(today);
  const [dateTo, setDateTo] = useState(today);
  const [custodyType, setCustodyType] = useState<CashCustodyType | "ALL">("ALL");
  const [custodyUserId, setCustodyUserId] = useState("");

  const [summary, setSummary] = useState<CashAccountabilitySummaryDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Movement form
  const [movDate, setMovDate] = useState(today);
  const [movType, setMovType] = useState<CashMovementType>("OPENING_FLOAT_VERIFICATION");
  const [movCustodyType, setMovCustodyType] = useState<CashCustodyType>("OWNER_SAFE");
  const [movUserId, setMovUserId] = useState("");
  const [movAmount, setMovAmount] = useState("");
  const [movBankRef, setMovBankRef] = useState("");
  const [movNotes, setMovNotes] = useState("");
  const [submittingMov, setSubmittingMov] = useState(false);

  // Reconciliation form
  const [recDate, setRecDate] = useState(today);
  const [recCustodyType, setRecCustodyType] = useState<CashCustodyType>("OWNER_SAFE");
  const [recUserId, setRecUserId] = useState("");
  const [recCounted, setRecCounted] = useState("");
  const [recCashierNote, setRecCashierNote] = useState("");
  const [recStatus, setRecStatus] = useState<OwnerResolutionStatus>("OPEN");
  const [recOwnerNote, setRecOwnerNote] = useState("");
  const [submittingRec, setSubmittingRec] = useState(false);

  // Custody verification modal/inline target
  const [verifyTarget, setVerifyTarget] = useState<PendingCustodyPaymentDto | null>(null);
  const [verifyStatus, setVerifyStatus] = useState<
    "RECORDED_USER" | "DESIGNATED_USER" | "UNKNOWN_HISTORICAL"
  >("DESIGNATED_USER");
  const [verifyUserId, setVerifyUserId] = useState("");
  const [verifyNote, setVerifyNote] = useState("");
  const [submittingVerify, setSubmittingVerify] = useState(false);

  // Drilldown filter
  const [drillCategory, setDrillCategory] = useState<
    "ALL" | CashDrilldownItemDto["category"]
  >("ALL");

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchCashAccountabilitySummary({
        dateFrom,
        dateTo,
        custodyType,
        custodyUserId: custodyUserId || undefined,
      });
      setSummary(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to load cash accountability summary."
      );
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo, custodyType, custodyUserId]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const cashiers = useMemo(
    () => (summary?.users ?? []).filter((u) => u.role === "CASHIER"),
    [summary]
  );

  const filteredDrilldowns = useMemo(() => {
    if (!summary) return [];
    if (drillCategory === "ALL") return summary.drilldowns;
    return summary.drilldowns.filter((d) => d.category === drillCategory);
  }, [summary, drillCategory]);

  async function handleMovementSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmittingMov(true);
    setError(null);
    setFeedback(null);
    try {
      await recordCashMovement({
        idempotencyKey: makeUuid(),
        businessDate: movDate,
        movementType: movType,
        custodyType: movCustodyType,
        custodyUserId:
          movType === "OWNER_TO_CASHIER_HANDOVER" ||
          movType === "CASHIER_TO_OWNER_HANDOVER" ||
          (movType === "OPENING_FLOAT_VERIFICATION" &&
            movCustodyType === "CASHIER_DRAWER")
            ? movUserId || null
            : null,
        fromCustodyType: movType === "CASH_BANK_DEPOSIT" ? movCustodyType : undefined,
        fromUserId:
          movType === "CASH_BANK_DEPOSIT" && movCustodyType === "CASHIER_DRAWER"
            ? movUserId || null
            : null,
        amount: movAmount,
        bankReference: movType === "CASH_BANK_DEPOSIT" ? movBankRef : null,
        notes: movNotes,
      });
      setMovAmount("");
      setMovBankRef("");
      setMovNotes("");
      setFeedback(
        isSi
          ? "මුදල් චලනය සාර්ථකව සටහන් කරන ලදී."
          : "Cash custody movement recorded successfully."
      );
      await loadSummary();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to record cash movement."
      );
    } finally {
      setSubmittingMov(false);
    }
  }

  async function handleReversal(movementId: number, movementNumber: string) {
    setError(null);
    setFeedback(null);
    try {
      await recordCashMovement({
        idempotencyKey: makeUuid(),
        businessDate: today,
        movementType: "MOVEMENT_REVERSAL",
        reversesMovementId: movementId,
        amount: "0.00",
        notes: `Owner reversal of movement ${movementNumber}`,
      });
      setFeedback(
        isSi
          ? `${movementNumber} ප්‍රතිවර්තනය කරන ලදී.`
          : `Reversed movement ${movementNumber}.`
      );
      await loadSummary();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reverse movement.");
    }
  }

  async function handleReconciliationSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmittingRec(true);
    setError(null);
    setFeedback(null);
    try {
      await recordCashReconciliation({
        idempotencyKey: makeUuid(),
        businessDate: recDate,
        custodyType: recCustodyType,
        custodyUserId: recCustodyType === "CASHIER_DRAWER" ? recUserId || null : null,
        actualCountedCash: recCounted.trim() === "" ? null : recCounted,
        cashierExplanation: recCashierNote.trim() || null,
        ownerResolutionStatus: recStatus,
        ownerResolutionNote: recOwnerNote.trim() || null,
      });
      setRecCounted("");
      setRecCashierNote("");
      setRecOwnerNote("");
      setFeedback(
        isSi
          ? "මුදල් ගණනය කිරීම සහ සැසඳීම සටහන් කරන ලදී."
          : "Physical cash count and reconciliation recorded."
      );
      await loadSummary();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to record reconciliation."
      );
    } finally {
      setSubmittingRec(false);
    }
  }

  async function handleCustodyVerifySubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!verifyTarget) return;
    setSubmittingVerify(true);
    setError(null);
    setFeedback(null);
    try {
      await verifyHistoricalCashCustody({
        idempotencyKey: makeUuid(),
        paymentId: verifyTarget.paymentId,
        expectedRevision: verifyTarget.latestRevision,
        custodyStatus: verifyStatus,
        custodyUserId:
          verifyStatus === "DESIGNATED_USER" ? verifyUserId || null : null,
        effectiveBusinessDate: verifyTarget.effectiveDate,
        reasonCode: "DELAYED_MANUAL_RECORDS",
        ownerReviewNote: verifyNote,
      });
      setVerifyTarget(null);
      setVerifyNote("");
      setFeedback(
        isSi
          ? "මුදල් භාරකාරත්වය සාර්ථකව තහවුරු කරන ලදී."
          : "Historical cash custody verified successfully."
      );
      await loadSummary();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to verify cash custody."
      );
    } finally {
      setSubmittingVerify(false);
    }
  }

  const fmtOrUnverified = (val: string | null) =>
    val === null ? (isSi ? "තහවුරු කර නැත" : "Unverified") : formatLkr(val);

  return (
    <div className="space-y-6 pb-8">
      {/* Header & Filters */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#f58220]">
              {isSi ? "හිමිකරුගේ මුදල් වගවීම" : "Owner Cash Accountability"}
            </p>
            <h1 className="text-xl font-extrabold text-[#092547]">
              {isSi
                ? "මුදල් භාරකාරත්වය සහ දෛනික සැසඳීම"
                : "Cash Custody & Reconciliation"}
            </h1>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="flex flex-col text-xs font-semibold text-slate-600">
              <span>{isSi ? "ආරම්භක දිනය" : "Date From"}</span>
              <input
                type="date"
                aria-label="Date From"
                max={today}
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800"
              />
            </label>
            <label className="flex flex-col text-xs font-semibold text-slate-600">
              <span>{isSi ? "අවසන් දිනය" : "Date To"}</span>
              <input
                type="date"
                aria-label="Date To"
                max={today}
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800"
              />
            </label>
            <label className="flex flex-col text-xs font-semibold text-slate-600">
              <span>{isSi ? "භාරකාරත්ව ස්ථානය" : "Custody Location"}</span>
              <select
                aria-label="Custody Location"
                value={custodyType}
                onChange={(e) => {
                  const val = e.target.value as CashCustodyType | "ALL";
                  setCustodyType(val);
                  if (val !== "CASHIER_DRAWER") setCustodyUserId("");
                }}
                className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800"
              >
                <option value="ALL">{isSi ? "සියල්ල" : "All Locations"}</option>
                <option value="OWNER_SAFE">{isSi ? "හිමිකරුගේ සේප්පුව" : "Owner Safe"}</option>
                <option value="CASHIER_DRAWER">{isSi ? "අයකැමි ලාච්චුව" : "Cashier Drawer"}</option>
              </select>
            </label>
            <label className="flex flex-col text-xs font-semibold text-slate-600">
              <span>{isSi ? "අයකැමි" : "Cashier"}</span>
              <select
                aria-label="Filter Cashier"
                value={custodyUserId}
                onChange={(e) => setCustodyUserId(e.target.value)}
                disabled={custodyType === "OWNER_SAFE"}
                className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 disabled:bg-slate-100"
              >
                <option value="">{isSi ? "සියලු අයකැමියන්" : "All Cashiers"}</option>
                {cashiers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fullName}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => void loadSummary()}
                className="w-full rounded-lg bg-[#092547] px-4 py-2 text-sm font-bold text-white hover:bg-[#0d3363]"
              >
                {isSi ? "යාවත්කාලීන කරන්න" : "Refresh"}
              </button>
            </div>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800"
          >
            {error}
          </div>
        )}
        {feedback && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
            {feedback}
          </div>
        )}

        {summary && summary.status === "INCOMPLETE" && (
          <div
            data-testid="cash-incomplete-banner"
            className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
          >
            <div className="font-bold">
              {isSi
                ? "සැසඳීම අසම්පූර්ණයි (INCOMPLETE)"
                : "Reconciliation Status: INCOMPLETE"}
            </div>
            <p className="mt-1 text-xs">
              {isSi ? "හේතු: " : "Reasons: "}
              {summary.incompleteReasons.join(", ")}
            </p>
          </div>
        )}
      </section>

      {loading && !summary ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          {isSi ? "දත්ත පූරණය වෙමින් පවතී..." : "Loading cash accountability data..."}
        </div>
      ) : summary ? (
        <>
          {/* Summary KPI Cards */}
          <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-bold uppercase text-slate-500">
                {isSi ? "තහවුරු කළ ආරම්භක මුදල්" : "Verified Opening Cash"}
              </p>
              <p className="mt-1 text-2xl font-extrabold text-[#092547]">
                {fmtOrUnverified(summary.totals.verifiedOpeningCash)}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {isSi ? "තහවුරු කළ මුදල් ලැබීම්: " : "Confirmed Cash Receipts: "}
                <span className="font-semibold text-emerald-700">
                  {formatLkr(summary.totals.confirmedCashReceipts)}
                </span>
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-bold uppercase text-slate-500">
                {isSi ? "බැංකු සහ අවිනිශ්චිත මුදල් (වෙන්ව)" : "Bank & Unverified Cash (Separated)"}
              </p>
              <p className="mt-1 text-lg font-extrabold text-sky-800">
                {formatLkr(summary.totals.verifiedBankCollections)}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                {isSi ? "තහවුරු නොකළ බැංකු: " : "Pending Bank: "}
                {formatLkr(summary.totals.pendingBankVerification)}
              </p>
              <p className="text-xs text-amber-800">
                {isSi ? "තහවුරු නොකළ භාරකාරත්ව: " : "Pending/Unknown Custody: "}
                {formatLkr(
                  String(
                    Number(summary.totals.pendingCustodyCash) +
                      Number(summary.totals.unknownOrLegacyCash)
                  )
                )}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-bold uppercase text-slate-500">
                {isSi ? "මුදල් ගෙවීම් සහ බැංකු තැන්පතු" : "Cash Outflows & Own Bank Deposits"}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                {isSi ? "වියදම් / අත්තිකාරම් / වැටුප් / ආපසු: " : "Exp / Adv / Sal / Ref: "}
                <span className="font-bold text-slate-800">
                  {formatLkr(summary.totals.cashExpenses)} /{" "}
                  {formatLkr(summary.totals.cashAdvances)} /{" "}
                  {formatLkr(summary.totals.cashSalaries)} /{" "}
                  {formatLkr(summary.totals.cashRefunds)}
                </span>
              </p>
              <p className="mt-1 text-xs text-slate-600">
                {isSi ? "තම බැංකු තැන්පතු: " : "Own Bank Deposits: "}
                <span className="font-bold text-slate-800">
                  {formatLkr(summary.totals.cashBankDeposits)}
                </span>
              </p>
              <p className="mt-1 text-xs text-slate-600">
                {isSi ? "අභ්‍යන්තර හුවමාරු: " : "Internal Handovers: "}
                <span className="font-bold text-slate-800">
                  {formatLkr(summary.totals.internalHandovers)}
                </span>
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-xs font-bold uppercase text-slate-500">
                {isSi ? "අපේක්ෂිත අවසන් ශේෂය සහ වෙනස" : "Expected Closing & Variance"}
              </p>
              <p className="mt-1 text-xl font-extrabold text-[#092547]">
                {fmtOrUnverified(summary.totals.expectedClosingCash)}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                {isSi ? "ගණන් කළ මුදල: " : "Counted: "}
                <span className="font-bold">
                  {fmtOrUnverified(summary.totals.actualCountedCash)}
                </span>
              </p>
              <p className="text-xs font-bold text-slate-700">
                {isSi ? "වෙනස: " : "Variance: "}
                {fmtOrUnverified(summary.totals.varianceAmount)}
              </p>
            </div>
          </section>

          {/* Holder Breakdown */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-extrabold text-[#092547]">
              {isSi ? "භාරකාරත්ව ස්ථාන අනුව ශේෂයන්" : "Custody Holder Breakdown"}
            </h2>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="px-3 py-2">{isSi ? "ස්ථානය" : "Holder"}</th>
                    <th className="px-3 py-2">{isSi ? "ආරම්භක" : "Opening"}</th>
                    <th className="px-3 py-2">{isSi ? "මුදල් ලැබීම්" : "Cash Receipts"}</th>
                    <th className="px-3 py-2">{isSi ? "ලැබුණු හුවමාරු" : "Handovers In"}</th>
                    <th className="px-3 py-2">{isSi ? "මුදල් ගෙවීම්" : "Cash Outflows"}</th>
                    <th className="px-3 py-2">{isSi ? "දුන් හුවමාරු" : "Handovers Out"}</th>
                    <th className="px-3 py-2">{isSi ? "බැංකු තැන්පතු" : "Bank Deposits"}</th>
                    <th className="px-3 py-2">{isSi ? "අපේක්ෂිත අවසන්" : "Expected Closing"}</th>
                    <th className="px-3 py-2">{isSi ? "ගණන් කළ" : "Counted"}</th>
                    <th className="px-3 py-2">{isSi ? "වෙනස" : "Variance"}</th>
                    <th className="px-3 py-2">{isSi ? "තත්ත්වය" : "Status"}</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.holders.map((h) => {
                    const outflowsTotal =
                      Number(h.cashExpenses) +
                      Number(h.cashAdvances) +
                      Number(h.cashSalaries) +
                      Number(h.cashRefunds);
                    return (
                      <tr
                        key={`${h.custodyType}:${h.userId ?? "SAFE"}`}
                        className="border-b border-slate-100"
                      >
                        <td className="px-3 py-2 font-bold text-[#092547]">
                          {h.label}
                        </td>
                        <td className="px-3 py-2">{fmtOrUnverified(h.verifiedOpeningCash)}</td>
                        <td className="px-3 py-2 text-emerald-700 font-semibold">
                          {formatLkr(h.confirmedCashReceipts)}
                        </td>
                        <td className="px-3 py-2">{formatLkr(h.handoversIn)}</td>
                        <td className="px-3 py-2 text-rose-700">
                          {formatLkr(outflowsTotal.toFixed(2))}
                        </td>
                        <td className="px-3 py-2">{formatLkr(h.handoversOut)}</td>
                        <td className="px-3 py-2">{formatLkr(h.bankDeposits)}</td>
                        <td className="px-3 py-2 font-bold">
                          {fmtOrUnverified(h.expectedClosingCash)}
                        </td>
                        <td className="px-3 py-2">{fmtOrUnverified(h.actualCountedCash)}</td>
                        <td className="px-3 py-2 font-semibold">
                          {fmtOrUnverified(h.varianceAmount)}
                        </td>
                        <td className="px-3 py-2">
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                            {h.varianceClassification}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Forms: Custody Movement + Physical Cash Count */}
          <section className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <form
              onSubmit={handleMovementSubmit}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
            >
              <h2 className="text-base font-extrabold text-[#092547]">
                {isSi
                  ? "මුදල් භාරකාරත්ව චලනයක් සටහන් කරන්න"
                  : "Record Cash Custody Movement"}
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col text-xs font-semibold text-slate-600">
                  <span>{isSi ? "දිනය" : "Business Date"}</span>
                  <input
                    type="date"
                    max={today}
                    required
                    value={movDate}
                    onChange={(e) => setMovDate(e.target.value)}
                    className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </label>
                <label className="flex flex-col text-xs font-semibold text-slate-600">
                  <span>{isSi ? "චලන වර්ගය" : "Movement Type"}</span>
                  <select
                    aria-label="Movement Type"
                    value={movType}
                    onChange={(e) => setMovType(e.target.value as CashMovementType)}
                    className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="OPENING_FLOAT_VERIFICATION">
                      {isSi ? "ආරම්භක මුදල් තහවුරු කිරීම" : "Opening Float Verification"}
                    </option>
                    <option value="OWNER_TO_CASHIER_HANDOVER">
                      {isSi ? "හිමිකරු -> අයකැමි භාරදීම" : "Owner to Cashier Handover"}
                    </option>
                    <option value="CASHIER_TO_OWNER_HANDOVER">
                      {isSi ? "අයකැමි -> හිමිකරු භාරදීම" : "Cashier to Owner Handover"}
                    </option>
                    <option value="CASH_BANK_DEPOSIT">
                      {isSi ? "බැංකු මුදල් තැන්පතුව" : "Own Bank Cash Deposit"}
                    </option>
                  </select>
                </label>

                {(movType === "OPENING_FLOAT_VERIFICATION" ||
                  movType === "CASH_BANK_DEPOSIT") && (
                  <label className="flex flex-col text-xs font-semibold text-slate-600">
                    <span>{isSi ? "භාරකාරත්ව ස්ථානය" : "Custody Location"}</span>
                    <select
                      aria-label="Movement Custody Location"
                      value={movCustodyType}
                      onChange={(e) =>
                        setMovCustodyType(e.target.value as CashCustodyType)
                      }
                      className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    >
                      <option value="OWNER_SAFE">Owner Safe</option>
                      <option value="CASHIER_DRAWER">Cashier Drawer</option>
                    </select>
                  </label>
                )}

                {(movType === "OWNER_TO_CASHIER_HANDOVER" ||
                  movType === "CASHIER_TO_OWNER_HANDOVER" ||
                  movCustodyType === "CASHIER_DRAWER") && (
                  <label className="flex flex-col text-xs font-semibold text-slate-600">
                    <span>{isSi ? "අයකැමි" : "Cashier"}</span>
                    <select
                      aria-label="Movement Cashier"
                      required
                      value={movUserId}
                      onChange={(e) => setMovUserId(e.target.value)}
                      className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    >
                      <option value="">{isSi ? "තෝරන්න..." : "Select cashier..."}</option>
                      {cashiers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.fullName}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <label className="flex flex-col text-xs font-semibold text-slate-600">
                  <span>{isSi ? "මුදල (LKR)" : "Amount (LKR)"}</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    placeholder="0.00"
                    value={movAmount}
                    onChange={(e) => setMovAmount(e.target.value)}
                    className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </label>

                {movType === "CASH_BANK_DEPOSIT" && (
                  <label className="flex flex-col text-xs font-semibold text-slate-600">
                    <span>{isSi ? "බැංකු යොමු අංකය" : "Bank Slip Reference"}</span>
                    <input
                      type="text"
                      required
                      placeholder="e.g. BOC-DEP-001"
                      value={movBankRef}
                      onChange={(e) => setMovBankRef(e.target.value)}
                      className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </label>
                )}
              </div>

              <label className="flex flex-col text-xs font-semibold text-slate-600">
                <span>{isSi ? "සටහන (අවම අකුරු 5)" : "Notes (min 5 chars)"}</span>
                <input
                  type="text"
                  required
                  minLength={5}
                  placeholder="Enter movement explanation..."
                  value={movNotes}
                  onChange={(e) => setMovNotes(e.target.value)}
                  className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </label>

              <button
                type="submit"
                disabled={submittingMov}
                className="rounded-lg bg-[#f58220] px-4 py-2 text-sm font-bold text-white hover:bg-[#dc6e10] disabled:opacity-50"
              >
                {submittingMov
                  ? isSi
                    ? "සුරකිමින්..."
                    : "Recording..."
                  : isSi
                    ? "මුදල් චලනය සුරකින්න"
                    : "Save Cash Movement"}
              </button>
            </form>

            {/* Physical Cash Count Form */}
            <form
              onSubmit={handleReconciliationSubmit}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
            >
              <h2 className="text-base font-extrabold text-[#092547]">
                {isSi
                  ? "භෞතික මුදල් ගණනය සහ වෙනස්කම් විසඳුම"
                  : "Record Physical Cash Count & Resolution"}
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col text-xs font-semibold text-slate-600">
                  <span>{isSi ? "දිනය" : "Business Date"}</span>
                  <input
                    type="date"
                    max={today}
                    required
                    value={recDate}
                    onChange={(e) => setRecDate(e.target.value)}
                    className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </label>
                <label className="flex flex-col text-xs font-semibold text-slate-600">
                  <span>{isSi ? "භාරකාරත්ව ස්ථානය" : "Custody Location"}</span>
                  <select
                    aria-label="Reconciliation Custody Location"
                    value={recCustodyType}
                    onChange={(e) =>
                      setRecCustodyType(e.target.value as CashCustodyType)
                    }
                    className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="OWNER_SAFE">Owner Safe</option>
                    <option value="CASHIER_DRAWER">Cashier Drawer</option>
                  </select>
                </label>

                {recCustodyType === "CASHIER_DRAWER" && (
                  <label className="flex flex-col text-xs font-semibold text-slate-600">
                    <span>{isSi ? "අයකැමි" : "Cashier"}</span>
                    <select
                      aria-label="Reconciliation Cashier"
                      required
                      value={recUserId}
                      onChange={(e) => setRecUserId(e.target.value)}
                      className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    >
                      <option value="">{isSi ? "තෝරන්න..." : "Select cashier..."}</option>
                      {cashiers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.fullName}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <label className="flex flex-col text-xs font-semibold text-slate-600">
                  <span>{isSi ? "ගණන් කළ මුදල (LKR)" : "Actual Counted Cash (LKR)"}</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="Leave blank if count missing"
                    value={recCounted}
                    onChange={(e) => setRecCounted(e.target.value)}
                    className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </label>

                <label className="flex flex-col text-xs font-semibold text-slate-600">
                  <span>{isSi ? "විසඳුම් තත්ත්වය" : "Owner Resolution Status"}</span>
                  <select
                    aria-label="Owner Resolution Status"
                    value={recStatus}
                    onChange={(e) =>
                      setRecStatus(e.target.value as OwnerResolutionStatus)
                    }
                    className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="OPEN">OPEN</option>
                    <option value="UNDER_REVIEW">UNDER_REVIEW</option>
                    <option value="RESOLVED_EXPLAINED">RESOLVED_EXPLAINED</option>
                    <option value="UNRESOLVED_HISTORICAL">UNRESOLVED_HISTORICAL</option>
                  </select>
                </label>
              </div>

              <label className="flex flex-col text-xs font-semibold text-slate-600">
                <span>{isSi ? "අයකැමිගේ පැහැදිලි කිරීම" : "Cashier Explanation (optional)"}</span>
                <input
                  type="text"
                  value={recCashierNote}
                  onChange={(e) => setRecCashierNote(e.target.value)}
                  className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </label>

              <label className="flex flex-col text-xs font-semibold text-slate-600">
                <span>{isSi ? "හිමිකරුගේ සටහන" : "Owner Resolution Note"}</span>
                <input
                  type="text"
                  required={recStatus === "RESOLVED_EXPLAINED"}
                  placeholder="Required when RESOLVED_EXPLAINED (min 5 chars)"
                  value={recOwnerNote}
                  onChange={(e) => setRecOwnerNote(e.target.value)}
                  className="mt-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </label>

              <button
                type="submit"
                disabled={submittingRec}
                className="rounded-lg bg-[#092547] px-4 py-2 text-sm font-bold text-white hover:bg-[#0d3363] disabled:opacity-50"
              >
                {submittingRec
                  ? isSi
                    ? "සුරකිමින්..."
                    : "Saving..."
                  : isSi
                    ? "සැසඳීම සුරකින්න"
                    : "Save Reconciliation Revision"}
              </button>
            </form>
          </section>

          {/* Pending / Unknown Cash Custody Verification Queue */}
          {summary.pendingCustodyItems.length > 0 && (
            <section className="rounded-2xl border border-amber-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-extrabold text-[#092547]">
                {isSi
                  ? "තහවුරු නොකළ මුදල් භාරකාරත්ව පෝලිම"
                  : "Pending / Unknown Cash Custody Verification"}
              </h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[750px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-amber-50 text-slate-700">
                      <th className="px-3 py-2">Receipt</th>
                      <th className="px-3 py-2">Customer</th>
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Amount</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Recorded By</th>
                      <th className="px-3 py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.pendingCustodyItems.map((item) => (
                      <tr key={item.paymentId} className="border-b border-slate-100">
                        <td className="px-3 py-2 font-bold">{item.receiptNumber}</td>
                        <td className="px-3 py-2">{item.customerName}</td>
                        <td className="px-3 py-2">{item.effectiveDate}</td>
                        <td className="px-3 py-2 font-bold">{formatLkr(item.amount)}</td>
                        <td className="px-3 py-2">{item.custodyStatus}</td>
                        <td className="px-3 py-2">{item.recordedByUserName}</td>
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            onClick={() => {
                              setVerifyTarget(item);
                              setVerifyUserId(cashiers[0]?.id ?? "");
                            }}
                            className="rounded-lg bg-[#092547] px-3 py-1 text-xs font-bold text-white"
                          >
                            {isSi ? "භාරකාරත්වය තහවුරු කරන්න" : "Verify Custody"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {verifyTarget && (
                <form
                  onSubmit={handleCustodyVerifySubmit}
                  className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-[#092547]">
                      Verify {verifyTarget.receiptNumber} ({formatLkr(verifyTarget.amount)})
                    </span>
                    <button
                      type="button"
                      onClick={() => setVerifyTarget(null)}
                      className="text-xs font-bold text-slate-500"
                    >
                      Cancel
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <select
                      aria-label="Verify Custody Status"
                      value={verifyStatus}
                      onChange={(e) =>
                        setVerifyStatus(
                          e.target.value as
                            | "RECORDED_USER"
                            | "DESIGNATED_USER"
                            | "UNKNOWN_HISTORICAL"
                        )
                      }
                      className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    >
                      <option value="DESIGNATED_USER">DESIGNATED_USER</option>
                      <option value="RECORDED_USER">RECORDED_USER</option>
                      <option value="UNKNOWN_HISTORICAL">UNKNOWN_HISTORICAL</option>
                    </select>
                    {verifyStatus === "DESIGNATED_USER" && (
                      <select
                        aria-label="Verify Custody Holder"
                        required
                        value={verifyUserId}
                        onChange={(e) => setVerifyUserId(e.target.value)}
                        className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      >
                        {summary.users.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.fullName} ({u.role})
                          </option>
                        ))}
                      </select>
                    )}
                    <input
                      type="text"
                      required
                      minLength={10}
                      placeholder="Owner review note (min 10 chars)"
                      value={verifyNote}
                      onChange={(e) => setVerifyNote(e.target.value)}
                      className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={submittingVerify}
                    className="rounded-lg bg-[#f58220] px-4 py-2 text-xs font-bold text-white"
                  >
                    {submittingVerify ? "Saving..." : "Confirm Custody Attribution"}
                  </button>
                </form>
              )}
            </section>
          )}

          {/* Movements & Reconciliation History */}
          <section className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-extrabold text-[#092547]">
                {isSi ? "මුදල් භාරකාරත්ව චලන ඉතිහාසය" : "Custody Movement Ledger"}
              </h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-2 py-2">No.</th>
                      <th className="px-2 py-2">Date</th>
                      <th className="px-2 py-2">Type</th>
                      <th className="px-2 py-2">Amount</th>
                      <th className="px-2 py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.movements.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-3 py-4 text-center text-slate-400">
                          No custody movements recorded in this range.
                        </td>
                      </tr>
                    ) : (
                      summary.movements.map((m) => (
                        <tr key={m.id} className="border-b border-slate-100">
                          <td className="px-2 py-2 font-bold">{m.movementNumber}</td>
                          <td className="px-2 py-2">{m.businessDate}</td>
                          <td className="px-2 py-2">
                            <div>{m.movementType}</div>
                            <div className="text-[11px] text-slate-500">{m.notes}</div>
                          </td>
                          <td className="px-2 py-2 font-bold">{formatLkr(m.amount)}</td>
                          <td className="px-2 py-2">
                            {m.movementType !== "MOVEMENT_REVERSAL" && !m.isReversed ? (
                              <button
                                type="button"
                                onClick={() =>
                                  void handleReversal(m.id, m.movementNumber)
                                }
                                className="rounded border border-rose-300 px-2 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-50"
                              >
                                Reverse
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">
                                {m.isReversed ? "Reversed" : "Reversal"}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-extrabold text-[#092547]">
                {isSi ? "සැසඳුම් සංශෝධන ඉතිහාසය" : "Reconciliation Revision History"}
              </h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-2 py-2">Date</th>
                      <th className="px-2 py-2">Holder</th>
                      <th className="px-2 py-2">Rev</th>
                      <th className="px-2 py-2">Counted</th>
                      <th className="px-2 py-2">Variance</th>
                      <th className="px-2 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.reconciliations.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-3 py-4 text-center text-slate-400">
                          No physical counts recorded in this range.
                        </td>
                      </tr>
                    ) : (
                      summary.reconciliations.map((r) => (
                        <tr key={r.id} className="border-b border-slate-100">
                          <td className="px-2 py-2">{r.businessDate}</td>
                          <td className="px-2 py-2 font-semibold">
                            {r.custodyType === "OWNER_SAFE"
                              ? "Owner Safe"
                              : r.custodyUserName ?? "Cashier"}
                          </td>
                          <td className="px-2 py-2">#{r.revision}</td>
                          <td className="px-2 py-2">
                            {fmtOrUnverified(r.actualCountedCash)}
                          </td>
                          <td className="px-2 py-2 font-bold">
                            {fmtOrUnverified(r.varianceAmount)} ({r.varianceClassification})
                          </td>
                          <td className="px-2 py-2">{r.ownerResolutionStatus}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          {/* Transaction Drilldown */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-extrabold text-[#092547]">
                {isSi ? "මූල්‍ය ගනුදෙනු විස්තර" : "Transaction Drilldown"}
              </h2>
              <select
                aria-label="Drilldown Category"
                value={drillCategory}
                onChange={(e) =>
                  setDrillCategory(
                    e.target.value as "ALL" | CashDrilldownItemDto["category"]
                  )
                }
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold"
              >
                <option value="ALL">All Categories ({summary.drilldowns.length})</option>
                <option value="CASH_RECEIPT">Cash Receipts</option>
                <option value="BANK_COLLECTION">Bank Collections</option>
                <option value="CASH_EXPENSE">Cash Expenses</option>
                <option value="CASH_ADVANCE">Cash Advances</option>
                <option value="CASH_SALARY">Cash Salaries</option>
                <option value="CASH_REFUND">Cash Refunds</option>
              </select>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="px-3 py-2">Category</th>
                    <th className="px-3 py-2">Reference</th>
                    <th className="px-3 py-2">Party / Description</th>
                    <th className="px-3 py-2">Effective Date</th>
                    <th className="px-3 py-2">Method</th>
                    <th className="px-3 py-2">Custody</th>
                    <th className="px-3 py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDrilldowns.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-4 text-center text-slate-400">
                        No transactions in selected filter.
                      </td>
                    </tr>
                  ) : (
                    filteredDrilldowns.map((d) => (
                      <tr
                        key={`${d.category}:${d.entityId}`}
                        className="border-b border-slate-100"
                      >
                        <td className="px-3 py-2 font-semibold">{d.category}</td>
                        <td className="px-3 py-2 font-bold">{d.referenceNumber}</td>
                        <td className="px-3 py-2">{d.partyName}</td>
                        <td className="px-3 py-2">{d.effectiveDate}</td>
                        <td className="px-3 py-2">{d.paymentMethod}</td>
                        <td className="px-3 py-2">{d.custodyUserName ?? d.custodyType}</td>
                        <td className="px-3 py-2 text-right font-bold">
                          {formatLkr(d.amount)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
