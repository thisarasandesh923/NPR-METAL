
import { useEffect, useState, type FormEvent } from "react";
import {
  createOrRecoverPaymentIntent,
  fetchInvoiceDetail,
  fetchPaymentIntentById,
  fetchRecentCommittedPaymentIntents,
  fetchUnresolvedPaymentIntents,
  submitPaymentIntent,
  updatePaymentIntent,
} from "../../../api/billing.ts";
import { ApiError } from "../../../api/client.ts";
import { BusinessDateSelector } from "../../../components/ui/BusinessDateSelector.tsx";
import { Icon } from "../../../components/ui/Icon.tsx";
import { useAuth } from "../../../context/AuthContext.tsx";
import { useLanguage } from "../../../i18n/LanguageContext.tsx";
import type { InvoiceDetail } from "../../../types/billing.ts";
import { formatLkr } from "../../../utils/formatters.ts";
import {
  STAGE17_PAYMENT_METHODS,
  validateBusinessDateClient,
  type CashCustodyStatus,
  type DateEntryMode,
  type LateEntryReasonCode,
  type Stage17PaymentMethod,
} from "../../../utils/stage17.ts";
import {
  clearPendingPayment,
  loadPendingPayment,
  savePendingPayment,
} from "../paymentRecovery.ts";

interface RecordPaymentModalProps {
  invoice: InvoiceDetail;
  onClose: () => void;
  onSuccess: (
    updatedInvoice: InvoiceDetail,
    receiptNumber: string
  ) => void;
  onRefreshInvoice?: () => Promise<void>;
}

const MAX_CASH_CENTS = 999_999_999_999n;

function generateUuid(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }

  return `pay-${Date.now()}-${Math.random()
    .toString(16)
    .slice(2, 14)}`;
}

// Convert LKR values to integer cents.
// This avoids floating-point errors in cash calculations.
function parseLkrCents(value: string): bigint | null {
  const trimmed = value.trim();

  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);

  if (!match) {
    return null;
  }

  const whole = BigInt(match[1]);
  const fraction = BigInt(
    (match[2] ?? "").padEnd(2, "0")
  );

  return whole * 100n + fraction;
}

