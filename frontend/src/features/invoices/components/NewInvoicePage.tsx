import { BusinessDateSelector } from "../../../components/ui/BusinessDateSelector.tsx";
import { Icon } from "../../../components/ui/Icon.tsx";
import { useLanguage } from "../../../i18n/LanguageContext.tsx";
import { useInvoiceForm } from "../hooks/useInvoiceForm.ts";
import { CustomerDetailsSection } from "./CustomerDetailsSection.tsx";
import { InvoiceDetailPage } from "./InvoiceDetailPage.tsx";
import { InvoiceSummaryCard } from "./InvoiceSummaryCard.tsx";
import { MaterialItemsSection } from "./MaterialItemsSection.tsx";
import { PaymentDetailsSection } from "./PaymentDetailsSection.tsx";
import { TransportDetailsSection } from "./TransportDetailsSection.tsx";

interface NewInvoicePageProps {
  onCancel: () => void;
  replacesInvoiceId?: number;
}

export function NewInvoicePage({ onCancel, replacesInvoiceId }: NewInvoicePageProps) {
  const { t } = useLanguage();
  const {
    materials,
    materialsLoading,
    materialsError,
    reloadMaterials,
    selectedCustomer,
    customerDraft,
    handleSelectCustomer,
    handleChangeCustomerDraft,
    items,
    updateMaterial,
    updateVehicleCategory,
    updateQuantity,
    addItem,
    removeItem,
    withTransport,
    transportFee,
    handleToggleTransport,
    handleChangeTransportFee,
    cashReceived,
    handleChangeCashReceived,
    remarks,
    handleChangeRemarks,
    features,
    saleDateEntryMode,
    setSaleDateEntryMode,
    actualSaleDate,
    setActualSaleDate,
    saleLateEntryReasonCode,
    setSaleLateEntryReasonCode,
    saleLateEntryReasonNote,
    setSaleLateEntryReasonNote,
    initialPaymentMethod,
    setInitialPaymentMethod,
    initialPaymentReference,
    setInitialPaymentReference,
    initialPaymentDateEntryMode,
    setInitialPaymentDateEntryMode,
    initialPaymentDate,
    setInitialPaymentDate,
    initialPaymentLateReasonCode,
    setInitialPaymentLateReasonCode,
    initialPaymentLateReasonNote,
    setInitialPaymentLateReasonNote,
    designatedReceiverStatus,
    setDesignatedReceiverStatus,
    pendingBankIntentId,
    totals,
    isSubmitting,
    submitError,
    persistedInvoice,
    saveInvoice,
    resetForNewInvoice,
    unconfiguredWarning,
    canSubmit,
    isOwner,
    currentUserId,
    unresolvedIntents,
    recentCommittedIntents,
    discoveryLoading,
    discoveryError,
    reloadDiscovery,
    activeIntent,
    inspectedReadyIntent,
    ownerReceiverChoice,
    setOwnerReceiverChoice,
    ownerRecoveryReason,
    setOwnerRecoveryReason,
    cancelReason,
    setCancelReason,
    cancelCashDecision,
    setCancelCashDecision,
    actionBusy,
    actionError,
    stalePriceDetected,
    resumeDraftIntent,
    inspectIntentStatus,
    confirmReadySubmit,
    cancelTargetIntent,
    openCommittedInvoice,
    closeReadyInspector,
  } = useInvoiceForm({ replacesInvoiceId });

  if (persistedInvoice) {
    return (
      <div>
        <div className="no-print mx-auto max-w-[1250px] px-4 pt-6 md:px-8 lg:px-10">
          <div
            role="status"
            className="flex flex-col gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 sm:flex-row sm:items-center"
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
              <Icon name="check" className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-extrabold text-emerald-900">
                {t("invoiceSavedSuccess")} ({persistedInvoice.invoiceNumber})
              </p>
              <p className="text-xs text-emerald-700">
                {t("invoiceSavedSuccessSubtitle")}
              </p>
            </div>
          </div>
          {pendingBankIntentId && (
            <div
              role="status"
              className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
            >
              <p className="font-extrabold">{t("pendingBankSubmittedTitle")}</p>
              <p className="mt-1 text-xs">{t("pendingBankSubmittedBody")}</p>
            </div>
          )}
        </div>

        <InvoiceDetailPage
          initialInvoice={persistedInvoice}
          onBack={onCancel}
          onCreateAnother={resetForNewInvoice}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1500px] p-4 md:p-8 lg:p-10">
      {replacesInvoiceId !== undefined && (
        <div
          role="status"
          className="mb-5 flex items-center gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs font-bold text-amber-900"
        >
          <span>
            {t("replacementForInvoiceBanner")}: #{replacesInvoiceId}
          </span>
        </div>
      )}
      <section className="mb-7 flex flex-col justify-between gap-5 xl:flex-row xl:items-end">
        <div>
          <p className="mb-2 text-sm font-bold text-[#f58220]">
            {t("salesInvoice")}
          </p>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#092547] md:text-[32px]">
            {t("newSalesInvoiceTitle")}
          </h1>
          <p className="mt-2 text-sm text-slate-500">
            {t("newSalesInvoiceSubtitle")}
          </p>
        </div>
        <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 shadow-sm">
          <Icon name="lock" className="h-4 w-4 text-[#124f8c]" />
          <span>{t("summarySubtitle")}</span>
        </div>
      </section>

      {materialsError && (
        <div
          role="alert"
          className="mb-6 flex flex-col justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-semibold text-rose-800 sm:flex-row sm:items-center"
        >
          <span>{materialsError}</span>
          <button
            type="button"
            onClick={() => {
              void reloadMaterials();
            }}
            className="self-start rounded-lg bg-rose-700 px-3 py-1.5 font-bold text-white"
          >
            Retry
          </button>
        </div>
      )}

      {!materialsLoading && !materialsError && materials.length === 0 && (
        <div
          role="status"
          className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm font-semibold text-amber-900"
        >
          No active materials are currently configured in the database catalogue. Invoices cannot be issued until materials (3/4&quot;, Dust, 6×9, ABC) and active selling prices are configured.
        </div>
      )}

      {submitError && (
        <div
          role="alert"
          className="mb-6 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-700"
        >
          {submitError}
        </div>
      )}

      {/* Cross-Device Invoice Recovery & Recent Invoices */}
      <section
        aria-label={t("pendingInvoiceRecoveryTitle")}
        className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {t("pendingInvoiceRecoveryTitle")}
            </h2>
            <p className="text-xs text-slate-500">
              {t("unresolvedInvoiceNotice")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void reloadDiscovery()}
            disabled={discoveryLoading || actionBusy}
            className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            {discoveryLoading ? "Loading..." : "Refresh"}
          </button>
        </div>

        {activeIntent && (
          <div className="mb-3 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800">
            Resuming Draft Intent #{activeIntent.id} (rev {activeIntent.revision}) — saving updates this existing intent without creating a duplicate.
          </div>
        )}

        {actionError && (
          <div
            role="alert"
            className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700"
          >
            {actionError}
          </div>
        )}

        {discoveryLoading && (
          <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs text-slate-600">
            Loading pending and recent invoices...
          </div>
        )}

        {!discoveryLoading && discoveryError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-semibold text-amber-900"
          >
            <span>{discoveryError}</span>
            <button
              type="button"
              onClick={() => void reloadDiscovery()}
              disabled={actionBusy}
              className="rounded-lg border border-amber-400 bg-white px-3 py-1 text-xs font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
            >
              Retry
            </button>
          </div>
        )}

        {!discoveryLoading && !discoveryError && (
          <div className="space-y-4">
            {unresolvedIntents.length === 0 ? (
              <p className="text-xs text-slate-500">{t("noUnresolvedInvoices")}</p>
            ) : (
              <div className="space-y-2">
                {unresolvedIntents.map((intent) => {
                  const isExpired =
                    Boolean(intent.expiresAt) &&
                    new Date(intent.expiresAt as string).getTime() <= Date.now();
                  return (
                    <div
                      key={intent.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3"
                    >
                      <div className="space-y-0.5 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900">
                            Intent #{intent.id}
                          </span>
                          <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-bold text-slate-800">
                            {intent.status}
                          </span>
                          {intent.grandTotal != null && (
                            <span className="font-semibold text-slate-700">
                              Rs. {Number(intent.grandTotal).toLocaleString("en-LK", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </span>
                          )}
                        </div>
                        {intent.status === "DRAFT" && isExpired && (
                          <p className="font-semibold text-amber-700">
                            {t("expiredDraftNotice")}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {intent.status === "DRAFT" && !isExpired && (
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void resumeDraftIntent(intent)}
                            className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                          >
                            {t("resumeDraftInvoiceBtn")}
                          </button>
                        )}
                        {intent.status === "DRAFT" && (
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() =>
                              void cancelTargetIntent(
                                intent,
                                cancelReason.trim() || "Cancelled draft from recovery panel",
                              )
                            }
                            className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                          >
                            Cancel Draft
                          </button>
                        )}
                        {intent.status !== "DRAFT" && (
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void inspectIntentStatus(intent)}
                            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                          >
                            {t("checkInvoiceStatusBtn")}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {inspectedReadyIntent && (
              <div
                aria-label={t("readyInvoiceConfirmTitle")}
                className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 text-xs text-slate-800"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-indigo-950">
                    {t("readyInvoiceConfirmTitle")} — Intent #{inspectedReadyIntent.id}
                  </h3>
                  <button
                    type="button"
                    onClick={closeReadyInspector}
                    disabled={actionBusy}
                    className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                  >
                    Close
                  </button>
                </div>

                <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <span className="font-semibold">Status:</span>{" "}
                    {inspectedReadyIntent.status}
                  </div>
                  <div>
                    <span className="font-semibold">Grand Total:</span>{" "}
                    Rs.{" "}
                    {Number(inspectedReadyIntent.grandTotal ?? 0).toLocaleString(
                      "en-LK",
                      {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      },
                    )}
                  </div>
                  <div>
                    <span className="font-semibold">Initial Payment:</span>{" "}
                    Rs.{" "}
                    {Number(
                      inspectedReadyIntent.initialPaymentAmount ?? 0,
                    ).toLocaleString("en-LK", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </div>
                  <div>
                    <span className="font-semibold">Original Cashier ID:</span>{" "}
                    {inspectedReadyIntent.createdByUserId ?? "Unknown"}
                  </div>
                </div>

                {stalePriceDetected && (
                  <div
                    role="alert"
                    className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-2.5 font-semibold text-amber-900"
                  >
                    Material price changed before issuance (STALE_PRICE). Material prices were refreshed; review updated prices and create a new invoice rather than silently altering committed terms.
                  </div>
                )}

                {inspectedReadyIntent.status === "READY" && (
                  <div className="space-y-3">
                    {isOwner &&
                      inspectedReadyIntent.createdByUserId !== currentUserId && (
                        <div className="space-y-2 rounded-lg border border-indigo-200 bg-white p-3">
                          <p className="font-bold text-slate-900">
                            Cross-User Cash Receiver Confirmation (Owner Recovery)
                          </p>
                          <div className="flex flex-col gap-1.5">
                            <label className="flex items-center gap-2">
                              <input
                                type="radio"
                                name="ownerReceiverChoice"
                                value="ORIGINAL_CASHIER"
                                checked={
                                  ownerReceiverChoice === "ORIGINAL_CASHIER"
                                }
                                onChange={() =>
                                  setOwnerReceiverChoice("ORIGINAL_CASHIER")
                                }
                              />
                              <span>
                                Original Cashier collected cash (
                                {inspectedReadyIntent.createdByUserId})
                              </span>
                            </label>
                            <label className="flex items-center gap-2">
                              <input
                                type="radio"
                                name="ownerReceiverChoice"
                                value="OWNER_SELF"
                                checked={ownerReceiverChoice === "OWNER_SELF"}
                                onChange={() =>
                                  setOwnerReceiverChoice("OWNER_SELF")
                                }
                              />
                              <span>Owner collected cash personally</span>
                            </label>
                          </div>
                          <div>
                            <label className="mb-1 block font-semibold text-slate-700">
                              Recovery Reason (minimum 5 characters)
                            </label>
                            <input
                              type="text"
                              value={ownerRecoveryReason}
                              onChange={(e) =>
                                setOwnerRecoveryReason(e.target.value)
                              }
                              placeholder="Explain why owner is recovering this invoice..."
                              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                            />
                          </div>
                        </div>
                      )}

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void confirmReadySubmit()}
                        className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                      >
                        {t("confirmAndIssueInvoiceBtn")}
                      </button>
                    </div>

                    {isOwner && (
                      <div className="mt-2 space-y-2 rounded-lg border border-rose-200 bg-white p-3">
                        <p className="font-bold text-rose-800">
                          Owner Cancel READY Intent
                        </p>
                        {Number(
                          inspectedReadyIntent.initialPaymentAmount ?? 0,
                        ) > 0 && (
                          <div className="flex flex-wrap gap-3">
                            <label className="flex items-center gap-1.5">
                              <input
                                type="radio"
                                name="cancelCashDecision"
                                value="NOT_COLLECTED"
                                checked={
                                  cancelCashDecision === "NOT_COLLECTED"
                                }
                                onChange={() =>
                                  setCancelCashDecision("NOT_COLLECTED")
                                }
                              />
                              <span>Cash NOT collected</span>
                            </label>
                            <label className="flex items-center gap-1.5">
                              <input
                                type="radio"
                                name="cancelCashDecision"
                                value="RETURNED_TO_CUSTOMER"
                                checked={
                                  cancelCashDecision === "RETURNED_TO_CUSTOMER"
                                }
                                onChange={() =>
                                  setCancelCashDecision("RETURNED_TO_CUSTOMER")
                                }
                              />
                              <span>Cash RETURNED to customer</span>
                            </label>
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={cancelReason}
                            onChange={(e) => setCancelReason(e.target.value)}
                            placeholder="Cancellation reason (min 5 chars)..."
                            className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                          />
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() =>
                              void cancelTargetIntent(
                                inspectedReadyIntent,
                                cancelReason,
                                Number(
                                  inspectedReadyIntent.initialPaymentAmount ??
                                    0,
                                ) > 0
                                  ? cancelCashDecision
                                  : "NOT_COLLECTED",
                              )
                            }
                            className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-50"
                          >
                            Cancel READY Intent
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {recentCommittedIntents.length > 0 && (
              <div className="border-t border-slate-200 pt-3">
                <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-600">
                  {t("recentCommittedInvoicesTitle")}
                </h3>
                <div className="space-y-2">
                  {recentCommittedIntents.map((intent) => (
                    <div
                      key={intent.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-bold text-slate-900">
                          Intent #{intent.id}
                        </span>
                        {intent.committedInvoiceId && (
                          <span className="ml-2 font-semibold text-emerald-800">
                            Invoice ID #{intent.committedInvoiceId}
                          </span>
                        )}
                      </div>
                      {intent.committedInvoiceId && (
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() =>
                            void openCommittedInvoice(
                              intent.committedInvoiceId as number,
                            )
                          }
                          className="rounded-lg bg-emerald-700 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          {t("viewPrintInvoiceBtn")}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      <div className="space-y-6">
        {features.stage17BusinessDatesEnabled && (
          <BusinessDateSelector
            label={t("actualSaleDateLabel")}
            mode={saleDateEntryMode}
            onChangeMode={setSaleDateEntryMode}
            businessDate={actualSaleDate}
            onChangeBusinessDate={setActualSaleDate}
            reasonCode={saleLateEntryReasonCode}
            onChangeReasonCode={setSaleLateEntryReasonCode}
            reasonNote={saleLateEntryReasonNote}
            onChangeReasonNote={setSaleLateEntryReasonNote}
            colomboToday={features.colomboToday}
            isOwner={isOwner}
            disabled={isSubmitting}
          />
        )}

        <CustomerDetailsSection
          selectedCustomer={selectedCustomer}
          customerDraft={customerDraft}
          onSelectCustomer={handleSelectCustomer}
          onChangeDraft={handleChangeCustomerDraft}
          disabled={isSubmitting}
        />

        <MaterialItemsSection
          materials={materials}
          items={items}
          unconfiguredWarning={unconfiguredWarning}
          onUpdateMaterial={updateMaterial}
          onUpdateVehicleCategory={updateVehicleCategory}
          onUpdateQuantity={updateQuantity}
          onAddItem={addItem}
          onRemoveItem={removeItem}
          disabled={isSubmitting || materialsLoading}
        />

        <div className="grid gap-6 xl:grid-cols-[1.25fr_.75fr]">
          <div className="space-y-6">
            <TransportDetailsSection
              withTransport={withTransport}
              transportFee={transportFee}
              onToggleTransport={handleToggleTransport}
              onChangeTransportFee={handleChangeTransportFee}
              disabled={isSubmitting}
            />

            <PaymentDetailsSection
              cashReceived={cashReceived}
              onChangeCashReceived={handleChangeCashReceived}
              paymentStatus={totals.paymentStatus}
              balance={totals.balance}
              paidAmount={totals.paidAmount}
              grandTotal={totals.grandTotal}
              isOverpayment={totals.isOverpayment}
              overpaymentAmount={totals.overpaymentAmount}
              disabled={isSubmitting}
              stage17BusinessDatesEnabled={features.stage17BusinessDatesEnabled}
              stage17NonCashEnabled={features.stage17NonCashEnabled}
              isOwner={isOwner}
              colomboToday={features.colomboToday}
              actualSaleDate={
                saleDateEntryMode === "SAME_DAY"
                  ? features.colomboToday
                  : actualSaleDate
              }
              paymentMethod={initialPaymentMethod}
              onChangePaymentMethod={setInitialPaymentMethod}
              externalReference={initialPaymentReference}
              onChangeExternalReference={setInitialPaymentReference}
              paymentDateEntryMode={initialPaymentDateEntryMode}
              onChangePaymentDateEntryMode={setInitialPaymentDateEntryMode}
              actualPaymentDate={initialPaymentDate}
              onChangeActualPaymentDate={setInitialPaymentDate}
              paymentLateReasonCode={initialPaymentLateReasonCode}
              onChangePaymentLateReasonCode={setInitialPaymentLateReasonCode}
              paymentLateReasonNote={initialPaymentLateReasonNote}
              onChangePaymentLateReasonNote={setInitialPaymentLateReasonNote}
              designatedReceiverStatus={designatedReceiverStatus}
              onChangeDesignatedReceiverStatus={setDesignatedReceiverStatus}
            />

            <section className="invoice-panel">
              <div className="invoice-panel-heading">
                <span className="invoice-step">05</span>
                <div>
                  <h2>{t("stepRemarks")}</h2>
                  <p>{t("stepRemarksSubtitle")}</p>
                </div>
              </div>
              <div className="p-5 md:p-6">
                <label className="block">
                  <span className="form-label">
                    {t("invoiceRemarksLabel")}{" "}
                    <span className="font-normal text-slate-400">
                      (Optional / විකල්ප)
                    </span>
                  </span>
                  <textarea
                    name="invoiceRemarks"
                    rows={3}
                    maxLength={1000}
                    disabled={isSubmitting}
                    className="form-control resize-y"
                    value={remarks}
                    onChange={(event) => handleChangeRemarks(event.target.value)}
                    placeholder={t("invoiceRemarksPlaceholder")}
                  />
                </label>
              </div>
            </section>
          </div>

          <InvoiceSummaryCard
            subtotal={totals.subtotal}
            withTransport={withTransport}
            transportFee={withTransport ? Number(transportFee) || 0 : 0}
            grandTotal={totals.grandTotal}
            paidAmount={totals.paidAmount}
            balance={totals.balance}
            isSubmitting={isSubmitting}
            canSubmit={canSubmit}
            onSaveInvoice={() => {
              void saveInvoice();
            }}
            onCancel={onCancel}
          />
        </div>
      </div>
    </div>
  );
}
