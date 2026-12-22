import { useCallback, useEffect, useState } from "react";
import {
  ATTRIBUTION_REASON_CODES,
  commitHistoricalAttributionBatch,
  fetchHistoricalRecordHistory,
  fetchHistoricalRecords,
  HISTORICAL_CUSTODY_STATUSES,
  HISTORICAL_ENTITY_TYPES,
  previewHistoricalAttributionBatch,
  type AttributionItemInput,
  type AttributionReasonCode,
  type HistoricalCustodyStatus,
  type HistoricalEntityType,
  type HistoricalPreviewResponse,
  type HistoricalRecordHistoryItemDto,
  type HistoricalRecordItemDto,
} from "../../../api/ownerStage17.ts";
import { ApiError } from "../../../api/client.ts";
import { Icon } from "../../../components/ui/Icon.tsx";
import { Pagination } from "../../../components/ui/Pagination.tsx";
import { ErrorBanner } from "../../../components/ui/StateFeedback.tsx";
import { useLanguage } from "../../../i18n/LanguageContext.tsx";
import { formatColomboDateTime, formatLkr } from "../../../utils/formatters.ts";
import { generateClientUuid } from "../../../utils/money.ts";

interface StagedEdit {
  record: HistoricalRecordItemDto;
  attributionStatus: "OWNER_VERIFIED" | "OWNER_CORRECTED";
  effectiveBusinessDate: string;
  effectiveSecondaryDate: string;
  effectivePaymentMethod: "" | "CASH" | "BANK_DEPOSIT" | "BANK_TRANSFER";
  effectiveExternalReference: string;
  effectiveCustodyStatus: "" | HistoricalCustodyStatus;
}

