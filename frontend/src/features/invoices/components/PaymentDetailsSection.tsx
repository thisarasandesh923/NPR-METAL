
import { useLanguage } from "../../../i18n/LanguageContext.tsx";
import { formatLkr } from "../../../utils/formatters.ts";
import { BusinessDateSelector } from "../../../components/ui/BusinessDateSelector.tsx";
import {
  STAGE17_PAYMENT_METHODS,
  type CashCustodyStatus,
  type DateEntryMode,
  type LateEntryReasonCode,
  type Stage17PaymentMethod,
} from "../../../utils/stage17.ts";
import type { PaymentStatus } from "../../../types/invoice.ts";

interface PaymentDetailsSectionProps {
  cashReceived: string;
  onChangeCashReceived: (amount: string) => void;
  paymentStatus: PaymentStatus;
  balance: number;
  paidAmount: number;
  grandTotal: number;
  isOverpayment: boolean;
  overpaymentAmount: number;
  disabled?: boolean;
  stage17BusinessDatesEnabled?: boolean;
  stage17NonCashEnabled?: boolean;
  isOwner?: boolean;
  colomboToday?: string;
  actualSaleDate?: string;
  paymentMethod?: Stage17PaymentMethod;
  onChangePaymentMethod?: (method: Stage17PaymentMethod) => void;
  externalReference?: string;
  onChangeExternalReference?: (ref: string) => void;
  paymentDateEntryMode?: DateEntryMode;
  onChangePaymentDateEntryMode?: (mode: DateEntryMode) => void;
  actualPaymentDate?: string;
  onChangeActualPaymentDate?: (date: string) => void;
  paymentLateReasonCode?: LateEntryReasonCode | "";
  onChangePaymentLateReasonCode?: (code: LateEntryReasonCode | "") => void;
  paymentLateReasonNote?: string;
  onChangePaymentLateReasonNote?: (note: string) => void;
  designatedReceiverStatus?: CashCustodyStatus;
  onChangeDesignatedReceiverStatus?: (status: CashCustodyStatus) => void;
}

