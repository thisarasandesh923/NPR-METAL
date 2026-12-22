import { useCallback, useEffect, useState } from "react";
import {
  fetchPendingBankVerifications,
  rejectBankPaymentIntent,
  verifyBankPaymentIntent,
  type PendingBankVerificationItemDto,
} from "../../../api/ownerStage17.ts";
import { ApiError } from "../../../api/client.ts";
import { Icon } from "../../../components/ui/Icon.tsx";
import { ErrorBanner } from "../../../components/ui/StateFeedback.tsx";
import { useLanguage } from "../../../i18n/LanguageContext.tsx";
import type { CombinedCollectionReceiptDto } from "../../../types/billing.ts";
import { formatColomboDateTime, formatLkr } from "../../../utils/formatters.ts";
import { generateClientUuid } from "../../../utils/money.ts";
import { CombinedCollectionReceiptModal } from "../../payments/CombinedCollectionReceiptModal.tsx";

export function BankVerificationsPage() {
  const { t } = useLanguage();

  const [items, setItems] = useState<PendingBankVerificationItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [staleWarning, setStaleWarning] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [verifyKeys, setVerifyKeys] = useState<Record<string, string>>({});
  const [rejectKeys, setRejectKeys] = useState<Record<string, string>>({});
  const [rejectTarget, setRejectTarget] = useState<PendingBankVerificationItemDto | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [confirmedReceipt, setConfirmedReceipt] =
    useState<CombinedCollectionReceiptDto | null>(null);

  const loadQueue = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setLoadError(null);
    try {
      const list = await fetchPendingBankVerifications(signal);
      setItems(list);
    } catch (err) {
      if (err instanceof ApiError && err.code === "REQUEST_ABORTED") {
        return;
      }
      setLoadError(
        err instanceof ApiError
          ? err.message
          : "Failed to load pending bank verifications."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadQueue(controller.signal);
    return () => controller.abort();
  }, [loadQueue]);

  function getOrCreateVerifyKey(intentId: string): string {
    if (verifyKeys[intentId]) return verifyKeys[intentId];
    const key = `verify-${generateClientUuid()}`;
    setVerifyKeys((prev) => ({ ...prev, [intentId]: key }));
    return key;
  }

  function getOrCreateRejectKey(intentId: string): string {
    if (rejectKeys[intentId]) return rejectKeys[intentId];
    const key = `reject-${generateClientUuid()}`;
    setRejectKeys((prev) => ({ ...prev, [intentId]: key }));
    return key;
  }

  async function handleVerify(item: PendingBankVerificationItemDto) {
    if (busyId) return;
    setActionError(null);
    setStaleWarning(null);
    setNotice(null);
    setBusyId(item.id);
    const idempotencyKey = getOrCreateVerifyKey(item.id);
    try {
      const res = await verifyBankPaymentIntent(item.id, {
        idempotencyKey,
      });
      setVerifyKeys((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      setConfirmedReceipt(res.receipt);
      setNotice(
        `${t("bankVerifySuccessNotice")} (${res.receipt.collectionNumber})`
      );
      await loadQueue();
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.code === "STALE_ALLOCATION_REVALIDATION_REQUIRED"
      ) {
        setStaleWarning(
          `${t("bankStaleAllocationNotice")} (${item.externalReference ?? item.id})`
        );
      } else {
        setActionError(
          err instanceof ApiError
            ? err.message
            : "Bank verification failed. Safe retry preserves your idempotency key."
        );
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleRejectSubmit() {
    if (!rejectTarget || busyId) return;
    const trimmed = rejectReason.trim();
    if (trimmed.length < 5) {
      setActionError(t("bankRejectReasonMinError"));
      return;
    }
    setActionError(null);
    setStaleWarning(null);
    setNotice(null);
    setBusyId(rejectTarget.id);
    const idempotencyKey = getOrCreateRejectKey(rejectTarget.id);
    try {
      await rejectBankPaymentIntent(rejectTarget.id, {
        idempotencyKey,
        reason: trimmed,
      });
      setRejectKeys((prev) => {
        const next = { ...prev };
        delete next[rejectTarget.id];
        return next;
      });
      setNotice(t("bankRejectSuccessNotice"));
      setRejectTarget(null);
      setRejectReason("");
      await loadQueue();
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : "Failed to reject bank payment intent."
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="mx-auto max-w-[1400px] space-y-6 p-4 md:p-8 lg:p-10">
      <section className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="mb-1 text-xs font-bold uppercase tracking-[0.12em] text-[#F58220]">
            {t("ownerBankQueueEyebrow")}
          </p>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#092547] md:text-[30px]">
            {t("ownerBankQueueTitle")}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {t("ownerBankQueueSubtitle")}
          </p>
        </div>

        <button
          type="button"
          disabled={loading || Boolean(busyId)}
          onClick={() => void loadQueue()}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <Icon name="history" className="h-4 w-4" />
          {t("refreshQueueBtn")}
        </button>
      </section>

      {loadError && <ErrorBanner message={loadError} />}
      {actionError && <ErrorBanner message={actionError} />}

      {staleWarning && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs font-semibold text-amber-950"
        >
          {staleWarning}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-bold text-emerald-900"
        >
          {notice}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm font-semibold text-slate-500">
          {t("loadingPendingBankQueue")}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
          <p className="text-sm font-extrabold text-[#092547]">
            {t("emptyPendingBankQueueTitle")}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {t("emptyPendingBankQueueSubtitle")}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((item) => {
            const isBusy = busyId === item.id;
            return (
              <article
                key={item.id}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-900">
                        {t("pendingBankVerificationBadge")}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                        {item.paymentMethod === "BANK_DEPOSIT"
                          ? t("paymentMethodBankDeposit")
                          : t("paymentMethodBankTransfer")}
                      </span>
                      <span className="font-mono text-xs font-bold text-[#124f8c]">
                        {t("externalReferenceLabel")}:{" "}
                        {item.externalReference ?? "—"}
                      </span>
                    </div>

                    <div className="grid gap-2 text-xs text-slate-700 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <span className="block text-[10px] font-bold uppercase text-slate-400">
                          {t("customerLabel")}
                        </span>
                        <strong className="text-slate-900">
                          {item.customerName}
                        </strong>{" "}
                        <span className="text-slate-500">
                          ({item.customerPhone})
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold uppercase text-slate-400">
                          {t("submittedByCashierLabel")}
                        </span>
                        <strong className="text-slate-900">
                          {item.createdByName}
                        </strong>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold uppercase text-slate-400">
                          {t("actualPaymentDateLabel")}
                        </span>
                        <strong className="text-slate-900">
                          {item.actualPaymentDate ?? "—"}
                        </strong>
                        <span className="ml-1 text-[10px] text-slate-500">
                          ({item.paymentDateEntryMode})
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] font-bold uppercase text-slate-400">
                          {t("recordedTimestampLabel")}
                        </span>
                        <span>{formatColomboDateTime(item.createdAt)}</span>
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs">
                      <span className="font-bold text-slate-600">
                        {t("allocatedInvoicesLabel")}:
                      </span>{" "}
                      {item.plannedAllocations.map((a, idx) => (
                        <span
                          key={`${item.id}-${a.invoiceId}`}
                          className="mr-2 inline-block font-mono font-semibold text-slate-800"
                        >
                          {idx > 0 ? "• " : ""}Invoice #{a.invoiceId}:{" "}
                          {formatLkr(a.amount)}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-col items-stretch gap-2 lg:items-end">
                    <div className="text-left lg:text-right">
                      <span className="block text-[10px] font-bold uppercase text-slate-400">
                        {t("paymentAmountLkr")}
                      </span>
                      <span className="text-xl font-extrabold text-[#092547]">
                        {formatLkr(item.paymentAmount)}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={Boolean(busyId)}
                        onClick={() => void handleVerify(item)}
                        className="rounded-xl bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                      >
                        {isBusy ? t("processingLabel") : t("verifyAndCommitBtn")}
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(busyId)}
                        onClick={() => {
                          setRejectTarget(item);
                          setRejectReason("");
                          setActionError(null);
                        }}
                        className="rounded-xl border border-rose-300 bg-white px-4 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                      >
                        {t("rejectBankPaymentBtn")}
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {rejectTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t("rejectBankPaymentBtn")}
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4">
            <h2 className="text-lg font-extrabold text-[#092547]">
              {t("rejectBankPaymentBtn")}
            </h2>
            <p className="text-xs text-slate-600">
              {rejectTarget.customerName} •{" "}
              {formatLkr(rejectTarget.paymentAmount)} •{" "}
              {rejectTarget.externalReference ?? "—"}
            </p>
            <label className="block">
              <span className="form-label">{t("bankRejectReasonLabel")} *</span>
              <textarea
                rows={3}
                maxLength={300}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder={t("bankRejectReasonPlaceholder")}
                className="form-control mt-1 text-sm"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => setRejectTarget(null)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                {t("cancelBtn")}
              </button>
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => void handleRejectSubmit()}
                className="rounded-xl bg-rose-700 px-4 py-2 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-50"
              >
                {busyId === rejectTarget.id
                  ? t("processingLabel")
                  : t("confirmRejectBtn")}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmedReceipt && (
        <CombinedCollectionReceiptModal
          collectionBatchId={confirmedReceipt.collectionBatchId}
          onClose={() => setConfirmedReceipt(null)}
        />
      )}
    </div>
  );
}