export function RecordPaymentModal({
  invoice,
  onClose,
  onSuccess,
  onRefreshInvoice,
}: RecordPaymentModalProps) {
  const { t } = useLanguage();
  const { user, features } = useAuth();
  const isOwner = user?.role === "OWNER";
  const recoveryUserId = user?.id ?? "local-user";

  const [pendingRecovery, setPendingRecovery] = useState(() =>
    loadPendingPayment(recoveryUserId, invoice.id)
  );

  const [amount, setAmount] = useState(
    () => pendingRecovery?.amount ?? invoice.balanceDue
  );

  const [cashTendered, setCashTendered] = useState(
    () => pendingRecovery?.cashTendered ?? invoice.balanceDue
  );

  const [notes, setNotes] = useState(() => pendingRecovery?.notes ?? "");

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

  const [idempotencyKey, setIdempotencyKey] = useState(
    () => pendingRecovery?.idempotencyKey ?? generateUuid()
  );
  const [activeIntentId, setActiveIntentId] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(
    pendingRecovery
      ? "A previous payment attempt had an uncertain network outcome. Retry with the saved idempotency key or refresh/discard before entering a new amount."
      : null
  );
  const [isConflict, setIsConflict] = useState(false);
  const [isUncertainNetwork, setIsUncertainNetwork] = useState(
    () => Boolean(pendingRecovery)
  );

  useEffect(() => {
    const recovered = loadPendingPayment(recoveryUserId, invoice.id);
    if (recovered) {
      setPendingRecovery(recovered);
      setAmount(recovered.amount);
      setCashTendered(recovered.cashTendered);
      setNotes(recovered.notes);
      setIdempotencyKey(recovered.idempotencyKey);
      setIsUncertainNetwork(true);
      setError(
        "A previous payment attempt had an uncertain network outcome. Retry with the saved idempotency key or refresh/discard before entering a new amount."
      );
    }

    // Server-side durable discovery across browser closure / device switch
    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetchUnresolvedPaymentIntents(
          invoice.customerId,
          controller.signal
        );
        const match = res.intents.find(
          (it) =>
            it.allocationMode === "SINGLE" &&
            it.plannedAllocations.some((a) => a.invoiceId === invoice.id)
        );
        if (match && !recovered) {
          setActiveIntentId(match.id);
          setIdempotencyKey(match.clientIntentKey);
          setAmount(match.paymentAmount);
          if (match.cashTendered !== null) {
            setCashTendered(match.cashTendered);
          }
          setIsUncertainNetwork(true);
          setError(
            "The previous payment attempt has not yet been confirmed. Check its status before recording another payment."
          );
        }
      } catch {
        // Ignore discovery failure if offline or mocked
      }
    })();

    return () => controller.abort();
  }, [recoveryUserId, invoice.id, invoice.customerId]);

  // Payment amount changes reset the default cash tendered.
  const handleAmountChange = (val: string) => {
    setAmount(val);
    setCashTendered(val);
    setIdempotencyKey(generateUuid());
    setError(null);
  };

  // Cash tendered can be changed independently.
  const handleCashTenderedChange = (val: string) => {
    setCashTendered(val);
    setIdempotencyKey(generateUuid());
    setError(null);
  };

  // Calculate the change for display.
  const paymentCents = parseLkrCents(amount);
  const tenderedCents = parseLkrCents(cashTendered);
  const balanceCents = parseLkrCents(invoice.balanceDue);

  const canCalculateChange =
    paymentCents !== null &&
    tenderedCents !== null &&
    paymentCents > 0n &&
    paymentCents <= MAX_CASH_CENTS &&
    tenderedCents <= MAX_CASH_CENTS &&
    tenderedCents >= paymentCents &&
    balanceCents !== null &&
    paymentCents <= balanceCents;

  const changeCents = canCalculateChange
    ? tenderedCents! - paymentCents!
    : null;

  // Record the payment with cash details.
  const handleSubmit = async (
    e: FormEvent<HTMLFormElement>
  ) => {
    e.preventDefault();

    if (submitting) {
      return;
    }

    const trimmedAmount = amount.trim();
    const trimmedCash = cashTendered.trim();

    const enteredPaymentCents = parseLkrCents(trimmedAmount);
    const enteredCashCents = parseLkrCents(trimmedCash);
    const remainingCents = parseLkrCents(invoice.balanceDue);

    // Validate the actual payment amount.
    if (
      enteredPaymentCents === null ||
      enteredPaymentCents <= 0n ||
      enteredPaymentCents > MAX_CASH_CENTS
    ) {
      setError(
        "Enter a valid positive payment amount in LKR (up to 2 decimals)."
      );
      return;
    }

    // Prevent recording more than the outstanding balance.
    if (
      remainingCents === null ||
      enteredPaymentCents > remainingCents
    ) {
      setError(
        "Payment amount cannot exceed the remaining invoice balance."
      );
      return;
    }

    const isCashPayment = !features.stage17NonCashEnabled || paymentMethod === "CASH";

    // Validate the physical cash received for CASH payments, or reference for non-cash.
    if (isCashPayment) {
      if (
        enteredCashCents === null ||
        enteredCashCents > MAX_CASH_CENTS
      ) {
        setError(
          "Enter a valid Cash Tendered amount in LKR (up to 2 decimals)."
        );
        return;
      }

      if (enteredCashCents < enteredPaymentCents) {
        setError(
          "Cash Tendered cannot be less than the Payment Amount."
        );
        return;
      }
    } else if (externalReference.trim().length < 3) {
      setError(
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
        setError(dateErr);
        return;
      }
    }

    setSubmitting(true);
    setError(null);
    setIsConflict(false);
    setIsUncertainNetwork(false);

    savePendingPayment({
      userId: recoveryUserId,
      invoiceId: invoice.id,
      idempotencyKey,
      amount: trimmedAmount,
      cashTendered: trimmedCash,
      notes: notes.trim(),
      state: "in_flight",
      updatedAt: new Date().toISOString(),
    });

    try {
      let intent = activeIntentId
        ? await fetchPaymentIntentById(activeIntentId)
        : (
            await createOrRecoverPaymentIntent({
              clientIntentKey: idempotencyKey,
              customerId: invoice.customerId,
              allocationMode: "SINGLE",
              paymentAmount: trimmedAmount,
              cashTendered: isCashPayment ? trimmedCash : null,
              singleInvoiceId: invoice.id,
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
            })
          ).intent;

      setActiveIntentId(intent.id);

      if (intent.status === "DRAFT") {
        const updated = await updatePaymentIntent(intent.id, {
          expectedRevision: intent.revision,
          confirmReady: true,
        });
        intent = updated.intent;
      }

      const result = await submitPaymentIntent(intent.id, {
        requestHash: intent.requestHash,
        notes: notes.trim() || null,
      });

      clearPendingPayment(recoveryUserId, invoice.id);
      setPendingRecovery(null);
      if (result.pendingBankVerification || !result.receipt) {
        setPendingBankSubmitted(true);
        if (onRefreshInvoice) {
          await onRefreshInvoice().catch(() => undefined);
        }
        return;
      }
      const receiptNum =
        result.receipt.allocations[0]?.receiptNumber ??
        result.receipt.collectionNumber;

      let updatedInvoice = invoice;
      try {
        updatedInvoice = await fetchInvoiceDetail(invoice.id);
      } catch {
        // Keep optimistic fallback if detail endpoint is unavailable in isolated tests
      }

      onSuccess(updatedInvoice, receiptNum);
    } catch (err) {
      const isUncertain =
        !(err instanceof ApiError) ||
        err.status === 0 ||
        err.code === "NETWORK_ERROR" ||
        err.status >= 500;

      if (isUncertain) {
        const uncertainRec = {
          userId: recoveryUserId,
          invoiceId: invoice.id,
          idempotencyKey,
          amount: trimmedAmount,
          cashTendered: trimmedCash,
          notes: notes.trim(),
          state: "uncertain" as const,
          updatedAt: new Date().toISOString(),
        };
        savePendingPayment(uncertainRec);
        setPendingRecovery(uncertainRec);
        setIsUncertainNetwork(true);
        setError(
          "Connection lost, timed out, or server error before confirmation. Check Server Status or retry using the same idempotency key so this payment will not be recorded twice."
        );
      } else {
        if (err.code === "IDEMPOTENCY_CONFLICT") {
          setIsUncertainNetwork(true);
        } else {
          clearPendingPayment(recoveryUserId, invoice.id);
          setPendingRecovery(null);
        }
        setError(err.message);
        setIsConflict(err.status === 409);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckServerStatus = async () => {
    setCheckingStatus(true);
    setError(null);
    try {
      // Check both active/unresolved and recent committed intents by clientIntentKey
      if (activeIntentId) {
        const intent = await fetchPaymentIntentById(activeIntentId);
        if (intent.status === "COMMITTED") {
          const submitted = await submitPaymentIntent(intent.id, {
            requestHash: intent.requestHash,
          });
          clearPendingPayment(recoveryUserId, invoice.id);
          setPendingRecovery(null);
          setIsUncertainNetwork(false);
          if (submitted.pendingBankVerification || !submitted.receipt) {
            setPendingBankSubmitted(true);
            return;
          }
          let updatedInvoice = invoice;
          try {
            updatedInvoice = await fetchInvoiceDetail(invoice.id);
          } catch {
            // Fallback
          }
          onSuccess(
            updatedInvoice,
            submitted.receipt.allocations[0]?.receiptNumber ??
              submitted.receipt.collectionNumber
          );
          return;
        }
      }

      const [unresolvedRes, recentCommitted] = await Promise.all([
        fetchUnresolvedPaymentIntents(invoice.customerId),
        fetchRecentCommittedPaymentIntents(invoice.customerId),
      ]);

      const committedMatch = recentCommitted.find(
        (it) => it.clientIntentKey === idempotencyKey
      );
      if (committedMatch) {
        const submitted = await submitPaymentIntent(committedMatch.id, {
          requestHash: committedMatch.requestHash,
        });
        clearPendingPayment(recoveryUserId, invoice.id);
        setPendingRecovery(null);
        setIsUncertainNetwork(false);
        if (submitted.pendingBankVerification || !submitted.receipt) {
          setPendingBankSubmitted(true);
          return;
        }
        let updatedInvoice = invoice;
        try {
          updatedInvoice = await fetchInvoiceDetail(invoice.id);
        } catch {
          // Fallback
        }
        onSuccess(
          updatedInvoice,
          submitted.receipt.allocations[0]?.receiptNumber ??
            submitted.receipt.collectionNumber
        );
        return;
      }

      const unresolvedMatch = unresolvedRes.intents.find(
        (it) => it.clientIntentKey === idempotencyKey
      );
      if (unresolvedMatch) {
        setActiveIntentId(unresolvedMatch.id);
      }

      const verifiedRec = pendingRecovery
        ? {
            ...pendingRecovery,
            state: "uncertain" as const,
            updatedAt: new Date().toISOString(),
          }
        : null;
      if (verifiedRec) {
        savePendingPayment(verifiedRec);
        setPendingRecovery(verifiedRec);
      }
      setError(
        "No committed payment found yet — the previous request may still be processing. Retry Safe Verification with the same idempotency key rather than creating a new payment."
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to verify payment status with server. Do not re-enter cash manually; retry Check Server Status."
      );
    } finally {
      setCheckingStatus(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-payment-title"
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#071b35]/60 p-4 backdrop-blur-sm"
    >
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">

        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.06em] text-[#f58220]">
              {t("recordCashPaymentTitle")}
            </p>

            <h2
              id="record-payment-title"
              className="mt-1 text-lg font-extrabold text-[#092547]"
            >
              {t("recordPaymentSubtitle")} ·{" "}
              {invoice.invoiceNumber}
            </h2>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close payment modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>

        {/* Invoice Information */}
        <div className="mt-4 rounded-xl bg-[#f8fafc] p-3.5 text-xs">
          <div className="flex justify-between gap-3">
            <span className="text-slate-500">
              {t("customer")}:
            </span>

            <strong className="text-right text-[#092547]">
              {invoice.customerName}
            </strong>
          </div>

          <div className="mt-2 flex justify-between gap-3">
            <span className="text-slate-500">
              {t("balanceDue")}:
            </span>

            <strong className="text-sm text-[#e77418]">
              {formatLkr(invoice.balanceDue)}
            </strong>
          </div>
        </div>

        {/* Error Message */}
        {error && (
          <div
            role="alert"
            className="mt-4 space-y-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700"
          >
            <p>{error}</p>
            {isConflict && onRefreshInvoice && (
              <button
                type="button"
                disabled={refreshing}
                onClick={async () => {
                  setRefreshing(true);
                  try {
                    await onRefreshInvoice();
                    setError(null);
                    setIsConflict(false);
                  } finally {
                    setRefreshing(false);
                  }
                }}
                className="rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-bold text-rose-800 hover:bg-rose-100"
              >
                {refreshing ? "Refreshing..." : "Refresh Invoice Balance"}
              </button>
            )}
            {(isUncertainNetwork || Boolean(pendingRecovery)) && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <p className="text-[11px] font-medium text-rose-600">
                  Idempotency Key preserved: {idempotencyKey.slice(0, 12)}…
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={checkingStatus || submitting}
                    onClick={() => void handleCheckServerStatus()}
                    className="rounded border border-[#124f8c] bg-white px-2.5 py-0.5 text-[10px] font-bold text-[#124f8c] hover:bg-blue-50 disabled:opacity-50"
                  >
                    {checkingStatus
                      ? "Checking Server..."
                      : "Check Server Status"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {pendingBankSubmitted ? (
          <div className="mt-4 space-y-4">
            <div
              role="status"
              className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
            >
              <p className="font-extrabold">{t("pendingBankSubmittedTitle")}</p>
              <p className="mt-1 text-xs">{t("pendingBankSubmittedBody")}</p>
              <div className="mt-3 space-y-1 text-xs font-semibold">
                <p>
                  {t("paymentMethodLabel")}: {paymentMethod}
                </p>
                <p>
                  {t("externalReferenceLabel")}: {externalReference.trim()}
                </p>
                <p>
                  {t("paymentAmountLkr")}: {formatLkr(amount)}
                </p>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-[#092547] px-4 py-2 text-sm font-bold text-white hover:bg-[#124f8c]"
              >
                {t("close")}
              </button>
            </div>
          </div>
        ) : (
        <form
          onSubmit={handleSubmit}
          className="mt-4 space-y-4"
        >
          {/* Actual Payment Amount */}
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label
                htmlFor="payment-amount-input"
                className="text-xs font-bold uppercase tracking-[0.06em] text-slate-600"
              >
                {t("paymentAmountLkr")} *
              </label>

              <button
                type="button"
                disabled={submitting || Boolean(pendingRecovery)}
                onClick={() =>
                  handleAmountChange(invoice.balanceDue)
                }
                className="text-xs font-bold text-[#124f8c] hover:underline disabled:opacity-50"
              >
                {t("payFullBalanceBtn")}
              </button>
            </div>

            <input
              id="payment-amount-input"
              type="text"
              inputMode="decimal"
              disabled={submitting || Boolean(pendingRecovery)}
              value={amount}
              onChange={(e) =>
                handleAmountChange(e.target.value)
              }
              className="form-control text-base font-extrabold"
              placeholder="0.00"
              required
            />

            <p className="mt-1 text-xs text-slate-500">
              Amount recorded against the invoice.
              {paymentCents !== null &&
                balanceCents !== null &&
                paymentCents > 0n &&
                paymentCents <= balanceCents && (
                  <span className="ml-1.5 font-bold text-[#092547]">
                    Predicted remaining:{" "}
                    {formatLkr(
                      `${((balanceCents - paymentCents) / 100n).toString()}.${String(
                        (balanceCents - paymentCents) % 100n
                      ).padStart(2, "0")}`
                    )}
                  </span>
                )}
            </p>
          </div>

          {features.stage17NonCashEnabled && (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="single-payment-method"
                  className="mb-1.5 block text-xs font-bold uppercase tracking-[0.06em] text-slate-600"
                >
                  {t("paymentMethodLabel")}
                </label>
                <select
                  id="single-payment-method"
                  disabled={submitting}
                  value={paymentMethod}
                  onChange={(e) =>
                    setPaymentMethod(e.target.value as Stage17PaymentMethod)
                  }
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
                <>
                  <div>
                    <label
                      htmlFor="single-payment-reference"
                      className="mb-1.5 block text-xs font-bold uppercase tracking-[0.06em] text-slate-600"
                    >
                      {t("externalReferenceLabel")} *
                    </label>
                    <input
                      id="single-payment-reference"
                      type="text"
                      disabled={submitting}
                      maxLength={120}
                      value={externalReference}
                      onChange={(e) => setExternalReference(e.target.value)}
                      placeholder={t("externalReferencePlaceholder")}
                      className="form-control text-sm font-semibold"
                      required
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      {t("externalReferenceRequiredHint")}
                    </p>
                  </div>
                  {!isOwner && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900">
                      <span className="mr-2 inline-block rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-extrabold uppercase text-amber-900">
                        {t("pendingBankVerificationBadge")}
                      </span>
                      {t("pendingBankVerificationNotice")}
                    </div>
                  )}
                </>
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
                disabled={submitting}
              />

              {(!features.stage17NonCashEnabled || paymentMethod === "CASH") &&
                paymentDateEntryMode === "LATE_ENTRY" && (
                  <label className="block rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <span className="form-label">{t("cashCustodyLabel")}</span>
                    <select
                      name="singleCashCustodyStatus"
                      disabled={submitting}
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

          {/* Cash Tendered Input (only for CASH) */}
          {(!features.stage17NonCashEnabled || paymentMethod === "CASH") && (
          <>
          <div>
            <label
              htmlFor="cash-tendered-input"
              className="mb-1.5 block text-xs font-bold uppercase tracking-[0.06em] text-slate-600"
            >
              Cash Tendered (Rs.) *
            </label>

            <input
              id="cash-tendered-input"
              type="text"
              inputMode="decimal"
              disabled={submitting}
              value={cashTendered}
              onChange={(e) =>
                handleCashTenderedChange(e.target.value)
              }
              className="form-control text-base font-extrabold"
              placeholder="0.00"
              required
            />

            <p className="mt-1 text-xs text-slate-500">
              Total cash physically received from the customer.
            </p>
          </div>

          {/* Change Returned Preview */}
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-emerald-200 bg-emerald-50 p-4"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-extrabold text-emerald-800">
                  Change Returned
                </p>

                <p className="mt-1 text-xs text-emerald-700">
                  Cash Tendered − Payment Amount
                </p>
              </div>

              <strong className="text-xl font-extrabold text-emerald-700">
                {changeCents === null
                  ? "—"
                  : formatLkr(Number(changeCents) / 100)}
              </strong>
            </div>
          </div>
          </>
          )}

          {/* Optional Notes */}
          <div>
            <label
              htmlFor="payment-notes-input"
              className="mb-1.5 block text-xs font-bold uppercase tracking-[0.06em] text-slate-600"
            >
              {t("receiptNumberOptional")}
            </label>

            <input
              id="payment-notes-input"
              type="text"
              maxLength={500}
              disabled={submitting}
              value={notes}
              onChange={(e) => {
                setNotes(e.target.value);
                setIdempotencyKey(generateUuid());
                setError(null);
              }}
              className="form-control"
              placeholder="e.g. Receipt #12345"
            />
          </div>

          {/* Action Buttons */}
          <div className="flex gap-3 pt-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="flex-1 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-600 hover:bg-slate-50"
            >
              {t("cancel")}
            </button>

            <button
              type="submit"
              disabled={submitting}
              className="flex-1 rounded-xl bg-[#f58220] px-4 py-3 text-sm font-bold text-white shadow-sm hover:bg-[#e77418] disabled:opacity-60"
            >
              {submitting
                ? t("saving")
                : t("confirmPaymentBtn")}
            </button>
          </div>
        </form>
        )}
      </div>
    </div>
  );
}
