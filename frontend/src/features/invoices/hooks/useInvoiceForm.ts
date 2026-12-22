import { useCallback, useEffect, useRef, useState } from "react";
import {
  cancelInvoiceIntent,
  createOrRecoverInvoiceIntent,
  fetchCustomerDetail,
  fetchInvoiceDetail,
  fetchInvoiceIntentById,
  fetchMaterials,
  fetchRecentCommittedInvoiceIntents,
  fetchUnresolvedInvoiceIntents,
  submitInvoiceIntent,
  updateInvoiceIntent,
} from "../../../api/billing.ts";
import { ApiError } from "../../../api/client.ts";
import { useAuth } from "../../../context/AuthContext.tsx";
import type {
  CashReconciliationDecision,
  CustomerRecord,
  InvoiceDetail,
  InvoiceIssuanceIntentDto,
  MaterialCatalogItem,
  VehicleCategory,
} from "../../../types/billing.ts";
import {
  centsToNumber,
  computeExactLineTotalCents,
  determinePaymentStatus,
  formatCentsAsDecimalStr,
  parseExactDecimalScaled,
} from "../../../utils/invoiceCalculator.ts";
import type { InvoiceTotals } from "../../../types/invoice.ts";
import {
  validateBusinessDateClient,
  type CashCustodyStatus,
  type DateEntryMode,
  type LateEntryReasonCode,
  type Stage17PaymentMethod,
} from "../../../utils/stage17.ts";
import type { CustomerDraft } from "../components/CustomerDetailsSection.tsx";
import type { InvoiceLineDraft } from "../components/MaterialItemsSection.tsx";

function generateUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `inv-${Date.now()}-${Math.random().toString(16).slice(2, 14)}`;
}

export function getMaterialVehiclePrice(
  mat: MaterialCatalogItem | undefined,
  category: VehicleCategory
): string | null {
  if (!mat) return null;
  if ((mat.pricingType ?? "VARIABLE") === "FIXED") {
    return category === "TRACTOR"
      ? (mat.tractorPricePerLoad ?? mat.vehiclePrices?.TRACTOR?.pricePerLoad ?? null)
      : (mat.tipperPricePerLoad ?? mat.vehiclePrices?.TIPPER?.pricePerLoad ?? null);
  }
  if (category === "TRACTOR") {
    return mat.tractorPricePerFt3 ?? mat.vehiclePrices?.TRACTOR?.pricePerFt3 ?? null;
  }
  return mat.tipperPricePerFt3 ?? mat.vehiclePrices?.TIPPER?.pricePerFt3 ?? null;
}

export function isFixedLoadMaterial(mat: MaterialCatalogItem | undefined): boolean {
  return (mat?.pricingType ?? "VARIABLE") === "FIXED";
}