export function PaymentDetailsSection({
  cashReceived,
  onChangeCashReceived,
  balance,
  paidAmount,
  grandTotal,
  isOverpayment,
  overpaymentAmount,
  disabled = false,
  stage17BusinessDatesEnabled = false,
  stage17NonCashEnabled = false,
  isOwner = false,
  colomboToday = "",
  actualSaleDate,
  paymentMethod = "CASH",
  onChangePaymentMethod,
  externalReference = "",
  onChangeExternalReference,
  paymentDateEntryMode = "SAME_DAY",
  onChangePaymentDateEntryMode,
  actualPaymentDate = "",
  onChangeActualPaymentDate,
  paymentLateReasonCode = "",
  onChangePaymentLateReasonCode,
  paymentLateReasonNote = "",
  onChangePaymentLateReasonNote,
  designatedReceiverStatus = "ACTOR_SELF",
  onChangeDesignatedReceiverStatus,
}: PaymentDetailsSectionProps) {
  const { t } = useLanguage();

  const getStatusLabel = (): string => {
    if (balance === 0 && grandTotal > 0) {
      return t("statusPaid");
    }

    if (paidAmount === 0) {
      return t("statusUnpaid");
    }

    return t("statusPartiallyPaid");
  };

  return (
    <section className="invoice-panel">
      <div className="invoice-panel-heading flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <span className="invoice-step">04</span>
          <div>
            <h2>{t("stepPayment")}</h2>
            <p>{t("stepPaymentSubtitle")}</p>
          </div>
        </div>

        {!disabled && (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => onChangeCashReceived("0.00")}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
            >
              {t("creditInvoiceShortcut")}
            </button>

            <button
              type="button"
              onClick={() =>
                onChangeCashReceived(grandTotal.toFixed(2))
              }
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-[#124f8c] hover:bg-slate-50"
            >
              {t("fullPaymentShortcut")}
            </button>
          </div>
        )}
      </div>

      <div className="grid gap-5 p-5 md:grid-cols-2 md:p-6">
        <label>
          <span className="form-label">
            {t("initialCashReceived")}
          </span>

          <div className="relative">
            <input
              name="initialCashTendered"
              disabled={disabled}
              className="form-control pl-12 text-base font-extrabold"
              type="text"
              inputMode="decimal"
              value={cashReceived}
              onChange={(event) =>
                onChangeCashReceived(event.target.value)
              }
              placeholder="0.00"
            />

            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
              Rs.
            </span>
          </div>
        </label>

        {stage17NonCashEnabled && paidAmount > 0 && onChangePaymentMethod && (
          <div className="space-y-3 md:col-span-2">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="form-label">{t("paymentMethodLabel")}</span>
                <select
                  name="initialPaymentMethod"
                  disabled={disabled}
                  value={paymentMethod}
                  onChange={(e) =>
                    onChangePaymentMethod(e.target.value as Stage17PaymentMethod)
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
              </label>

              {paymentMethod !== "CASH" && onChangeExternalReference && (
                <label className="block">
                  <span className="form-label">{t("externalReferenceLabel")}</span>
                  <input
                    name="initialPaymentReference"
                    type="text"
                    disabled={disabled}
                    maxLength={120}
                    value={externalReference}
                    onChange={(e) => onChangeExternalReference(e.target.value)}
                    placeholder={t("externalReferencePlaceholder")}
                    className="form-control text-sm font-semibold"
                  />
                  <span className="mt-1 block text-[11px] text-slate-500">
                    {t("externalReferenceRequiredHint")}
                  </span>
                </label>
              )}
            </div>

            {paymentMethod !== "CASH" && !isOwner && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-900">
                <span className="mr-2 inline-block rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-extrabold uppercase text-amber-900">
                  {t("pendingBankVerificationBadge")}
                </span>
                {t("pendingBankVerificationNotice")}
              </div>
            )}
          </div>
        )}

        {stage17BusinessDatesEnabled &&
          paidAmount > 0 &&
          onChangePaymentDateEntryMode &&
          onChangeActualPaymentDate &&
          onChangePaymentLateReasonCode &&
          onChangePaymentLateReasonNote && (
            <div className="md:col-span-2 space-y-3">
              <BusinessDateSelector
                label={t("actualPaymentDateLabel")}
                mode={paymentDateEntryMode}
                onChangeMode={onChangePaymentDateEntryMode}
                businessDate={actualPaymentDate}
                onChangeBusinessDate={onChangeActualPaymentDate}
                reasonCode={paymentLateReasonCode}
                onChangeReasonCode={onChangePaymentLateReasonCode}
                reasonNote={paymentLateReasonNote}
                onChangeReasonNote={onChangePaymentLateReasonNote}
                colomboToday={colomboToday}
                isOwner={isOwner}
                disabled={disabled}
                minAllowedDate={actualSaleDate ?? null}
              />

              {paymentMethod === "CASH" &&
                paymentDateEntryMode === "LATE_ENTRY" &&
                onChangeDesignatedReceiverStatus && (
                  <label className="block rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <span className="form-label">{t("cashCustodyLabel")}</span>
                    <select
                      name="initialCashCustodyStatus"
                      disabled={disabled}
                      value={designatedReceiverStatus}
                      onChange={(e) =>
                        onChangeDesignatedReceiverStatus(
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

        <div>
          <span className="form-label">{t("status")}</span>

          <div
            className={`payment-state ${
              balance === 0 && grandTotal > 0
                ? "payment-state-paid"
                : paidAmount === 0
                  ? "payment-state-unpaid"
                  : "payment-state-partial"
            }`}
          >
            <span />
            {getStatusLabel()}
          </div>
        </div>
      </div>

      <div className="mx-5 mb-5 rounded-xl border border-slate-200 bg-slate-50 p-4 md:mx-6 md:mb-6">
        <div className="flex justify-between gap-4 text-sm">
          <span>Payment Recorded</span>
          <strong>{formatLkr(paidAmount)}</strong>
        </div>

        <div className="mt-2 flex justify-between gap-4 text-sm">
          <span>Balance Due</span>
          <strong>{formatLkr(balance)}</strong>
        </div>

        {isOverpayment && (
          <div
            role="status"
            aria-live="polite"
            className="mt-4 flex items-center justify-between gap-4 border-t border-emerald-200 pt-4 text-emerald-700"
          >
            <strong>Change Returned</strong>
            <strong className="text-lg">
              {formatLkr(overpaymentAmount)}
            </strong>
          </div>
        )}
      </div>
    </section>
  );
}