export function HistoricalRecoveryPage() {
  const { t } = useLanguage();

  const [entityType, setEntityType] = useState<HistoricalEntityType | "ALL">("ALL");
  const [search, setSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [onlyUnverified, setOnlyUnverified] = useState(false);
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<HistoricalRecordItemDto[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [staged, setStaged] = useState<Record<string, StagedEdit>>({});
  const [reasonCode, setReasonCode] = useState<AttributionReasonCode>(
    "DELAYED_MANUAL_RECORDS"
  );
  const [ownerReviewNote, setOwnerReviewNote] = useState("");
  const [batchIdemKey, setBatchIdemKey] = useState(() =>
    `attr-${generateClientUuid()}`
  );
  const [preview, setPreview] = useState<HistoricalPreviewResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [commitNotice, setCommitNotice] = useState<string | null>(null);

  const [historyTarget, setHistoryTarget] = useState<{
    record: HistoricalRecordItemDto;
    history: HistoricalRecordHistoryItemDto[];
  } | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const loadRecords = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetchHistoricalRecords({
        entityType,
        search,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        onlyUnverified,
        page,
        pageSize: 20,
      });
      setItems(res.items);
      setTotalItems(res.totalItems);
      setTotalPages(res.totalPages);
    } catch (err) {
      setLoadError(
        err instanceof ApiError
          ? err.message
          : "Failed to load historical records."
      );
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo, entityType, onlyUnverified, page, search]);

  useEffect(() => {
    void loadRecords();
  }, [loadRecords]);

  function stageKey(r: HistoricalRecordItemDto): string {
    return `${r.entityType}:${r.entityId}`;
  }

  function toggleStageRecord(r: HistoricalRecordItemDto) {
    const key = stageKey(r);
    setPreview(null);
    setActionError(null);
    setStaged((prev) => {
      if (prev[key]) {
        const next = { ...prev };
        delete next[key];
        return next;
      }
      const method =
        r.effectivePaymentMethod === "CASH" ||
        r.effectivePaymentMethod === "BANK_DEPOSIT" ||
        r.effectivePaymentMethod === "BANK_TRANSFER"
          ? r.effectivePaymentMethod
          : "";
      const custody = HISTORICAL_CUSTODY_STATUSES.includes(
        (r.effectiveCustodyStatus ?? "") as HistoricalCustodyStatus
      )
        ? (r.effectiveCustodyStatus as HistoricalCustodyStatus)
        : "";
      return {
        ...prev,
        [key]: {
          record: r,
          attributionStatus: "OWNER_CORRECTED",
          effectiveBusinessDate: r.effectiveBusinessDate,
          effectiveSecondaryDate: r.effectiveSecondaryDate ?? "",
          effectivePaymentMethod: method,
          effectiveExternalReference: r.effectiveExternalReference ?? "",
          effectiveCustodyStatus: custody,
        },
      };
    });
  }

  function updateStagedField(
    key: string,
    patch: Partial<Omit<StagedEdit, "record">>
  ) {
    setPreview(null);
    setStaged((prev) => {
      const cur = prev[key];
      if (!cur) return prev;
      return { ...prev, [key]: { ...cur, ...patch } };
    });
  }

  function buildBatchItems(): AttributionItemInput[] {
    return Object.values(staged).map((s) => ({
      entityType: s.record.entityType,
      entityId: s.record.entityId,
      expectedRevision: s.record.latestRevision,
      attributionStatus: s.attributionStatus,
      effectiveBusinessDate: s.effectiveBusinessDate,
      ...(s.record.entityType === "OPERATIONAL_EXPENSE" && s.effectiveSecondaryDate
        ? { effectiveSecondaryDate: s.effectiveSecondaryDate }
        : {}),
      ...(s.effectivePaymentMethod
        ? { effectivePaymentMethod: s.effectivePaymentMethod }
        : {}),
      ...(s.effectiveExternalReference.trim()
        ? { effectiveExternalReference: s.effectiveExternalReference.trim() }
        : {}),
      ...(s.effectiveCustodyStatus
        ? { effectiveCustodyStatus: s.effectiveCustodyStatus }
        : {}),
    }));
  }

  async function handlePreviewBatch() {
    const batchItems = buildBatchItems();
    if (batchItems.length === 0) {
      setActionError(t("historicalSelectOneError"));
      return;
    }
    if (ownerReviewNote.trim().length < 10) {
      setActionError(t("historicalReviewNoteMinError"));
      return;
    }
    setBusy(true);
    setActionError(null);
    setCommitNotice(null);
    try {
      const res = await previewHistoricalAttributionBatch({
        reasonCode,
        ownerReviewNote: ownerReviewNote.trim(),
        items: batchItems,
      });
      setPreview(res);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Failed to preview attribution batch."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleCommitBatch() {
    if (!preview) return;
    setBusy(true);
    setActionError(null);
    setCommitNotice(null);
    try {
      const res = await commitHistoricalAttributionBatch({
        idempotencyKey: batchIdemKey,
        reasonCode,
        ownerReviewNote: ownerReviewNote.trim(),
        items: buildBatchItems(),
      });
      setCommitNotice(
        `${t("historicalCommitSuccessPrefix")} ${res.batch.batchNumber} (${res.batch.itemCount} ${t("historicalItemsLabel")})`
      );
      setStaged({});
      setPreview(null);
      setOwnerReviewNote("");
      setBatchIdemKey(`attr-${generateClientUuid()}`);
      await loadRecords();
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : "Batch commit failed. Retry safely with preserved idempotency key."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenHistory(r: HistoricalRecordItemDto) {
    setHistoryLoading(true);
    setActionError(null);
    try {
      const res = await fetchHistoricalRecordHistory(r.entityType, r.entityId);
      setHistoryTarget(res);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Failed to load attribution history."
      );
    } finally {
      setHistoryLoading(false);
    }
  }

  const stagedList = Object.entries(staged);

  return (
    <div className="mx-auto max-w-[1500px] space-y-6 p-4 md:p-8 lg:p-10">
      <section className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="mb-1 text-xs font-bold uppercase tracking-[0.12em] text-[#F58220]">
            {t("historicalRecoveryEyebrow")}
          </p>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#092547] md:text-[30px]">
            {t("historicalRecoveryTitle")}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {t("historicalRecoverySubtitle")}
          </p>
        </div>
      </section>

      <div className="rounded-2xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs font-semibold text-[#092547]">
        {t("historicalImmutabilityNotice")}
      </div>

      {/* Filters */}
      <div className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-6">
        <select
          aria-label={t("historicalEntityTypeFilter")}
          value={entityType}
          onChange={(e) => {
            setEntityType(e.target.value as HistoricalEntityType | "ALL");
            setPage(1);
          }}
          className="form-control text-xs font-bold"
        >
          <option value="ALL">{t("allEntityTypesOption")}</option>
          {HISTORICAL_ENTITY_TYPES.map((et) => (
            <option key={et} value={et}>
              {et}
            </option>
          ))}
        </select>

        <input
          type="text"
          aria-label={t("historicalSearchLabel")}
          placeholder={t("historicalSearchPlaceholder")}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          className="form-control text-xs lg:col-span-2"
        />

        <input
          type="date"
          aria-label={t("filterDateFromLabel")}
          value={dateFrom}
          onChange={(e) => {
            setDateFrom(e.target.value);
            setPage(1);
          }}
          className="form-control text-xs"
        />

        <input
          type="date"
          aria-label={t("filterDateToLabel")}
          value={dateTo}
          onChange={(e) => {
            setDateTo(e.target.value);
            setPage(1);
          }}
          className="form-control text-xs"
        />

        <label className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700">
          <input
            type="checkbox"
            checked={onlyUnverified}
            onChange={(e) => {
              setOnlyUnverified(e.target.checked);
              setPage(1);
            }}
          />
          <span>{t("onlyUnverifiedFilter")}</span>
        </label>
      </div>

      {loadError && <ErrorBanner message={loadError} />}
      {actionError && <ErrorBanner message={actionError} />}
      {commitNotice && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-bold text-emerald-900"
        >
          {commitNotice}
        </div>
      )}

      {/* Records Table */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-4 py-3">{t("selectCol")}</th>
              <th className="px-4 py-3">{t("recordCol")}</th>
              <th className="px-4 py-3">{t("recordedVsEffectiveCol")}</th>
              <th className="px-4 py-3">{t("methodAndCustodyCol")}</th>
              <th className="px-4 py-3">{t("remarksEvidenceCol")}</th>
              <th className="px-4 py-3 text-right">{t("amountCol")}</th>
              <th className="px-4 py-3 text-right">{t("provenanceCol")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                  {t("loadingHistoricalRecords")}
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                  {t("noHistoricalRecordsFound")}
                </td>
              </tr>
            ) : (
              items.map((r) => {
                const key = stageKey(r);
                const isSelected = Boolean(staged[key]);
                return (
                  <tr
                    key={key}
                    className={isSelected ? "bg-amber-50/60" : "hover:bg-slate-50"}
                  >
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${r.entityType} ${r.referenceNumber}`}
                        checked={isSelected}
                        onChange={() => toggleStageRecord(r)}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-extrabold text-slate-700">
                        {r.entityType}
                      </span>
                      <div className="mt-1 font-mono font-bold text-[#092547]">
                        {r.referenceNumber}
                      </div>
                      <div className="text-slate-500">{r.partyName}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-[11px] text-slate-500">
                        {t("systemRecordedLabel")}:{" "}
                        {formatColomboDateTime(r.recordedAt)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {t("inferredDateLabel")}: {r.inferredDate}
                      </div>
                      <div className="mt-0.5 font-bold text-[#092547]">
                        {t("effectiveDateLabel")}: {r.effectiveBusinessDate}
                      </div>
                      {r.effectiveSecondaryDate && (
                        <div className="text-[11px] text-slate-600">
                          {t("expenseOccurrenceDateLabel")}:{" "}
                          {r.effectiveSecondaryDate}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-800">
                        {r.effectivePaymentMethod ?? r.originalPaymentMethod ?? "—"}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {r.effectiveExternalReference ?? ""}
                      </div>
                      <div className="text-[11px] text-slate-600">
                        {r.effectiveCustodyStatus ?? r.dateEntryMode}
                        {r.effectiveCustodyUserName
                          ? ` (${r.effectiveCustodyUserName})`
                          : ""}
                      </div>
                    </td>
                    <td className="max-w-[220px] px-4 py-3">
                      {r.remarksEvidence ? (
                        <span className="italic text-slate-600">
                          “{r.remarksEvidence}”
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-[#092547]">
                      {formatLkr(r.amount)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="mb-1">
                        {r.latestRevision > 0 ? (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">
                            Rev #{r.latestRevision} ({r.latestAttributionStatus})
                          </span>
                        ) : (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                            {r.dateEntryMode}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={historyLoading}
                        onClick={() => void handleOpenHistory(r)}
                        className="text-[11px] font-bold text-[#124f8c] hover:underline"
                      >
                        {t("viewRevisionHistoryBtn")}
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <Pagination
        page={page}
        totalPages={totalPages}
        totalItems={totalItems}
        pageSize={20}
        onPageChange={setPage}
      />

      {/* Staged Attribution Batch Panel */}
      {stagedList.length > 0 && (
        <section className="rounded-2xl border-2 border-[#F58220]/40 bg-white p-5 shadow-md space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-extrabold text-[#092547]">
              {t("stagedAttributionBatchTitle")} ({stagedList.length})
            </h2>
            <button
              type="button"
              onClick={() => {
                setStaged({});
                setPreview(null);
              }}
              className="text-xs font-bold text-slate-500 hover:text-slate-800"
            >
              {t("clearStagedBtn")}
            </button>
          </div>

          <div className="space-y-3">
            {stagedList.map(([key, edit]) => (
              <div
                key={key}
                className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-5"
              >
                <div className="text-xs">
                  <span className="font-bold text-[#092547]">
                    {edit.record.entityType} • {edit.record.referenceNumber}
                  </span>
                  <div className="text-slate-500">
                    Rev #{edit.record.latestRevision} •{" "}
                    {formatLkr(edit.record.amount)}
                  </div>
                </div>

                <label className="text-xs">
                  <span className="mb-1 block font-bold text-slate-600">
                    {t("attributionStatusLabel")}
                  </span>
                  <select
                    value={edit.attributionStatus}
                    onChange={(e) =>
                      updateStagedField(key, {
                        attributionStatus: e.target.value as
                          | "OWNER_VERIFIED"
                          | "OWNER_CORRECTED",
                      })
                    }
                    className="form-control text-xs font-semibold"
                  >
                    <option value="OWNER_CORRECTED">OWNER_CORRECTED</option>
                    <option value="OWNER_VERIFIED">OWNER_VERIFIED</option>
                  </select>
                </label>

                <label className="text-xs">
                  <span className="mb-1 block font-bold text-slate-600">
                    {t("effectiveDateLabel")} *
                  </span>
                  <input
                    type="date"
                    value={edit.effectiveBusinessDate}
                    onChange={(e) =>
                      updateStagedField(key, {
                        effectiveBusinessDate: e.target.value,
                      })
                    }
                    className="form-control text-xs font-semibold"
                  />
                </label>

                {(edit.record.entityType === "PAYMENT" ||
                  edit.record.entityType === "SALARY_PAYMENT" ||
                  edit.record.entityType === "PAYMENT_ADJUSTMENT") && (
                  <>
                    <label className="text-xs">
                      <span className="mb-1 block font-bold text-slate-600">
                        {t("paymentMethodLabel")}
                      </span>
                      <select
                        value={edit.effectivePaymentMethod}
                        onChange={(e) =>
                          updateStagedField(key, {
                            effectivePaymentMethod: e.target.value as
                              | ""
                              | "CASH"
                              | "BANK_DEPOSIT"
                              | "BANK_TRANSFER",
                          })
                        }
                        className="form-control text-xs font-semibold"
                      >
                        <option value="">(Unchanged)</option>
                        <option value="CASH">CASH</option>
                        <option value="BANK_DEPOSIT">BANK_DEPOSIT</option>
                        <option value="BANK_TRANSFER">BANK_TRANSFER</option>
                      </select>
                    </label>
                    <label className="text-xs">
                      <span className="mb-1 block font-bold text-slate-600">
                        {t("externalReferenceLabel")}
                      </span>
                      <input
                        type="text"
                        value={edit.effectiveExternalReference}
                        onChange={(e) =>
                          updateStagedField(key, {
                            effectiveExternalReference: e.target.value,
                          })
                        }
                        className="form-control text-xs"
                      />
                    </label>
                  </>
                )}

                {edit.record.entityType === "OPERATIONAL_EXPENSE" && (
                  <label className="text-xs">
                    <span className="mb-1 block font-bold text-slate-600">
                      {t("expenseOccurrenceDateLabel")}
                    </span>
                    <input
                      type="date"
                      value={edit.effectiveSecondaryDate}
                      onChange={(e) =>
                        updateStagedField(key, {
                          effectiveSecondaryDate: e.target.value,
                        })
                      }
                      className="form-control text-xs font-semibold"
                    />
                  </label>
                )}

                {edit.record.entityType === "PAYMENT" && (
                  <label className="text-xs">
                    <span className="mb-1 block font-bold text-slate-600">
                      {t("cashCustodyLabel")}
                    </span>
                    <select
                      value={edit.effectiveCustodyStatus}
                      onChange={(e) =>
                        updateStagedField(key, {
                          effectiveCustodyStatus: e.target.value as
                            | ""
                            | HistoricalCustodyStatus,
                        })
                      }
                      className="form-control text-xs font-semibold"
                    >
                      <option value="">(Unchanged)</option>
                      {HISTORICAL_CUSTODY_STATUSES.map((cs) => (
                        <option key={cs} value={cs}>
                          {cs}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs">
              <span className="mb-1 block font-bold text-slate-700">
                {t("historicalReasonCodeLabel")} *
              </span>
              <select
                value={reasonCode}
                onChange={(e) => {
                  setReasonCode(e.target.value as AttributionReasonCode);
                  setPreview(null);
                }}
                className="form-control text-xs font-semibold"
              >
                {ATTRIBUTION_REASON_CODES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs">
              <span className="mb-1 block font-bold text-slate-700">
                {t("ownerReviewNoteLabel")} *
              </span>
              <input
                type="text"
                value={ownerReviewNote}
                onChange={(e) => {
                  setOwnerReviewNote(e.target.value);
                  setPreview(null);
                }}
                placeholder={t("ownerReviewNotePlaceholder")}
                className="form-control text-xs"
              />
            </label>
          </div>

          {preview && (
            <div
              role="status"
              className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-950 space-y-2"
            >
              <p className="font-extrabold">{t("previewReconciliationTitle")}</p>
              <div className="grid gap-2 sm:grid-cols-4 font-mono">
                <span>Invoices: {formatLkr(preview.preReconciliation.invoicesTotal)}</span>
                <span>Payments: {formatLkr(preview.preReconciliation.paymentsTotal)}</span>
                <span>Expenses: {formatLkr(preview.preReconciliation.expensesTotal)}</span>
                <span>Advances: {formatLkr(preview.preReconciliation.advancesTotal)}</span>
              </div>
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handlePreviewBatch()}
              className="rounded-xl border border-[#092547] bg-white px-4 py-2 text-xs font-bold text-[#092547] hover:bg-slate-50 disabled:opacity-50"
            >
              {t("previewReconcileBtn")}
            </button>
            <button
              type="button"
              disabled={busy || !preview}
              onClick={() => void handleCommitBatch()}
              className="rounded-xl bg-[#092547] px-5 py-2 text-xs font-bold text-white hover:bg-[#124f8c] disabled:opacity-50"
            >
              {busy ? t("processingLabel") : t("confirmCommitAttributionBtn")}
            </button>
          </div>
        </section>
      )}

      {/* Revision History Modal */}
      {historyTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t("viewRevisionHistoryBtn")}
        >
          <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-extrabold text-[#092547]">
                {historyTarget.record.entityType} •{" "}
                {historyTarget.record.referenceNumber}
              </h2>
              <button
                type="button"
                onClick={() => setHistoryTarget(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
                aria-label={t("close")}
              >
                <Icon name="close" className="h-5 w-5" />
              </button>
            </div>

            {historyTarget.history.length === 0 ? (
              <p className="text-xs text-slate-500">
                {t("noAttributionRevisionsYet")}
              </p>
            ) : (
              <div className="space-y-3">
                {historyTarget.history.map((h) => (
                  <div
                    key={h.id}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-extrabold text-[#092547]">
                        Rev #{h.revision} • {h.batchNumber} ({h.attributionStatus})
                      </span>
                      <span className="text-slate-500">
                        {formatColomboDateTime(h.createdAt)}
                      </span>
                    </div>
                    <div>
                      <strong>{h.previousEffectiveDate}</strong> →{" "}
                      <strong className="text-emerald-700">
                        {h.effectiveBusinessDate}
                      </strong>
                      {h.effectivePaymentMethod && (
                        <span className="ml-2">
                          • {h.previousPaymentMethod ?? "—"} →{" "}
                          {h.effectivePaymentMethod}
                        </span>
                      )}
                      {h.effectiveCustodyStatus && (
                        <span className="ml-2">• {h.effectiveCustodyStatus}</span>
                      )}
                    </div>
                    <div className="text-slate-600">
                      {h.reasonCode} — “{h.ownerReviewNote}” ({h.authorizedByOwnerName})
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