export function useInvoiceForm(options?: { replacesInvoiceId?: number }) {
  const { user, features } = useAuth();
  const isOwner = user?.role === "OWNER";
  const replacesInvoiceId = options?.replacesInvoiceId;

  const [materials, setMaterials] = useState<MaterialCatalogItem[]>([]);
  const [materialsLoading, setMaterialsLoading] = useState(true);
  const [materialsError, setMaterialsError] = useState<string | null>(null);

  const [unresolvedIntents, setUnresolvedIntents] = useState<InvoiceIssuanceIntentDto[]>([]);
  const [recentCommittedIntents, setRecentCommittedIntents] = useState<InvoiceIssuanceIntentDto[]>([]);
  const [discoveryLoading, setDiscoveryLoading] = useState(true);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);

  const [activeIntent, setActiveIntent] = useState<InvoiceIssuanceIntentDto | null>(null);
  const [inspectedReadyIntent, setInspectedReadyIntent] = useState<InvoiceIssuanceIntentDto | null>(null);
  const [ownerReceiverChoice, setOwnerReceiverChoice] = useState<"UNKNOWN" | "ORIGINAL_CASHIER" | "OWNER_SELF">("UNKNOWN");
  const [ownerRecoveryReason, setOwnerRecoveryReason] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [cancelCashDecision, setCancelCashDecision] = useState<CashReconciliationDecision>("NOT_COLLECTED");
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [stalePriceDetected, setStalePriceDetected] = useState(false);

  const [selectedCustomer, setSelectedCustomer] =
    useState<CustomerRecord | null>(null);
  const [customerDraft, setCustomerDraft] = useState<CustomerDraft>({
    name: "",
    phone: "",
    location: "",
  });

  const [items, setItems] = useState<InvoiceLineDraft[]>([]);
  const [withTransport, setWithTransport] = useState(false);
  const [transportFee, setTransportFee] = useState("0.00");
  const [cashReceived, setCashReceived] = useState("0.00");
  const [remarks, setRemarks] = useState("");

  // Stage 17C: Business dates, non-cash bank verification & historical cash custody
  const [saleDateEntryMode, setSaleDateEntryMode] = useState<DateEntryMode>("SAME_DAY");
  const [actualSaleDate, setActualSaleDate] = useState<string>(features.colomboToday);
  const [saleLateEntryReasonCode, setSaleLateEntryReasonCode] = useState<LateEntryReasonCode | "">("");
  const [saleLateEntryReasonNote, setSaleLateEntryReasonNote] = useState("");

  const [initialPaymentMethod, setInitialPaymentMethod] = useState<Stage17PaymentMethod>("CASH");
  const [initialPaymentReference, setInitialPaymentReference] = useState("");
  const [initialPaymentDateEntryMode, setInitialPaymentDateEntryMode] = useState<DateEntryMode>("SAME_DAY");
  const [initialPaymentDate, setInitialPaymentDate] = useState<string>(features.colomboToday);
  const [initialPaymentLateReasonCode, setInitialPaymentLateReasonCode] = useState<LateEntryReasonCode | "">("");
  const [initialPaymentLateReasonNote, setInitialPaymentLateReasonNote] = useState("");
  const [designatedReceiverStatus, setDesignatedReceiverStatus] = useState<CashCustodyStatus>("ACTOR_SELF");
  const [pendingBankIntentId, setPendingBankIntentId] = useState<string | null>(null);

  const ACTIVE_INTENT_STORAGE_KEY = "npr.activeInvoiceClientIntentKey";
  const [idempotencyKey, setIdempotencyKey] = useState(() => {
    try {
      const saved = window.sessionStorage.getItem(ACTIVE_INTENT_STORAGE_KEY);
      if (saved && saved.trim().length >= 16) {
        return saved.trim();
      }
    } catch {
      // Ignore storage access errors in non-browser/restricted contexts
    }
    const fresh = generateUuid();
    try {
      window.sessionStorage.setItem(ACTIVE_INTENT_STORAGE_KEY, fresh);
    } catch {
      // Ignore
    }
    return fresh;
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const actionInFlightRef = useRef(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [persistedInvoice, setPersistedInvoice] =
    useState<InvoiceDetail | null>(null);

  const loadMaterials = useCallback(async () => {
    setMaterialsLoading(true);
    setMaterialsError(null);
    try {
      const list = await fetchMaterials();
      setMaterials(list);
      if (list.length > 0) {
        const defaultQty = isFixedLoadMaterial(list[0]) ? "1.00" : "1.000";
        setItems((prev) =>
          prev.length > 0
            ? prev
            : [
                {
                  rowKey: 1,
                  materialId: list[0].id,
                  vehicleCategory: "TRACTOR",
                  quantity: defaultQty,
                },
              ]
        );
      }
    } catch (err) {
      setMaterialsError(
        err instanceof ApiError
          ? err.message
          : "Failed to load active materials catalogue."
      );
    } finally {
      setMaterialsLoading(false);
    }
  }, []);

  const loadDiscovery = useCallback(async () => {
    setDiscoveryLoading(true);
    setDiscoveryError(null);
    try {
      const [unresolved, recent] = await Promise.all([
        fetchUnresolvedInvoiceIntents(),
        fetchRecentCommittedInvoiceIntents(),
      ]);
      setUnresolvedIntents(Array.isArray(unresolved) ? unresolved : []);
      setRecentCommittedIntents(Array.isArray(recent) ? recent : []);
    } catch (err) {
      setDiscoveryError(
        err instanceof ApiError
          ? err.message
          : "Failed to check unresolved or recent invoices. Please retry before creating a new invoice."
      );
    } finally {
      setDiscoveryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMaterials();
    void loadDiscovery();
  }, [loadMaterials, loadDiscovery]);

  const invalidateIdempotency = () => {
    if (activeIntent && activeIntent.status === "DRAFT") {
      setSubmitError(null);
      return;
    }
    const fresh = generateUuid();
    setIdempotencyKey(fresh);
    try {
      window.sessionStorage.setItem("npr.activeInvoiceClientIntentKey", fresh);
    } catch {
      // Ignore
    }
    setSubmitError(null);
  };

  const handleSelectCustomer = (customer: CustomerRecord | null) => {
    setSelectedCustomer(customer);
    invalidateIdempotency();
  };

  const handleChangeCustomerDraft = (next: CustomerDraft) => {
    setCustomerDraft(next);
    invalidateIdempotency();
  };

  const updateVehicleCategory = (
    rowKey: number,
    nextVehicleCategory: VehicleCategory
  ) => {
    setItems((curr) =>
      curr.map((item) =>
        item.rowKey === rowKey
          ? { ...item, vehicleCategory: nextVehicleCategory }
          : item
      )
    );
    invalidateIdempotency();
  };

  const updateMaterial = (rowKey: number, materialId: number) => {
    const nextMat = materials.find((m) => m.id === materialId);
    const nextIsLoad = isFixedLoadMaterial(nextMat);
    setItems((curr) =>
      curr.map((item) => {
        if (item.rowKey !== rowKey) return item;
        const trimmed = item.quantity.trim();
        let nextQty = item.quantity;
        if (nextIsLoad) {
          const validLoad = parseExactDecimalScaled(trimmed, 2);
          if (trimmed === "1.000" || validLoad === null || validLoad < 1n || validLoad > 10_000n) {
            nextQty = "1.00";
          }
        } else if (trimmed === "1.00") {
          nextQty = "1.000";
        }
        return { ...item, materialId, quantity: nextQty };
      })
    );
    invalidateIdempotency();
  };

  const updateQuantity = (rowKey: number, quantity: string) => {
    setItems((curr) =>
      curr.map((item) =>
        item.rowKey === rowKey ? { ...item, quantity } : item
      )
    );
    invalidateIdempotency();
  };

  const addItem = () => {
    if (materials.length === 0) {
      return;
    }
    const defaultQty = isFixedLoadMaterial(materials[0]) ? "1.00" : "1.000";
    setItems((curr) => [
      ...curr,
      {
        rowKey: Date.now() + Math.floor(Math.random() * 1000),
        materialId: materials[0].id,
        vehicleCategory: "TRACTOR",
        quantity: defaultQty,
      },
    ]);
    invalidateIdempotency();
  };

  const removeItem = (rowKey: number) => {
    setItems((curr) => curr.filter((item) => item.rowKey !== rowKey));
    invalidateIdempotency();
  };

  const handleToggleTransport = (enabled: boolean) => {
    setWithTransport(enabled);
    if (!enabled) {
      setTransportFee("0.00");
    }
    invalidateIdempotency();
  };

  const handleChangeTransportFee = (fee: string) => {
    setTransportFee(fee);
    invalidateIdempotency();
  };

  const handleChangeCashReceived = (amount: string) => {
    setCashReceived(amount);
    invalidateIdempotency();
  };

  const handleChangeRemarks = (text: string) => {
    setRemarks(text);
    invalidateIdempotency();
  };

  const materialsById = new Map(materials.map((m) => [m.id, m]));
  const subtotalCents = items.reduce((sum, line) => {
    const mat = materialsById.get(line.materialId);
    const unitPriceStr = getMaterialVehiclePrice(mat, line.vehicleCategory);
    const scale: 2 | 3 = isFixedLoadMaterial(mat) ? 2 : 3;
    return sum + computeExactLineTotalCents(line.quantity, unitPriceStr, scale);
  }, 0n);

  const transportFeeCents = withTransport
    ? (parseExactDecimalScaled(transportFee, 2) ?? 0n)
    : 0n;
  const grandTotalCents = subtotalCents + (transportFeeCents > 0n ? transportFeeCents : 0n);
  const cashReceivedCents = parseExactDecimalScaled(cashReceived.trim() || "0", 2) ?? 0n;
  const safeCashCents = cashReceivedCents > 0n ? cashReceivedCents : 0n;
  const isOverpayment = safeCashCents > grandTotalCents;
  const overpaymentCents = isOverpayment ? safeCashCents - grandTotalCents : 0n;
  const paidCents = safeCashCents < grandTotalCents ? safeCashCents : grandTotalCents;
  const balanceCents = grandTotalCents > paidCents ? grandTotalCents - paidCents : 0n;

  const totals: InvoiceTotals = {
    subtotal: centsToNumber(subtotalCents),
    grandTotal: centsToNumber(grandTotalCents),
    paidAmount: centsToNumber(paidCents),
    balance: centsToNumber(balanceCents),
    paymentStatus: determinePaymentStatus(
      centsToNumber(paidCents),
      centsToNumber(balanceCents),
      isOverpayment
    ),
    isOverpayment,
    overpaymentAmount: centsToNumber(overpaymentCents),
  };

  const unconfiguredItemIndex = items.findIndex((line) => {
    const mat = materialsById.get(line.materialId);
    const priceStr = getMaterialVehiclePrice(mat, line.vehicleCategory);
    return (
      priceStr === null ||
      priceStr === undefined ||
      priceStr.trim() === "" ||
      !Number.isFinite(Number(priceStr)) ||
      Number(priceStr) <= 0
    );
  });
  const unconfiguredItem =
    unconfiguredItemIndex >= 0 ? items[unconfiguredItemIndex] : undefined;

  const unconfiguredMaterial = unconfiguredItem
    ? materialsById.get(unconfiguredItem.materialId)
    : null;
  const unconfiguredWarning =
    unconfiguredItem && unconfiguredMaterial
      ? `Price for Item #${unconfiguredItemIndex + 1} (${unconfiguredMaterial.name} — ${unconfiguredItem.vehicleCategory}) is unconfigured. Set price before issuing.`
      : null;

  const validateBeforeSave = (): string | null => {
    if (materials.length === 0) {
      return "Active material catalogue is empty.";
    }
    if (!selectedCustomer) {
      if (customerDraft.name.trim().length < 2) {
        return "Customer / Company Name must be at least 2 characters.";
      }
      if (customerDraft.phone.trim().length < 7) {
        return "Phone Number must be at least 7 characters.";
      }
      if (customerDraft.location.trim().length < 2) {
        return "Location / Delivery Address must be at least 2 characters.";
      }
    }
    if (items.length === 0) {
      return "At least one material item is required.";
    }
    for (let i = 0; i < items.length; i += 1) {
      const line = items[i];
      const mat = materialsById.get(line.materialId);
      const q = line.quantity.trim();
      if (isFixedLoadMaterial(mat)) {
        const scaled = parseExactDecimalScaled(q, 2);
        if (scaled === null || scaled < 1n || scaled > 10_000n) {
          return `Item #${i + 1} (${mat?.name ?? "Fixed material"}) load quantity must be between 0.01 and 100.00 (max 2 decimal places).`;
        }
      } else {
        const scaled = parseExactDecimalScaled(q, 3);
        if (scaled === null || scaled <= 0n || scaled > 100_000_000n) {
          return `Item #${i + 1} quantity must be greater than 0 (max 3 decimals).`;
        }
      }
    }
    if (unconfiguredItem) {
      return `Price for Item #${unconfiguredItemIndex + 1} (${unconfiguredMaterial?.name ?? "Material"} — ${unconfiguredItem.vehicleCategory}) is unconfigured. Set price before issuing.`;
    }
    if (withTransport) {
      const tf = transportFee.trim();
      if (!/^\d+(?:\.\d{1,2})?$/.test(tf)) {
        return "Transport fee must be a valid non-negative LKR amount.";
      }
    }
    const payTrimmed = cashReceived.trim() || "0.00";
    if (!/^\d+(?:\.\d{1,2})?$/.test(payTrimmed)) {
      return "Initial payment must be a valid non-negative LKR amount.";
    }
    if (
      !Number.isFinite(Number(payTrimmed)) ||
         Number(payTrimmed) > 9999999999.99
    )
    {
  return "Cash received exceeds the maximum allowed amount.";
      }
    if (features.stage17BusinessDatesEnabled) {
      const saleDateErr = validateBusinessDateClient({
        dateEntryMode: saleDateEntryMode,
        businessDate: actualSaleDate,
        lateEntryReasonCode: saleLateEntryReasonCode,
        lateEntryReasonNote: saleLateEntryReasonNote,
        isOwner,
        colomboToday: features.colomboToday,
      });
      if (saleDateErr) {
        return saleDateErr;
      }
    }
    if (paidCents > 0n) {
      if (features.stage17NonCashEnabled && initialPaymentMethod !== "CASH") {
        if (initialPaymentReference.trim().length < 3) {
          return "Bank slip or transfer reference (at least 3 characters) is required for non-cash payments.";
        }
      }
      if (features.stage17BusinessDatesEnabled) {
        const effectiveSaleDate =
          saleDateEntryMode === "SAME_DAY" ? features.colomboToday : actualSaleDate;
        const payDateErr = validateBusinessDateClient({
          dateEntryMode: initialPaymentDateEntryMode,
          businessDate: initialPaymentDate,
          lateEntryReasonCode: initialPaymentLateReasonCode,
          lateEntryReasonNote: initialPaymentLateReasonNote,
          isOwner,
          colomboToday: features.colomboToday,
          minAllowedDate: effectiveSaleDate,
        });
        if (payDateErr) {
          return payDateErr;
        }
      }
    }
    return null;
  };

  const saveInvoice = async (): Promise<InvoiceDetail | null> => {
    if (isSubmitting) {
      return null;
    }

    const clientValidation = validateBeforeSave();
    if (clientValidation) {
      setSubmitError(clientValidation);
      return null;
    }

    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const intentBasePayload = {
        ...(selectedCustomer
          ? { customerId: selectedCustomer.id }
          : {
              customer: {
                name: customerDraft.name.trim(),
                phone: customerDraft.phone.trim(),
                location: customerDraft.location.trim(),
              },
            }),
        items: items.map((line) => {
          const mat = materialsById.get(line.materialId);
          return {
            materialId: line.materialId,
            quantity: line.quantity.trim(),
            pricingUnit: (isFixedLoadMaterial(mat) ? "LOAD" : "FT3") as "LOAD" | "FT3",
            vehicleCategory: line.vehicleCategory,
          };
        }),
        hasTransport: withTransport,
        transportFee: withTransport ? transportFee.trim() || "0.00" : "0.00",
        initialPaymentAmount: formatCentsAsDecimalStr(paidCents),
        ...(Number(cashReceived.trim() || "0.00") > 0 &&
        (!features.stage17NonCashEnabled || initialPaymentMethod === "CASH")
          ? { initialCashTendered: cashReceived.trim() }
          : {}),
        ...(remarks.trim() ? { remarks: remarks.trim() } : {}),
        ...(replacesInvoiceId !== undefined ? { replacesInvoiceId } : {}),
        ...(features.stage17BusinessDatesEnabled
          ? {
              saleDateEntryMode,
              ...(saleDateEntryMode === "LATE_ENTRY"
                ? {
                    actualSaleDate,
                    saleLateEntryReasonCode,
                    ...(saleLateEntryReasonNote.trim()
                      ? { saleLateEntryReasonNote: saleLateEntryReasonNote.trim() }
                      : {}),
                  }
                : {}),
              ...(paidCents > 0n
                ? {
                    initialPaymentDateEntryMode,
                    ...(initialPaymentDateEntryMode === "LATE_ENTRY"
                      ? {
                          initialPaymentDate,
                          initialPaymentLateReasonCode,
                          ...(initialPaymentLateReasonNote.trim()
                            ? {
                                initialPaymentLateReasonNote:
                                  initialPaymentLateReasonNote.trim(),
                              }
                            : {}),
                        }
                      : {}),
                    ...(initialPaymentMethod === "CASH" &&
                    initialPaymentDateEntryMode === "LATE_ENTRY"
                      ? { designatedReceiverStatus }
                      : {}),
                  }
                : {}),
            }
          : {}),
        ...(features.stage17NonCashEnabled && paidCents > 0n
          ? {
              initialPaymentMethod,
              ...(initialPaymentMethod !== "CASH"
                ? { initialPaymentReference: initialPaymentReference.trim() }
                : {}),
            }
          : {}),
        clientIntentKey: idempotencyKey,
      };

      let readyIntent: InvoiceIssuanceIntentDto;
      if (activeIntent && activeIntent.status === "DRAFT") {
        readyIntent = await updateInvoiceIntent(activeIntent.id, {
          expectedRevision: activeIntent.revision,
          ...intentBasePayload,
          confirmReady: true,
        });
        setActiveIntent(readyIntent);
      } else {
        const { intent: initialIntent } = await createOrRecoverInvoiceIntent(intentBasePayload);
        readyIntent = initialIntent;
        if (readyIntent.status === "DRAFT") {
          readyIntent = await updateInvoiceIntent(readyIntent.id, {
            expectedRevision: readyIntent.revision,
            confirmReady: true,
          });
        }
        setActiveIntent(readyIntent);
      }

      const res = await submitInvoiceIntent(readyIntent.id, {
        requestHash: readyIntent.requestHash,
      });
      try {
        window.sessionStorage.removeItem("npr.activeInvoiceClientIntentKey");
      } catch {
        // Ignore
      }
      setActiveIntent(null);
      setInspectedReadyIntent(null);
      setPendingBankIntentId(res.pendingBankIntentId ?? null);
      setPersistedInvoice(res.invoice);
      void loadDiscovery();
      return res.invoice;
    } catch (err) {
      if (err instanceof ApiError && err.code === "STALE_PRICE") {
        fetchMaterials().then(setMaterials).catch(() => undefined);
      }
      setSubmitError(
        err instanceof ApiError
          ? err.message
          : "Failed to save invoice. You may retry safely without creating duplicates."
      );
      return null;
    } finally {
      setIsSubmitting(false);
    }
  };

  const applyDraftIntentToForm = async (intent: InvoiceIssuanceIntentDto) => {
    if (intent.status !== "DRAFT" || intent.isExpired) {
      setActionError("Expired or non-DRAFT intents cannot be resumed for editing.");
      return;
    }
    setActiveIntent(intent);
    setInspectedReadyIntent(null);
    setIdempotencyKey(intent.clientIntentKey);
    try {
      window.sessionStorage.setItem(ACTIVE_INTENT_STORAGE_KEY, intent.clientIntentKey);
    } catch {
      // Ignore
    }

    if (intent.customerId != null) {
      setCustomerDraft({ name: "", phone: "", location: "" });
      setSelectedCustomer({
        id: intent.customerId,
        name: `Customer #${intent.customerId}`,
        phone: "",
        location: "",
        notes: null,
        createdAt: intent.createdAt,
      });
      try {
        const detail = await fetchCustomerDetail(intent.customerId);
        if (detail?.customer) {
          setSelectedCustomer({
            id: detail.customer.id,
            name: detail.customer.name,
            phone: detail.customer.phone,
            location: detail.customer.location,
            notes: detail.customer.notes,
            createdAt: detail.customer.createdAt,
          });
        }
      } catch {
        // Keep minimal customerId selection if lookup fails
      }
    } else if (intent.newCustomerPayload) {
      setSelectedCustomer(null);
      setCustomerDraft({
        name: intent.newCustomerPayload.name,
        phone: intent.newCustomerPayload.phone,
        location: intent.newCustomerPayload.location,
      });
    }

    if (intent.issuancePayload) {
      const resumedItems: InvoiceLineDraft[] = intent.issuancePayload.items.map((it, idx) => ({
        rowKey: Date.now() + idx,
        materialId: it.materialId,
        vehicleCategory: it.vehicleCategory,
        quantity: it.quantity,
      }));
      if (resumedItems.length > 0) {
        setItems(resumedItems);
      }
      setWithTransport(Boolean(intent.issuancePayload.hasTransport));
      setTransportFee(intent.issuancePayload.transportFee || "0.00");
      setRemarks(intent.issuancePayload.remarks ?? "");
    }
    setCashReceived(intent.initialCashTendered ?? intent.initialPaymentAmount ?? "0.00");
  };

  const resumeDraftIntent = async (summaryIntent: InvoiceIssuanceIntentDto) => {
    if (actionInFlightRef.current || actionBusy) return;
    actionInFlightRef.current = true;
    setActionBusy(true);
    setActionError(null);
    setStalePriceDetected(false);
    setSubmitError(null);
    try {
      const intent = await fetchInvoiceIntentById(summaryIntent.id);
      await applyDraftIntentToForm(intent);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Failed to load draft invoice details."
      );
    } finally {
      actionInFlightRef.current = false;
      setActionBusy(false);
    }
  };

  const openCommittedInvoice = async (invoiceId: number) => {
    if (actionInFlightRef.current || actionBusy) return;
    actionInFlightRef.current = true;
    setActionBusy(true);
    setActionError(null);
    setStalePriceDetected(false);
    try {
      const inv = await fetchInvoiceDetail(invoiceId);
      setPersistedInvoice(inv);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Failed to load committed invoice."
      );
    } finally {
      actionInFlightRef.current = false;
      setActionBusy(false);
    }
  };

  const inspectIntentStatus = async (intent: InvoiceIssuanceIntentDto) => {
    if (actionInFlightRef.current || actionBusy) return;
    actionInFlightRef.current = true;
    setActionBusy(true);
    setActionError(null);
    setStalePriceDetected(false);
    try {
      const latest = await fetchInvoiceIntentById(intent.id);
      if (latest.status === "COMMITTED" && latest.committedInvoiceId !== null) {
        const inv = await fetchInvoiceDetail(latest.committedInvoiceId);
        try {
          window.sessionStorage.removeItem(ACTIVE_INTENT_STORAGE_KEY);
        } catch {
          // Ignore
        }
        setActiveIntent(null);
        setInspectedReadyIntent(null);
        setPersistedInvoice(inv);
        void loadDiscovery();
        return;
      }
      if (latest.status === "CANCELLED") {
        setInspectedReadyIntent(null);
        setActionError("This invoice intent has already been cancelled.");
        void loadDiscovery();
        return;
      }
      if (latest.status === "READY") {
        setOwnerReceiverChoice("UNKNOWN");
        setOwnerRecoveryReason("");
        setCancelReason("");
        setCancelCashDecision("NOT_COLLECTED");
        setInspectedReadyIntent(latest);
        return;
      }
      await applyDraftIntentToForm(latest);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Failed to retrieve authoritative intent status."
      );
    } finally {
      actionInFlightRef.current = false;
      setActionBusy(false);
    }
  };

  const confirmReadySubmit = async () => {
    if (!inspectedReadyIntent || actionInFlightRef.current || actionBusy) return;
    setActionError(null);
    setStalePriceDetected(false);

    const isCrossUserOwnerRecovery =
      isOwner && inspectedReadyIntent.createdByUserId !== user?.id;
    const hasPositiveInitPay = Number(inspectedReadyIntent.initialPaymentAmount) > 0;

    let cashReceiverUserId: string | undefined;
    let receiverConfirmationReason: string | undefined;

    if (isCrossUserOwnerRecovery && hasPositiveInitPay) {
      if (ownerReceiverChoice === "UNKNOWN") {
        setActionError("Select who physically received the cash before issuing another cashier's READY invoice.");
        return;
      }
      if (ownerRecoveryReason.trim().length < 5) {
        setActionError("Enter an explicit confirmation reason (at least 5 characters) for Owner recovery.");
        return;
      }
      cashReceiverUserId =
        ownerReceiverChoice === "OWNER_SELF"
          ? user?.id
          : inspectedReadyIntent.createdByUserId;
      receiverConfirmationReason = ownerRecoveryReason.trim();
    }

    actionInFlightRef.current = true;
    setActionBusy(true);
    try {
      const res = await submitInvoiceIntent(inspectedReadyIntent.id, {
        requestHash: inspectedReadyIntent.requestHash,
        ...(cashReceiverUserId ? { cashReceiverUserId } : {}),
        ...(receiverConfirmationReason ? { receiverConfirmationReason } : {}),
      });
      try {
        window.sessionStorage.removeItem(ACTIVE_INTENT_STORAGE_KEY);
      } catch {
        // Ignore
      }
      setActiveIntent(null);
      setInspectedReadyIntent(null);
      setPendingBankIntentId(res.pendingBankIntentId ?? null);
      setPersistedInvoice(res.invoice);
      void loadDiscovery();
    } catch (err) {
      if (err instanceof ApiError && err.code === "STALE_PRICE") {
        fetchMaterials().then(setMaterials).catch(() => undefined);
        setStalePriceDetected(true);
      }
      setActionError(
        err instanceof ApiError
          ? err.message
          : "Failed to confirm READY invoice. Check status before retrying."
      );
    } finally {
      actionInFlightRef.current = false;
      setActionBusy(false);
    }
  };

  const cancelTargetIntent = async (
    target: InvoiceIssuanceIntentDto,
    reasonText: string,
    cashDecision?: CashReconciliationDecision
  ) => {
    if (actionInFlightRef.current || actionBusy) return;
    const trimmed = reasonText.trim();
    if (trimmed.length < 5) {
      setActionError("Cancellation reason must be at least 5 characters.");
      return;
    }
    actionInFlightRef.current = true;
    setActionBusy(true);
    setActionError(null);
    setStalePriceDetected(false);
    try {
      const hasPosPay = Number(target.initialPaymentAmount) > 0;
      await cancelInvoiceIntent(target.id, {
        reason: trimmed,
        ...(target.status === "READY" && hasPosPay && cashDecision
          ? { cashReconciliationDecision: cashDecision }
          : {}),
      });
      if (activeIntent?.id === target.id) {
        setActiveIntent(null);
      }
      if (inspectedReadyIntent?.id === target.id) {
        setInspectedReadyIntent(null);
      }
      setCancelReason("");
      await loadDiscovery();
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Failed to cancel invoice intent."
      );
    } finally {
      actionInFlightRef.current = false;
      setActionBusy(false);
    }
  };

  const closeReadyInspector = () => {
    setInspectedReadyIntent(null);
    setActionError(null);
    setStalePriceDetected(false);
  };

  const resetForNewInvoice = () => {
    setSelectedCustomer(null);
    setCustomerDraft({ name: "", phone: "", location: "" });
    const defaultQty =
      materials.length > 0 && isFixedLoadMaterial(materials[0]) ? "1.00" : "1.000";
    setItems(
      materials.length > 0
        ? [
            {
              rowKey: Date.now(),
              materialId: materials[0].id,
              vehicleCategory: "TRACTOR",
              quantity: defaultQty,
            },
          ]
        : []
    );
    setWithTransport(false);
    setTransportFee("0.00");
    setCashReceived("0.00");
    setRemarks("");
    setSaleDateEntryMode("SAME_DAY");
    setActualSaleDate(features.colomboToday);
    setSaleLateEntryReasonCode("");
    setSaleLateEntryReasonNote("");
    setInitialPaymentMethod("CASH");
    setInitialPaymentReference("");
    setInitialPaymentDateEntryMode("SAME_DAY");
    setInitialPaymentDate(features.colomboToday);
    setInitialPaymentLateReasonCode("");
    setInitialPaymentLateReasonNote("");
    setDesignatedReceiverStatus("ACTOR_SELF");
    setPendingBankIntentId(null);
    setPersistedInvoice(null);
    setSubmitError(null);
    setActiveIntent(null);
    setInspectedReadyIntent(null);
    setActionError(null);
    const fresh = generateUuid();
    setIdempotencyKey(fresh);
    try {
      window.sessionStorage.setItem(ACTIVE_INTENT_STORAGE_KEY, fresh);
    } catch {
      // Ignore
    }
    void loadDiscovery();
  };

  return {
    isOwner,
    currentUserId: user?.id ?? null,
    materials,
    materialsLoading,
    materialsError,
    reloadMaterials: loadMaterials,
    unresolvedIntents,
    recentCommittedIntents,
    discoveryLoading,
    discoveryError,
    reloadDiscovery: loadDiscovery,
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
    setPersistedInvoice,
    saveInvoice,
    resetForNewInvoice,
    unconfiguredItem,
    unconfiguredWarning,

      canSubmit:
  !materialsLoading &&
  materials.length > 0 &&
  !unconfiguredItem,

  };
}
