import { useCallback, useEffect, useMemo, useState } from "react";
import {
  cancelPaymentIntent,
  createOrRecoverPaymentIntent,
  fetchCustomerDetail,
  fetchOutstandingInvoicesForCollection,
  fetchPaymentIntentById,
  fetchRecentCommittedPaymentIntents,
  fetchUnresolvedPaymentIntents,
  previewPaymentIntent,
  submitPaymentIntent,
  supersedePaymentIntent,
  updatePaymentIntent,
} from "../../api/billing.ts";
import { ApiError } from "../../api/client.ts";
import { BusinessDateSelector } from "../../components/ui/BusinessDateSelector.tsx";
import { Icon } from "../../components/ui/Icon.tsx";
import { ErrorBanner } from "../../components/ui/StateFeedback.tsx";
import { useAuth } from "../../context/AuthContext.tsx";
import { useLanguage } from "../../i18n/LanguageContext.tsx";
import {
  STAGE17_PAYMENT_METHODS,
  validateBusinessDateClient,
  type CashCustodyStatus,
  type DateEntryMode,
  type LateEntryReasonCode,
  type Stage17PaymentMethod,
} from "../../utils/stage17.ts";
import type {
  AllocationMode,
  AllocationPreviewResult,
  CashReconciliationDecision,
  CombinedCollectionReceiptDto,
  CustomerDetail,
  OtherCashierReadyWarning,
  OutstandingInvoiceCollectionRow,
  PaymentIntentDto,
} from "../../types/billing.ts";
import { formatColomboDateTime, formatLkr } from "../../utils/formatters.ts";
import {
  centsToLkr,
  generateClientUuid,
  MAX_LKR_CENTS,
  parseLkrCents,
} from "../../utils/money.ts";

interface CollectCustomerPaymentModalProps {
  customerId: number;
  onClose: () => void;
  onSuccess: (receipt: CombinedCollectionReceiptDto) => void;
}

const MAX_INVOICES = 50;

export function CollectCustomerPaymentModal({
  customerId,
  onClose,
  onSuccess,
}: CollectCustomerPaymentModalProps) {
  const { t } = useLanguage();
  const { user, features } = useAuth();
  const isOwner = user?.role === "OWNER";

  const [customer, setCustomer] = useState<CustomerDetail | null>(null);
  const [invoices, setInvoices] = useState<OutstandingInvoiceCollectionRow[]>([]);
  const [unresolvedIntents, setUnresolvedIntents] = useState<PaymentIntentDto[]>([]);
  const [recentCommitted, setRecentCommitted] = useState<PaymentIntentDto[]>([]);
  const [otherCashierWarning, setOtherCashierWarning] =
    useState<OtherCashierReadyWarning | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [mode, setMode] = useState<AllocationMode>("MANUAL");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [ownerReceiverChoice, setOwnerReceiverChoice] = useState<
    "UNKNOWN" | "ORIGINAL_CASHIER" | "OWNER_SELF"
  >("UNKNOWN");
  const [ownerRecoveryReason, setOwnerRecoveryReason] = useState("");
  const [cashTendered, setCashTendered] = useState("");
  const [notes, setNotes] = useState("");
  const [manualAmounts, setManualAmounts] = useState<Record<number, string>>({});

  // Stage 17C: Business dates, non-cash bank verification & historical cash custody
  const [paymentMethod, setPaymentMethod] = useState<Stage17PaymentMethod>("CASH");
  const [externalReference, setExternalReference] = useState("");
  const [paymentDateEntryMode, setPaymentDateEntryMode] = useState<DateEntryMode>("SAME_DAY");
  const [actualPaymentDate, setActualPaymentDate] = useState<string>(features.colomboToday);
  const [lateEntryReasonCode, setLateEntryReasonCode] = useState<LateEntryReasonCode | "">("");
  const [lateEntryReasonNote, setLateEntryReasonNote] = useState("");
  const [designatedReceiverStatus, setDesignatedReceiverStatus] =
    useState<CashCustodyStatus>("ACTOR_SELF");
  const [pendingBankSubmitted, setPendingBankSubmitted] = useState(false);

  const [clientIntentKey, setClientIntentKey] = useState(() => generateClientUuid());
  const [activeIntent, setActiveIntent] = useState<PaymentIntentDto | null>(null);
  const [preview, setPreview] = useState<AllocationPreviewResult | null>(null);
  const [ackConcurrentReady, setAckConcurrentReady] = useState(false);

  const [busy, setBusy] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [stalePreviewError, setStalePreviewError] = useState<string | null>(null);
  const [supersedeKey, setSupersedeKey] = useState<string | null>(null);

  // Cancellation state
  const [cancelTarget, setCancelTarget] = useState<PaymentIntentDto | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cashDecision, setCashDecision] =
    useState<CashReconciliationDecision>("NOT_COLLECTED");

  const loadWorkspace = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setLoadError(null);
      try {
        const [custRes, outRes, unresRes, recentRes] = await Promise.all([
          fetchCustomerDetail(customerId),
          fetchOutstandingInvoicesForCollection(
            { customerId, page: 1, pageSize: MAX_INVOICES, sort: "oldest_first" },
            signal
          ),
          fetchUnresolvedPaymentIntents(customerId, signal),
          fetchRecentCommittedPaymentIntents(customerId, signal),
        ]);
        setCustomer(custRes);
        setInvoices(outRes.rows);
        setUnresolvedIntents(unresRes.intents);
        setOtherCashierWarning(unresRes.otherCashierReadyWarning);
        setRecentCommitted(recentRes);
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        setLoadError(
          err instanceof ApiError
            ? err.message
            : "Failed to load customer outstanding invoices."
        );
      } finally {
        setLoading(false);
      }
    },
    [customerId]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadWorkspace(controller.signal);
    return () => controller.abort();
  }, [loadWorkspace]);

  const manualSelection = useMemo(() => {
    const entries: Array<{ invoiceId: number; amount: string; cents: bigint }> = [];
    let totalCents = 0n;
    for (const inv of invoices) {
      const raw = manualAmounts[inv.invoiceId];
      if (!raw || raw.trim() === "") continue;
      const cents = parseLkrCents(raw);
      if (cents !== null && cents > 0n) {
        entries.push({
          invoiceId: inv.invoiceId,
          amount: centsToLkr(cents),
          cents,
        });
        totalCents += cents;
      }
    }
    return { entries, totalCents };
  }, [invoices, manualAmounts]);

  const paymentCents = useMemo(() => parseLkrCents(paymentAmount), [paymentAmount]);
  const tenderedCents = useMemo(
    () => (cashTendered.trim() === "" ? null : parseLkrCents(cashTendered)),
    [cashTendered]
  );

  const changeCents = useMemo(() => {
    if (paymentCents === null || tenderedCents === null) return null;
    return tenderedCents - paymentCents;
  }, [paymentCents, tenderedCents]);

  const isLockedReady = activeIntent?.status === "READY";

  function handleToggleManualInvoice(inv: OutstandingInvoiceCollectionRow) {
    if (isLockedReady) return;
    setManualAmounts((prev) => {
      const next = { ...prev };
      if (next[inv.invoiceId] !== undefined) {
        delete next[inv.invoiceId];
      } else {
        if (Object.keys(next).length >= MAX_INVOICES) {
          setActionError(`Maximum ${MAX_INVOICES} invoices allowed per collection.`);
          return prev;
        }
        next[inv.invoiceId] = inv.balanceDue;
      }
      return next;
    });
  }

  function handleSyncPaymentFromManual() {
    if (manualSelection.totalCents > 0n) {
      const totalStr = centsToLkr(manualSelection.totalCents);
      setPaymentAmount(totalStr);
      if (cashTendered.trim() === "") {
        setCashTendered(totalStr);
      }
    }
  }

  async function handleReviewPayment() {
    setActionError(null);
    setStalePreviewError(null);

    if (paymentCents === null || paymentCents <= 0n || paymentCents > MAX_LKR_CENTS) {
      setActionError("Enter a valid positive payment amount.");
      return;
    }

    const isCashPayment = !features.stage17NonCashEnabled || paymentMethod === "CASH";

    if (isCashPayment && cashTendered.trim() !== "") {
      if (tenderedCents === null || tenderedCents < paymentCents) {
        setActionError("Cash tendered cannot be less than payment amount.");
        return;
      }
    }

    if (!isCashPayment && externalReference.trim().length < 3) {
      setActionError(
        "Bank slip or transfer reference (at least 3 characters) is required for non-cash payments."
      );
      return;
    }

    if (features.stage17BusinessDatesEnabled) {
      const dateErr = validateBusinessDateClient({
        dateEntryMode: paymentDateEntryMode,
        businessDate: actualPaymentDate,
        lateEntryReasonCode,
        lateEntryReasonNote,
        isOwner,
        colomboToday: features.colomboToday,
      });
      if (dateErr) {
        setActionError(dateErr);
        return;
      }
    }

    if (mode === "MANUAL") {
      if (manualSelection.entries.length === 0) {
        setActionError("Select at least one invoice to allocate.");
        return;
      }
      if (manualSelection.entries.length > MAX_INVOICES) {
        setActionError(`Maximum ${MAX_INVOICES} distinct invoices allowed.`);
        return;
      }
      for (const entry of manualSelection.entries) {
        const inv = invoices.find((i) => i.invoiceId === entry.invoiceId);
        const bal = inv ? parseLkrCents(inv.balanceDue) : null;
        if (!inv || bal === null || entry.cents > bal) {
          setActionError(
            `Allocated amount exceeds balance due for invoice ${inv?.invoiceNumber ?? entry.invoiceId}.`
          );
          return;
        }
      }
      if (manualSelection.totalCents !== paymentCents) {
        setActionError(
          `Allocated total (${formatLkr(centsToLkr(manualSelection.totalCents))}) must equal payment amount (${formatLkr(centsToLkr(paymentCents))}).`
        );
        return;
      }
    }

    setBusy(true);
    try {
      const payload = {
        customerId,
        allocationMode: mode,
        paymentAmount: centsToLkr(paymentCents),
        cashTendered:
          isCashPayment && tenderedCents !== null ? centsToLkr(tenderedCents) : null,
        manualAllocations:
          mode === "MANUAL"
            ? manualSelection.entries.map((e) => ({
                invoiceId: e.invoiceId,
                amount: e.amount,
              }))
            : undefined,
      };

      const stage17IntentFields = {
        ...(features.stage17NonCashEnabled
          ? {
              paymentMethod,
              ...(paymentMethod !== "CASH"
                ? { externalReference: externalReference.trim() }
                : {}),
            }
          : {}),
        ...(features.stage17BusinessDatesEnabled
          ? {
              paymentDateEntryMode,
              ...(paymentDateEntryMode === "LATE_ENTRY"
                ? {
                    actualPaymentDate,
                    lateEntryReasonCode,
                    ...(lateEntryReasonNote.trim()
                      ? { lateEntryReasonNote: lateEntryReasonNote.trim() }
                      : {}),
                  }
                : {}),
              ...(isCashPayment && paymentDateEntryMode === "LATE_ENTRY"
                ? { designatedReceiverStatus }
                : {}),
            }
          : {}),
      };

      const previewRes = await previewPaymentIntent(payload);
      setPreview(previewRes);

      if (!activeIntent) {
        const created = await createOrRecoverPaymentIntent({
          ...payload,
          ...stage17IntentFields,
          clientIntentKey,
        });
        setActiveIntent(created.intent);
      } else if (activeIntent.status === "DRAFT") {
        const updated = await updatePaymentIntent(activeIntent.id, {
          expectedRevision: activeIntent.revision,
          allocationMode: payload.allocationMode,
          paymentAmount: payload.paymentAmount,
          cashTendered: payload.cashTendered,
          manualAllocations: payload.manualAllocations,
          ...stage17IntentFields,
        });
        setActiveIntent(updated.intent);
        setOtherCashierWarning(updated.otherCashierReadyWarning);
      }
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Failed to prepare payment preview."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmAndSubmit() {
    if (!activeIntent) return;
    setActionError(null);
    setStalePreviewError(null);
    setBusy(true);

    try {
      let readyIntent = activeIntent;
      const isCrossUserOwnerRecovery =
        isOwner &&
        readyIntent.createdByUserId !== user?.id &&
        readyIntent.status === "READY";

      let cashReceiverUserId: string | undefined;
      let receiverConfirmationReason: string | undefined;
      if (isCrossUserOwnerRecovery) {
        if (ownerReceiverChoice === "UNKNOWN") {
          setActionError(
            "Select who physically received the cash before committing another cashier's READY intent."
          );
          setBusy(false);
          return;
        }
        if (ownerRecoveryReason.trim().length < 5) {
          setActionError(
            "Enter an explicit confirmation reason (at least 5 characters) for Owner recovery."
          );
          setBusy(false);
          return;
        }
        cashReceiverUserId =
          ownerReceiverChoice === "OWNER_SELF"
            ? user?.id
            : readyIntent.createdByUserId;
        receiverConfirmationReason = ownerRecoveryReason.trim();
      }

      if (readyIntent.status === "DRAFT") {
        const confirmed = await updatePaymentIntent(readyIntent.id, {
          expectedRevision: readyIntent.revision,
          confirmReady: true,
          acknowledgeConcurrentReadyIntent: ackConcurrentReady,
        });
        readyIntent = confirmed.intent;
        setActiveIntent(readyIntent);
        setOtherCashierWarning(confirmed.otherCashierReadyWarning);
      }

      const submitted = await submitPaymentIntent(readyIntent.id, {
        requestHash: readyIntent.requestHash,
        notes: notes.trim() || null,
        ...(cashReceiverUserId ? { cashReceiverUserId } : {}),
        ...(receiverConfirmationReason ? { receiverConfirmationReason } : {}),
      });
      setActiveIntent(submitted.intent);
      if (submitted.pendingBankVerification || !submitted.receipt) {
        setPendingBankSubmitted(true);
        await loadWorkspace();
      } else {
        onSuccess(submitted.receipt);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === "STALE_PREVIEW") {
        setStalePreviewError(err.message);
        await loadWorkspace();
      } else {
        setActionError(
          err instanceof ApiError
            ? err.message
            : "Network outcome uncertain. Use Check Payment Status before retrying."
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleSupersedeAndReconfirm() {
    if (!activeIntent) return;
    setBusy(true);
    setActionError(null);
    const keyToUse = supersedeKey ?? generateClientUuid();
    setSupersedeKey(keyToUse);
    try {
      const res = await supersedePaymentIntent(activeIntent.id, {
        clientIntentKey: keyToUse,
        allocationMode: activeIntent.allocationMode === "SINGLE" ? "FIFO" : activeIntent.allocationMode,
        confirmReady: true,
      });
      setActiveIntent(res.replacementIntent);
      setStalePreviewError(null);
      setSupersedeKey(null);
      await loadWorkspace();
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : "Failed to supersede stale payment intent."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckStatus(intent: PaymentIntentDto) {
    setCheckingStatus(true);
    setActionError(null);
    try {
      const fresh = await fetchPaymentIntentById(intent.id);
      setActiveIntent(fresh);
      if (fresh.status === "COMMITTED" && fresh.committedBatchId !== null) {
        const res = await submitPaymentIntent(fresh.id, {
          requestHash: fresh.requestHash,
        });
        if (res.receipt) {
          onSuccess(res.receipt);
        } else {
          await loadWorkspace();
        }
      } else {
        await loadWorkspace();
      }
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Failed to check payment status."
      );
    } finally {
      setCheckingStatus(false);
    }
  }

  async function handleCancelIntentSubmit() {
    if (!cancelTarget) return;
    setBusy(true);
    setActionError(null);
    try {
      await cancelPaymentIntent(cancelTarget.id, {
        reason: cancelReason.trim(),
        cashReconciliationDecision:
          cancelTarget.status === "READY" ? cashDecision : undefined,
      });
      if (activeIntent?.id === cancelTarget.id) {
        setActiveIntent(null);
        setPreview(null);
        setClientIntentKey(generateClientUuid());
      }
      setCancelTarget(null);
      setCancelReason("");
      await loadWorkspace();
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Failed to cancel payment intent."
      );
    } finally {
      setBusy(false);
    }
  }

  function handleResumeIntent(intent: PaymentIntentDto) {
    setActiveIntent(intent);
    setClientIntentKey(intent.clientIntentKey);
    setMode(intent.allocationMode === "SINGLE" ? "MANUAL" : intent.allocationMode);
    setPaymentAmount(intent.paymentAmount);
    setCashTendered(intent.cashTendered ?? "");
    const nextManual: Record<number, string> = {};
    for (const a of intent.plannedAllocations) {
      nextManual[a.invoiceId] = a.amount;
    }
    setManualAmounts(nextManual);
    setActionError(null);
    setStalePreviewError(null);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("collectCustomerPaymentBtn")}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-[#092547] px-6 py-4 text-white">
          <div>
            <h2 className="text-lg font-bold tracking-tight">
              {t("collectCustomerPaymentBtn")}
            </h2>
            <p className="text-xs text-slate-300">
              {customer
                ? `${customer.customer.name} (${customer.customer.phone}) · Total Outstanding: ${formatLkr(customer.customer.outstandingBalance)}`
                : "Loading customer details..."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-2 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {loading && (
            <div className="py-8 text-center text-sm text-slate-500">
              Loading customer outstanding invoices and payment recovery state...
            </div>
          )}

          {loadError && (
            <ErrorBanner message={loadError} onRetry={() => void loadWorkspace()} />
          )}

          {!loading && !loadError && (
            <>
              {/* Cross-Cashier Minimal Warning */}
              {otherCashierWarning?.hasOtherCashierReadyIntent && (
                <div
                  role="alert"
                  className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <strong>Concurrent Cashier Notice:</strong> Another cashier has{" "}
                      {otherCashierWarning.count} unsubmitted READY payment intent(s) for this customer. Verify physical cash at counter before confirming.
                    </div>
                    <label className="flex items-center gap-1.5 font-semibold">
                      <input
                        type="checkbox"
                        checked={ackConcurrentReady}
                        onChange={(e) => setAckConcurrentReady(e.target.checked)}
                      />
                      Acknowledge
                    </label>
                  </div>
                </div>
              )}

              {/* Persistent Recovery Section */}
              {(unresolvedIntents.length > 0 || recentCommitted.length > 0) && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#092547]">
                      {t("pendingPaymentRecoveryTitle")}
                    </h3>
                    <span className="text-[11px] text-slate-500">
                      {t("unresolvedPaymentNotice")}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {unresolvedIntents.map((intent) => (
                      <div
                        key={intent.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-mono font-bold text-[#124f8c]">
                            {formatLkr(intent.paymentAmount)}
                          </span>{" "}
                          · <span className="font-semibold">{intent.status}</span> (
                          {intent.allocationMode}, {intent.plannedAllocations.length} inv)
                          {intent.needsOwnerReview && (
                            <span className="ml-2 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
                              {t("requiresOwnerReviewBadge")}
                            </span>
                          )}
                          {intent.isExpired && (
                            <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                              Expired (24h)
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={checkingStatus}
                            onClick={() => void handleCheckStatus(intent)}
                            className="rounded border border-slate-300 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            {t("checkPaymentStatusBtn")}
                          </button>
                          {intent.status === "DRAFT" && !intent.isExpired && (
                            <button
                              type="button"
                              onClick={() => handleResumeIntent(intent)}
                              className="rounded bg-[#124f8c] px-2.5 py-1 font-semibold text-white hover:bg-[#1660aa]"
                            >
                              Resume
                            </button>
                          )}
                          {(intent.status === "DRAFT" ||
                            (intent.status === "READY" && isOwner)) && (
                            <button
                              type="button"
                              onClick={() => setCancelTarget(intent)}
                              className="rounded border border-rose-300 px-2.5 py-1 font-semibold text-rose-700 hover:bg-rose-50"
                            >
                              {intent.status === "READY"
                                ? t("ownerCancelReadyBtn")
                                : t("cancelDraftIntentBtn")}
                            </button>
                          )}
                        </div>
                      </div>
                    ))}

                    {recentCommitted.slice(0, 3).map((rec) => (
                      <div
                        key={rec.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-semibold text-emerald-900">
                            {t("statusCommittedLabel")}:
                          </span>{" "}
                          <span className="font-mono font-bold">
                            {formatLkr(rec.paymentAmount)}
                          </span>{" "}
                          ·{" "}
                          {rec.committedAt
                            ? formatColomboDateTime(rec.committedAt)
                            : ""}
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCheckStatus(rec)}
                          className="rounded bg-emerald-700 px-2.5 py-1 font-semibold text-white hover:bg-emerald-800"
                        >
                          {t("viewPrintReceiptBtn")}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Cancellation Dialog */}
              {cancelTarget && (
                <div className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-xs">
                  <h4 className="font-bold text-rose-900">
                    Cancel {cancelTarget.status} Intent ({formatLkr(cancelTarget.paymentAmount)})
                  </h4>
                  {cancelTarget.status === "READY" && (
                    <div className="mt-2">
                      <label className="block font-semibold text-rose-900">
                        Physical Cash Reconciliation Decision
                      </label>
                      <select
                        value={cashDecision}
                        onChange={(e) =>
                          setCashDecision(e.target.value as CashReconciliationDecision)
                        }
                        className="mt-1 rounded-lg border border-rose-300 bg-white px-3 py-1.5"
                      >
                        <option value="NOT_COLLECTED">{t("cashNotCollectedOption")}</option>
                        <option value="RETURNED_TO_CUSTOMER">
                          {t("cashReturnedToCustomerOption")}
                        </option>
                      </select>
                    </div>
                  )}
                  <div className="mt-2">
                    <label className="block font-semibold text-rose-900">
                      {t("cancellationReasonLabel")} (min 5 chars)
                    </label>
                    <input
                      type="text"
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-rose-300 bg-white px-3 py-1.5"
                    />
                  </div>
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      disabled={busy || cancelReason.trim().length < 5}
                      onClick={() => void handleCancelIntentSubmit()}
                      className="rounded-lg bg-rose-700 px-3 py-1.5 font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                    >
                      Confirm Cancellation
                    </button>
                    <button
                      type="button"
                      onClick={() => setCancelTarget(null)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700"
                    >
                      Keep Intent
                    </button>
                  </div>
                </div>
              )}

              {/* Stale Preview Supersede Banner */}
              {stalePreviewError && activeIntent && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
                  <p className="font-bold">{t("stalePreviewWarning")}</p>
                  <p className="mt-1">{stalePreviewError}</p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSupersedeAndReconfirm()}
                    className="mt-2 rounded-lg bg-[#f58220] px-3 py-1.5 font-semibold text-white hover:bg-[#e07212]"
                  >
                    {t("supersedeReconfirmBtn")}
                  </button>
                </div>
              )}

              {actionError && <ErrorBanner message={actionError} />}

              {/* Mode Selector & Amounts */}
              <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 p-4 md:grid-cols-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Allocation Mode
                  </label>
                  <div className="mt-1.5 flex gap-2">
                    <button
                      type="button"
                      disabled={isLockedReady}
                      onClick={() => {
                        setMode("MANUAL");
                        setPreview(null);
                      }}
                      className={`flex-1 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
                        mode === "MANUAL"
                          ? "border-[#124f8c] bg-[#124f8c] text-white"
                          : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      {t("manualAllocationLabel")}
                    </button>
                    <button
                      type="button"
                      disabled={isLockedReady}
                      onClick={() => {
                        setMode("FIFO");
                        setPreview(null);
                      }}
                      className={`flex-1 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
                        mode === "FIFO"
                          ? "border-[#124f8c] bg-[#124f8c] text-white"
                          : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      {t("fifoAllocationLabel")}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    {t("paymentAmountLabel")}
                  </label>
                  <div className="mt-1.5 flex gap-1.5">
                    <input
                      type="text"
                      disabled={isLockedReady}
                      value={paymentAmount}
                      onChange={(e) => {
                        setPaymentAmount(e.target.value);
                        setPreview(null);
                      }}
                      placeholder="0.00"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-right font-mono text-sm tabular-nums"
                    />
                    {mode === "MANUAL" && !isLockedReady && (
                      <button
                        type="button"
                        onClick={handleSyncPaymentFromManual}
                        title="Match allocated total"
                        className="rounded-lg border border-slate-300 px-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        Sum
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    {t("cashTenderedLabel")}
                  </label>
                  <input
                    type="text"
                    disabled={isLockedReady}
                    value={cashTendered}
                    onChange={(e) => setCashTendered(e.target.value)}
                    placeholder="Optional"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-right font-mono text-sm tabular-nums"
                  />
                </div>

                <div className="text-right">
                  <div className="text-xs font-semibold text-slate-500">
                    {t("changeReturnedLabel")}
                  </div>
                  <div
                    className={`mt-2 font-mono text-lg font-bold tabular-nums ${
                      changeCents !== null && changeCents < 0n
                        ? "text-rose-600"
                        : "text-[#092547]"
                    }`}
                  >
                    {changeCents !== null ? formatLkr(centsToLkr(changeCents)) : "—"}
                  </div>
                </div>
              </div>

              {pendingBankSubmitted && (
                <div
                  role="status"
                  className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
                >
                  <p className="font-extrabold">{t("pendingBankSubmittedTitle")}</p>
                  <p className="mt-1 text-xs">{t("pendingBankSubmittedBody")}</p>
                </div>
              )}

              {features.stage17NonCashEnabled && (
                <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="multi-payment-method"
                      className="mb-1 block text-xs font-bold text-slate-700"
                    >
                      {t("paymentMethodLabel")}
                    </label>
                    <select
                      id="multi-payment-method"
                      disabled={isLockedReady}
                      value={paymentMethod}
                      onChange={(e) => {
                        setPaymentMethod(e.target.value as Stage17PaymentMethod);
                        setPreview(null);
                      }}
                      className="form-control text-sm font-semibold"
                    >
                      {STAGE17_PAYMENT_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {m === "CASH"
                            ? t("paymentMethodCash")
                            : m === "BANK_DEPOSIT"
                              ? t("paymentMethodBankDeposit")
                              : t("paymentMethodBankTransfer")}
                        </option>
                      ))}
                    </select>
                  </div>

                  {paymentMethod !== "CASH" && (
                    <div>
                      <label
                        htmlFor="multi-payment-reference"
                        className="mb-1 block text-xs font-bold text-slate-700"
                      >
                        {t("externalReferenceLabel")} *
                      </label>
                      <input
                        id="multi-payment-reference"
                        type="text"
                        disabled={isLockedReady}
                        maxLength={120}
                        value={externalReference}
                        onChange={(e) => setExternalReference(e.target.value)}
                        placeholder={t("externalReferencePlaceholder")}
                        className="form-control text-sm font-semibold"
                      />
                    </div>
                  )}

                  {paymentMethod !== "CASH" && !isOwner && (
                    <div className="sm:col-span-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                      <span className="mr-2 inline-block rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-extrabold uppercase text-amber-900">
                        {t("pendingBankVerificationBadge")}
                      </span>
                      {t("pendingBankVerificationNotice")}
                    </div>
                  )}
                </div>
              )}

              {features.stage17BusinessDatesEnabled && (
                <div className="space-y-3">
                  <BusinessDateSelector
                    label={t("actualPaymentDateLabel")}
                    mode={paymentDateEntryMode}
                    onChangeMode={setPaymentDateEntryMode}
                    businessDate={actualPaymentDate}
                    onChangeBusinessDate={setActualPaymentDate}
                    reasonCode={lateEntryReasonCode}
                    onChangeReasonCode={setLateEntryReasonCode}
                    reasonNote={lateEntryReasonNote}
                    onChangeReasonNote={setLateEntryReasonNote}
                    colomboToday={features.colomboToday}
                    isOwner={isOwner}
                    disabled={isLockedReady}
                  />

                  {(!features.stage17NonCashEnabled || paymentMethod === "CASH") &&
                    paymentDateEntryMode === "LATE_ENTRY" && (
                      <label className="block rounded-xl border border-slate-200 bg-slate-50 p-3">
                        <span className="form-label">{t("cashCustodyLabel")}</span>
                        <select
                          name="multiCashCustodyStatus"
                          disabled={isLockedReady}
                          value={designatedReceiverStatus}
                          onChange={(e) =>
                            setDesignatedReceiverStatus(
                              e.target.value as CashCustodyStatus
                            )
                          }
                          className="form-control mt-1 text-sm font-semibold"
                        >
                          <option value="ACTOR_SELF">{t("custodyActorSelf")}</option>
                          <option value="PENDING_OWNER_CUSTODY_VERIFICATION">
                            {t("custodyPendingOwnerVerification")}
                          </option>
                          <option value="UNKNOWN_HISTORICAL">
                            {t("custodyUnknownHistorical")}
                          </option>
                        </select>
                        <span className="mt-1 block text-[11px] text-slate-500">
                          {t("historicalCashCustodyHint")}
                        </span>
                      </label>
                    )}
                </div>
              )}

              {/* Manual Invoice Table or FIFO Preview */}
              {mode === "MANUAL" ? (
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-100 text-slate-600">
                      <tr>
                        <th className="px-3 py-2 text-left">Select</th>
                        <th className="px-3 py-2 text-left">Invoice #</th>
                        <th className="px-3 py-2 text-left">Issued</th>
                        <th className="px-3 py-2 text-right">Balance Due</th>
                        <th className="px-3 py-2 text-right">Allocate (LKR)</th>
                        <th className="px-3 py-2 text-right">Resulting Balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {invoices.map((inv) => {
                        const rawVal = manualAmounts[inv.invoiceId] ?? "";
                        const isSelected = manualAmounts[inv.invoiceId] !== undefined;
                        const balCents = parseLkrCents(inv.balanceDue) ?? 0n;
                        const allocCents = parseLkrCents(rawVal) ?? 0n;
                        const resCents = balCents - allocCents;
                        return (
                          <tr key={inv.invoiceId} className="hover:bg-slate-50">
                            <td className="px-3 py-2">
                              <input
                                type="checkbox"
                                disabled={isLockedReady}
                                checked={isSelected}
                                onChange={() => handleToggleManualInvoice(inv)}
                              />
                            </td>
                            <td className="px-3 py-2 font-mono font-semibold text-[#124f8c]">
                              {inv.invoiceNumber}
                            </td>
                            <td className="px-3 py-2 text-slate-600">
                              {formatColomboDateTime(inv.issuedAt)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {formatLkr(inv.balanceDue)}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <input
                                type="text"
                                disabled={isLockedReady}
                                value={rawVal}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setManualAmounts((prev) => {
                                    const next = { ...prev };
                                    if (val === "") delete next[inv.invoiceId];
                                    else next[inv.invoiceId] = val;
                                    return next;
                                  });
                                  setPreview(null);
                                }}
                                placeholder="0.00"
                                className="w-28 rounded border border-slate-300 px-2 py-1 text-right font-mono tabular-nums"
                              />
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                              {formatLkr(centsToLkr(resCents < 0n ? 0n : resCents))}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
                  <p className="font-semibold text-[#092547]">
                    {t("fifoAllocationLabel")}
                  </p>
                  <p className="mt-1">
                    Oldest eligible invoices (issued date ascending) across all customer invoices will be allocated automatically by the server. Click{" "}
                    <strong>{t("reviewPaymentBtn")}</strong> to preview exact server allocations.
                  </p>
                </div>
              )}

              {/* Server-Authoritative Preview Summary */}
              {preview && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-xs">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-bold text-emerald-950">
                      Authoritative Allocation Preview ({preview.invoices.length} invoice(s))
                    </span>
                    <span className="font-mono font-bold text-emerald-900">
                      {formatLkr(preview.paymentAmount)}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {preview.invoices.map((row) => (
                      <div key={row.invoiceId} className="flex justify-between font-mono">
                        <span>{row.invoiceNumber}</span>
                        <span>
                          {formatLkr(row.allocatedAmount)} (Remaining:{" "}
                          {formatLkr(row.remainingBalanceAfter)})
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {isOwner &&
                activeIntent?.status === "READY" &&
                activeIntent.createdByUserId !== user?.id && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs space-y-2">
                    <p className="font-bold text-amber-950">
                      Owner Recovery — Explicit Physical Cash Receiver Confirmation
                    </p>
                    <p className="text-amber-900">
                      This READY intent was created by another cashier. Confirm who physically received the cash before committing.
                    </p>
                    <div className="space-y-1">
                      <label className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="ownerReceiverChoice"
                          checked={ownerReceiverChoice === "ORIGINAL_CASHIER"}
                          onChange={() => setOwnerReceiverChoice("ORIGINAL_CASHIER")}
                        />
                        <span>Original Cashier physically received the cash</span>
                      </label>
                      <label className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="ownerReceiverChoice"
                          checked={ownerReceiverChoice === "OWNER_SELF"}
                          onChange={() => setOwnerReceiverChoice("OWNER_SELF")}
                        />
                        <span>Owner directly received the physical cash</span>
                      </label>
                      <label className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="ownerReceiverChoice"
                          checked={ownerReceiverChoice === "UNKNOWN"}
                          onChange={() => setOwnerReceiverChoice("UNKNOWN")}
                        />
                        <span>Unknown / Unverified (keep unresolved)</span>
                      </label>
                    </div>
                    <div>
                      <label className="block font-semibold text-amber-950">
                        Confirmation Reason (required, min 5 chars)
                      </label>
                      <input
                        type="text"
                        value={ownerRecoveryReason}
                        onChange={(e) => setOwnerRecoveryReason(e.target.value)}
                        placeholder="e.g. Confirmed with cashier drawer count"
                        className="mt-1 w-full rounded border border-amber-300 bg-white px-2 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                )}

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4">
          <div className="text-xs text-slate-600">
            {mode === "MANUAL" && (
              <>
                {t("totalAllocatedLabel")}:{" "}
                <strong className="font-mono tabular-nums">
                  {formatLkr(centsToLkr(manualSelection.totalCents))}
                </strong>{" "}
                ({manualSelection.entries.length}/{MAX_INVOICES} invoices)
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Close
            </button>

            {!isLockedReady && (
              <button
                type="button"
                disabled={busy || loading}
                onClick={() => void handleReviewPayment()}
                className="rounded-lg bg-[#124f8c] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1660aa] disabled:opacity-50"
              >
                {t("reviewPaymentBtn")}
              </button>
            )}

            {activeIntent && (
              <button
                type="button"
                disabled={busy || loading || (!preview && activeIntent.status === "DRAFT")}
                onClick={() => void handleConfirmAndSubmit()}
                className="rounded-lg bg-[#f58220] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#e07212] disabled:opacity-50"
              >
                {busy ? "Processing..." : t("confirmAndSubmitPaymentBtn")}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
