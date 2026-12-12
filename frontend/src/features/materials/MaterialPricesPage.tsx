import { useCallback, useEffect, useState } from "react";
import { fetchMaterials } from "../../api/billing.ts";
import { ApiError } from "../../api/client.ts";
import {
  fetchMaterialActivity,
  fetchMaterialPriceHistory,
  initializeFixedMaterialPrices,
  updateMaterialPrice,
  updateMaterialStatus,
  type FetchPriceHistoryParams,
} from "../../api/operations.ts";
import { Icon } from "../../components/ui/Icon.tsx";
import { useAuth } from "../../context/AuthContext.tsx";
import type { MaterialCatalogItem, VehicleCategory } from "../../types/billing.ts";
import type {
  MaterialActivityRecord,
  MaterialPriceHistoryRecord,
} from "../../types/operations.ts";
import { formatColomboDateTime, formatLkr } from "../../utils/formatters.ts";
import { AddMaterialModal } from "./AddMaterialModal.tsx";

interface EditingTarget {
  material: MaterialCatalogItem;
  vehicleCategory: VehicleCategory;
}

interface StatusTarget {
  material: MaterialCatalogItem;
  nextIsActive: boolean;
}

const POSITIVE_MONEY_REGEX = /^\d+(?:\.\d{1,2})?$/;

function validatePositivePriceInput(raw: string, label: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return `${label} is required.`;
  }
  if (!POSITIVE_MONEY_REGEX.test(trimmed)) {
    return `${label} must be a valid positive amount with at most 2 decimal places.`;
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) {
    return `${label} must be greater than Rs. 0.00.`;
  }
  if (num > 9_999_999_999.99) {
    return `${label} exceeds maximum allowed amount.`;
  }
  return null;
}

function formatActivityActionLabel(action: string): { label: string; badgeClass: string } {
  switch (action) {
    case "CREATE_MATERIAL":
      return { label: "Material Created", badgeClass: "bg-emerald-100 text-emerald-800" };
    case "INITIALIZE_FIXED_MATERIAL_PRICE":
      return { label: "Fixed Price Initialized", badgeClass: "bg-purple-100 text-purple-800" };
    case "ACTIVATE_MATERIAL":
      return { label: "Material Activated", badgeClass: "bg-sky-100 text-sky-800" };
    case "DEACTIVATE_MATERIAL":
      return { label: "Material Deactivated", badgeClass: "bg-amber-100 text-amber-800" };
    case "UPDATE_MATERIAL_VEHICLE_PRICE":
      return { label: "Vehicle Price Updated", badgeClass: "bg-indigo-100 text-indigo-800" };
    case "UPDATE_MATERIAL_PRICE":
      return { label: "Base Price Updated", badgeClass: "bg-indigo-100 text-indigo-800" };
    default:
      return { label: action, badgeClass: "bg-slate-100 text-slate-700" };
  }
}

export function MaterialPricesPage() {
  const { user } = useAuth();
  const isOwner = user?.role === "OWNER";
  const canManageMaterials = user?.role === "OWNER" || user?.role === "CASHIER";

  const [materials, setMaterials] = useState<MaterialCatalogItem[]>([]);
  const [history, setHistory] = useState<MaterialPriceHistoryRecord[]>([]);
  const [activity, setActivity] = useState<MaterialActivityRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Owner audit history filter state
  const [selectedMaterialId, setSelectedMaterialId] = useState("");
  const [selectedVehicleCategory, setSelectedVehicleCategory] = useState("");
  const [cashierQuery, setCashierQuery] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const [editing, setEditing] = useState<EditingTarget | null>(null);
  const [initFixedTarget, setInitFixedTarget] = useState<MaterialCatalogItem | null>(null);
  const [initTractorPrice, setInitTractorPrice] = useState("");
  const [initTipperPrice, setInitTipperPrice] = useState("");
  const [initReason, setInitReason] = useState("");
  const [activateOnInit, setActivateOnInit] = useState(false);
  const [savingInit, setSavingInit] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [statusTarget, setStatusTarget] = useState<StatusTarget | null>(null);
  const [statusReason, setStatusReason] = useState("");
  const [savingStatus, setSavingStatus] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newPrice, setNewPrice] = useState("");
  const [reason, setReason] = useState("");
  const [activateOnSave, setActivateOnSave] = useState(true);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const fetchAll = useCallback(
    async (historyFilters?: FetchPriceHistoryParams) => {
      setLoading(true);
      setError(null);
      try {
        if (isOwner) {
          const [mats, hist, act] = await Promise.all([
            fetchMaterials(true),
            fetchMaterialPriceHistory(historyFilters ?? { vehicleCategory: "ALL" }),
            fetchMaterialActivity({
              materialId: historyFilters?.materialId,
              userId: historyFilters?.userId ?? historyFilters?.cashierId,
              dateFrom: historyFilters?.dateFrom,
              dateTo: historyFilters?.dateTo,
            }).catch(() => [] as MaterialActivityRecord[]),
          ]);
          setMaterials(mats);
          setHistory(hist);
          setActivity(act);
        } else {
          const mats = await fetchMaterials(true);
          setMaterials(mats);
          setHistory([]);
          setActivity([]);
        }
      } catch (err) {
        setError(
          err instanceof ApiError
            ? err.message
            : "Failed to load material prices."
        );
      } finally {
        setLoading(false);
      }
    },
    [isOwner]
  );

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  function isFixedMaterial(item: MaterialCatalogItem | null | undefined): boolean {
    return (item?.pricingType ?? "VARIABLE") === "FIXED";
  }

  function getVehicleSellingPrice(
    item: MaterialCatalogItem | null | undefined,
    category: VehicleCategory
  ): string | null {
    if (!item) return null;
    if (isFixedMaterial(item)) {
      return category === "TRACTOR"
        ? (item.tractorPricePerLoad ?? item.vehiclePrices?.TRACTOR?.pricePerLoad ?? null)
        : (item.tipperPricePerLoad ?? item.vehiclePrices?.TIPPER?.pricePerLoad ?? null);
    }
    return category === "TRACTOR"
      ? (item.tractorPricePerFt3 ?? item.vehiclePrices?.TRACTOR?.pricePerFt3 ?? null)
      : (item.tipperPricePerFt3 ?? item.vehiclePrices?.TIPPER?.pricePerFt3 ?? null);
  }

  function openEditModal(item: MaterialCatalogItem, category: VehicleCategory = "TRACTOR") {
    if (!canManageMaterials && !item.isActive) {
      return;
    }
    const currentPrice = getVehicleSellingPrice(item, category);
    setEditing({ material: item, vehicleCategory: category });
    setNewPrice(currentPrice ?? "");
    setActivateOnSave(true);
    setReason(
      item.isActive
        ? ""
        : `Initial price configuration & activation for aggregate catalogue (${category})`
    );
    setModalError(null);
  }

  function openStatusModal(item: MaterialCatalogItem, nextIsActive: boolean) {
    setStatusTarget({ material: item, nextIsActive });
    setStatusReason("");
    setStatusError(null);
  }

  async function handleConfirmStatus(e: React.FormEvent) {
    e.preventDefault();
    if (!statusTarget) return;

    const trimmedReason = statusReason.trim();
    if (trimmedReason.length > 0 && trimmedReason.length < 5) {
      setStatusError("If provided, reason must be at least 5 characters.");
      return;
    }

    setSavingStatus(true);
    setStatusError(null);
    try {
      const updated = await updateMaterialStatus(statusTarget.material.id, {
        isActive: statusTarget.nextIsActive,
        expectedVersion: statusTarget.material.version ?? 1,
        ...(trimmedReason ? { reason: trimmedReason } : {}),
      });
      setNotice(
        updated.isActive
          ? `Activated "${updated.name}" (${updated.code}) for billing.`
          : `Deactivated "${updated.name}" (${updated.code}). Historical invoices remain unchanged.`
      );
      setStatusTarget(null);
      await fetchAll({
        materialId: selectedMaterialId ? Number(selectedMaterialId) : undefined,
        vehicleCategory: (selectedVehicleCategory as VehicleCategory | "ALL") || "ALL",
        cashierId: cashierQuery.trim() || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      });
    } catch (err) {
      setStatusError(
        err instanceof ApiError
          ? err.message
          : "Failed to update material status."
      );
    } finally {
      setSavingStatus(false);
    }
  }

  function openInitFixedModal(item: MaterialCatalogItem) {
    if (!isOwner) return;
    const tractorPrice = getVehicleSellingPrice(item, "TRACTOR");
    const tipperPrice = getVehicleSellingPrice(item, "TIPPER");
    const hasBothPrices =
      Boolean(tractorPrice) &&
      Boolean(tipperPrice) &&
      Number(tractorPrice) > 0 &&
      Number(tipperPrice) > 0;
    setInitFixedTarget(item);
    setInitTractorPrice(tractorPrice ?? "");
    setInitTipperPrice(tipperPrice ?? "");
    setActivateOnInit(!item.isActive && !hasBothPrices);
    setInitReason(
      hasBothPrices
        ? "Owner confirmation of existing fixed full-load selling prices"
        : ""
    );
    setInitError(null);
  }

  async function handleConfirmInitFixed(e: React.FormEvent) {
    e.preventDefault();
    if (!initFixedTarget || savingInit) return;

    const tractorErr = validatePositivePriceInput(
      initTractorPrice,
      "Full Tractor Load Price (Rs./Load)"
    );
    if (tractorErr) {
      setInitError(tractorErr);
      return;
    }

    const tipperErr = validatePositivePriceInput(
      initTipperPrice,
      "Full Tipper Load Price (Rs./Load)"
    );
    if (tipperErr) {
      setInitError(tipperErr);
      return;
    }

    const trimmedReason = initReason.trim();
    if (trimmedReason.length < 5) {
      setInitError("Please provide a valid initialization reason (at least 5 characters).");
      return;
    }

    setSavingInit(true);
    setInitError(null);
    try {
      const updated = await initializeFixedMaterialPrices(initFixedTarget.id, {
        tractorPricePerLoad: initTractorPrice.trim(),
        tipperPricePerLoad: initTipperPrice.trim(),
        reason: trimmedReason,
        ...(!initFixedTarget.isActive ? { activate: activateOnInit } : {}),
        ...(initFixedTarget.version !== undefined
          ? { expectedMaterialVersion: initFixedTarget.version }
          : {}),
        ...(initFixedTarget.vehiclePrices?.TRACTOR?.version !== undefined
          ? { expectedTractorVersion: initFixedTarget.vehiclePrices.TRACTOR.version }
          : {}),
        ...(initFixedTarget.vehiclePrices?.TIPPER?.version !== undefined
          ? { expectedTipperVersion: initFixedTarget.vehiclePrices.TIPPER.version }
          : {}),
      });
      setNotice(
        `Initialized fixed per-load prices for ${updated.name} (${updated.code}): Tractor ${formatLkr(updated.tractorPricePerLoad ?? initTractorPrice.trim())}/Load · Tipper ${formatLkr(updated.tipperPricePerLoad ?? initTipperPrice.trim())}/Load.`
      );
      setInitFixedTarget(null);
      await fetchAll({
        materialId: selectedMaterialId ? Number(selectedMaterialId) : undefined,
        vehicleCategory: (selectedVehicleCategory as VehicleCategory | "ALL") || "ALL",
        cashierId: cashierQuery.trim() || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      });
    } catch (err) {
      setInitError(
        err instanceof ApiError
          ? err.message
          : "Failed to initialize fixed material prices."
      );
    } finally {
      setSavingInit(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!editing || saving) return;
    if (reason.trim().length < 5) {
      setModalError("Please provide a business reason (at least 5 characters).");
      return;
    }
    const editingIsFixed = isFixedMaterial(editing.material);
    const unitLabel = editingIsFixed ? "Load" : "ft³";
    if (editingIsFixed) {
      const priceErr = validatePositivePriceInput(
        newPrice,
        `New Full ${editing.vehicleCategory === "TRACTOR" ? "Tractor" : "Tipper"} Load Price (Rs./Load)`
      );
      if (priceErr) {
        setModalError(priceErr);
        return;
      }
    }
    setSaving(true);
    setModalError(null);

    const vp =
      editing.vehicleCategory === "TRACTOR"
        ? editing.material.vehiclePrices?.TRACTOR
        : editing.material.vehiclePrices?.TIPPER;
    const expectedVersion = vp?.version ?? 1;

    try {
      const updated = await updateMaterialPrice(editing.material.id, {
        vehicleCategory: editing.vehicleCategory,
        pricingUnit: editingIsFixed ? "LOAD" : "FT3",
        newPrice: newPrice.trim(),
        ...(editingIsFixed ? { newLoadPrice: newPrice.trim() } : {}),
        reason: reason.trim(),
        expectedVersion,
        isActive: canManageMaterials && !editing.material.isActive ? activateOnSave : undefined,
      });
      const catLabel = editing.vehicleCategory === "TRACTOR" ? "Tractor" : "Tipper";
      setNotice(
        `Updated selling price for ${updated.name} to ${formatLkr(newPrice.trim())} per ${unitLabel} (${catLabel})${!editing.material.isActive && updated.isActive ? " and activated for cashier billing" : ""}. Existing issued invoices remain unchanged.`
      );
      setEditing(null);
      await fetchAll({
        materialId: selectedMaterialId ? Number(selectedMaterialId) : undefined,
        vehicleCategory: (selectedVehicleCategory as VehicleCategory | "ALL") || "ALL",
        cashierId: cashierQuery.trim() || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      });
    } catch (err) {
      setModalError(
        err instanceof ApiError ? err.message : "Failed to update price."
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleApplyFilters(e: React.FormEvent) {
    e.preventDefault();
    if (!isOwner) return;
    setHistoryLoading(true);
    setError(null);
    try {
      const [hist, act] = await Promise.all([
        fetchMaterialPriceHistory({
          materialId: selectedMaterialId ? Number(selectedMaterialId) : undefined,
          vehicleCategory: (selectedVehicleCategory as VehicleCategory | "ALL") || "ALL",
          cashierId: cashierQuery.trim() || undefined,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
        }),
        fetchMaterialActivity({
          materialId: selectedMaterialId ? Number(selectedMaterialId) : undefined,
          userId: cashierQuery.trim() || undefined,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
        }).catch(() => [] as MaterialActivityRecord[]),
      ]);
      setHistory(hist);
      setActivity(act);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Failed to load filtered price history."
      );
    } finally {
      setHistoryLoading(false);
    }
  }

  async function handleClearFilters() {
    setSelectedMaterialId("");
    setSelectedVehicleCategory("");
    setCashierQuery("");
    setDateFrom("");
    setDateTo("");
    if (!isOwner) return;
    setHistoryLoading(true);
    setError(null);
    try {
      const [hist, act] = await Promise.all([
        fetchMaterialPriceHistory({ vehicleCategory: "ALL" }),
        fetchMaterialActivity().catch(() => [] as MaterialActivityRecord[]),
      ]);
      setHistory(hist);
      setActivity(act);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Failed to load price history."
      );
    } finally {
      setHistoryLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-[1400px] p-4 md:p-8 lg:p-10">
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-[0.12em] text-[#f58220]">
            {isOwner ? "Owner Controls" : "Cashier Portal"}
          </p>
          <h1 className="mt-1 text-2xl font-extrabold text-[#092547] md:text-3xl">
            Material Price Management
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {isOwner
              ? "Add materials, update Tractor and Tipper selling prices (Rs./ft³ for variable materials, Rs./Load for fixed per-load materials), and manage catalog status. Issued invoices retain their historical price snapshots permanently."
              : "Add materials, update Tractor and Tipper selling prices (Rs./ft³ for variable materials, Rs./Load for fixed per-load materials), and activate or deactivate materials. All changes take effect immediately and are recorded in the Owner audit log."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {canManageMaterials && (
            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#f58220] px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-[#df7318]"
            >
              + Add New Material
            </button>
          )}
          <button
            type="button"
            onClick={() => void fetchAll({
              materialId: selectedMaterialId ? Number(selectedMaterialId) : undefined,
              vehicleCategory: (selectedVehicleCategory as VehicleCategory | "ALL") || "ALL",
              cashierId: cashierQuery.trim() || undefined,
              dateFrom: dateFrom || undefined,
              dateTo: dateTo || undefined,
            })}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-[#092547] hover:bg-slate-50"
          >
            Refresh Prices
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="mb-6 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-700">
          {error}
        </div>
      )}

      {notice && (
        <div role="status" className="mb-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800">
          {notice}
        </div>
      )}

      <section className="mb-8 rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-6 py-4">
          <h2 className="text-base font-extrabold text-[#092547]">
            Current Aggregate Selling Prices
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-6 py-3.5">Code</th>
                <th className="px-6 py-3.5">Material</th>
                <th className="px-6 py-3.5">Pricing</th>
                <th className="px-6 py-3.5">Status</th>
                <th className="px-6 py-3.5 text-right">Tractor Price</th>
                <th className="px-6 py-3.5 text-right">Tipper Price</th>
                <th className="px-6 py-3.5">Version</th>
                <th className="px-6 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-6 py-8 text-center text-slate-400">
                    Loading materials...
                  </td>
                </tr>
              ) : materials.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-8 text-center text-slate-400">
                    No active materials found.
                  </td>
                </tr>
              ) : (
                materials.map((m) => {
                  const isFixed = isFixedMaterial(m);
                  const isFixedInitialized = Boolean(m.fixedPriceInitialized);
                  const tractorPriceVal = getVehicleSellingPrice(m, "TRACTOR");
                  const tipperPriceVal = getVehicleSellingPrice(m, "TIPPER");
                  const unitLabel = isFixed ? "/ Load" : "/ ft³";
                  const hasBothPositivePrices =
                    Boolean(tractorPriceVal) &&
                    Boolean(tipperPriceVal) &&
                    Number(tractorPriceVal) > 0 &&
                    Number(tipperPriceVal) > 0;

                  return (
                  <tr key={m.id} className="hover:bg-slate-50/70">
                    <td className="px-6 py-4 font-mono text-xs font-bold text-slate-600">
                      {m.code}
                    </td>
                    <td className="px-6 py-4 font-bold text-[#092547]">{m.name}</td>
                    <td className="px-6 py-4">
                      {isFixed ? (
                        <div className="flex flex-col items-start gap-1">
                          <span className="inline-flex items-center rounded-full bg-purple-100 px-2.5 py-0.5 text-xs font-bold text-purple-800">
                            Fixed Price per Load
                          </span>
                          {isFixedInitialized ? (
                            <span className="text-[11px] font-semibold text-emerald-700">
                              Initialized
                            </span>
                          ) : hasBothPositivePrices ? (
                            <span className="text-[11px] font-semibold text-amber-700">
                              Pending Owner Confirmation
                            </span>
                          ) : (
                            <span className="text-[11px] font-semibold text-amber-700">
                              Awaiting Owner Configuration
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-700">
                          Variable Price
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      {m.isActive ? (
                        <span className="inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                          Active
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">
                          Inactive
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-right font-extrabold text-[#092547]">
                      {tractorPriceVal ? (
                        <span>
                          {formatLkr(tractorPriceVal)}{" "}
                          <span className="text-[11px] font-bold text-slate-500">
                            {unitLabel}
                          </span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-700">
                          Not Set
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-right font-extrabold text-[#092547]">
                      {tipperPriceVal ? (
                        <span>
                          {formatLkr(tipperPriceVal)}{" "}
                          <span className="text-[11px] font-bold text-slate-500">
                            {unitLabel}
                          </span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-700">
                          Not Set
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-xs text-slate-500">
                      🚜 v{m.vehiclePrices?.TRACTOR?.version ?? 1} · 🚚 v{m.vehiclePrices?.TIPPER?.version ?? 1}
                    </td>
                    <td className="px-6 py-4 text-right">
                      {isFixed && !isFixedInitialized ? (
                        isOwner ? (
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => openInitFixedModal(m)}
                              className="rounded-xl bg-[#f58220] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#df7318]"
                              aria-label={`${hasBothPositivePrices ? "Confirm Fixed Prices" : "Initialize Fixed Prices"} for ${m.name}`}
                            >
                              {hasBothPositivePrices
                                ? "Confirm Fixed Prices"
                                : "Initialize Fixed Prices"}
                            </button>
                            {m.isActive && (
                              <button
                                type="button"
                                onClick={() => openStatusModal(m, false)}
                                className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100"
                                aria-label={`Deactivate ${m.name}`}
                              >
                                Deactivate
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-800">
                            {hasBothPositivePrices
                              ? "Pending Owner Confirmation"
                              : "Awaiting Owner Configuration"}
                          </span>
                        )
                      ) : m.isActive ? (
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => openEditModal(m, "TRACTOR")}
                            className="rounded-xl bg-[#092547] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#103462]"
                            aria-label={`Update Tractor Price for ${m.name}`}
                          >
                            Update Price (Tractor)
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(m, "TIPPER")}
                            className="rounded-xl border border-[#092547] bg-white px-3 py-1.5 text-xs font-bold text-[#092547] hover:bg-slate-50"
                            aria-label={`Update Tipper Price for ${m.name}`}
                          >
                            Update Price (Tipper)
                          </button>
                          {canManageMaterials && (
                            <button
                              type="button"
                              onClick={() => openStatusModal(m, false)}
                              className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-100"
                              aria-label={`Deactivate ${m.name}`}
                            >
                              Deactivate
                            </button>
                          )}
                        </div>
                      ) : canManageMaterials ? (
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => openStatusModal(m, true)}
                            className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                            aria-label={`Activate ${m.name}`}
                          >
                            Activate
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(m, "TRACTOR")}
                            className="rounded-xl bg-[#f58220] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#df7318]"
                          >
                            Configure & Activate
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">Read Only</span>
                      )}
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Owner-Only Audit History Section */}
      {isOwner && (
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-6 py-4">
            <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
              <div>
                <h2 className="text-base font-extrabold text-[#092547]">
                  Price Change Audit History
                </h2>
                <p className="text-xs text-slate-500">
                  Permanent, append-only log of all material selling price updates by Cashiers and Owners.
                </p>
              </div>
              {historyLoading && (
                <span className="text-xs font-semibold text-slate-500">
                  Updating history...
                </span>
              )}
            </div>

            <form
              onSubmit={handleApplyFilters}
              className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6"
            >
              <div>
                <label
                  htmlFor="filter-material"
                  className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500"
                >
                  Material
                </label>
                <select
                  id="filter-material"
                  value={selectedMaterialId}
                  onChange={(e) => setSelectedMaterialId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#092547]"
                >
                  <option value="">All Materials</option>
                  {materials.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="filter-vehicle-category"
                  className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500"
                >
                  Category
                </label>
                <select
                  id="filter-vehicle-category"
                  value={selectedVehicleCategory}
                  onChange={(e) => setSelectedVehicleCategory(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#092547]"
                >
                  <option value="">All Categories</option>
                  <option value="TRACTOR">Tractor (ට්‍රැක්ටර්)</option>
                  <option value="TIPPER">Tipper (ටිපර්)</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="filter-cashier"
                  className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500"
                >
                  Cashier / Staff
                </label>
                <input
                  id="filter-cashier"
                  type="text"
                  placeholder="Username or name"
                  value={cashierQuery}
                  onChange={(e) => setCashierQuery(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#092547] placeholder:text-slate-400"
                />
              </div>

              <div>
                <label
                  htmlFor="filter-date-from"
                  className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500"
                >
                  Date From
                </label>
                <input
                  id="filter-date-from"
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#092547]"
                />
              </div>

              <div>
                <label
                  htmlFor="filter-date-to"
                  className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500"
                >
                  Date To
                </label>
                <input
                  id="filter-date-to"
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#092547]"
                />
              </div>

              <div className="flex items-end gap-2">
                <button
                  type="submit"
                  disabled={historyLoading}
                  className="flex-1 rounded-xl bg-[#092547] px-3 py-2 text-xs font-bold text-white hover:bg-[#103462] disabled:opacity-60"
                >
                  Filter
                </button>
                <button
                  type="button"
                  onClick={() => void handleClearFilters()}
                  disabled={historyLoading}
                  className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-60"
                >
                  Reset
                </button>
              </div>
            </form>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-6 py-3">Effective At</th>
                  <th className="px-6 py-3">Material</th>
                  <th className="px-6 py-3">Category</th>
                  <th className="px-6 py-3 text-right">Old Price</th>
                  <th className="px-6 py-3 text-right">New Price</th>
                  <th className="px-6 py-3">Changed By</th>
                  <th className="px-6 py-3">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-8 text-center text-slate-400">
                      No price changes recorded yet.
                    </td>
                  </tr>
                ) : (
                  history.map((h) => (
                    <tr key={h.id}>
                      <td className="px-6 py-3.5 text-xs text-slate-600">
                        {formatColomboDateTime(h.effectiveAt)}
                      </td>
                      <td className="px-6 py-3.5 font-bold text-[#092547]">
                        {h.materialName}
                      </td>
                      <td className="px-6 py-3.5 font-bold text-slate-700">
                        {h.vehicleCategory ? (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-bold text-[#092547]">
                            {h.vehicleCategory === "TRACTOR" ? "🚜 Tractor" : "🚚 Tipper"}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-6 py-3.5 text-right text-slate-500">
                        {h.oldPrice
                          ? `${formatLkr(h.oldPrice)}/${h.pricingUnit === "LOAD" ? "Load" : "ft³"}`
                          : "Not Set"}
                      </td>
                      <td className="px-6 py-3.5 text-right font-bold text-emerald-700">
                        {formatLkr(h.newPrice)}/{h.pricingUnit === "LOAD" ? "Load" : "ft³"}
                      </td>
                      <td className="px-6 py-3.5 text-slate-700">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[#092547]">
                            {h.changedByUsername ??
                              h.changedByName ??
                              h.changedByOwnerName ??
                              "System"}
                          </span>
                          {h.changedByRole && (
                            <span
                              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                h.changedByRole === "OWNER"
                                  ? "bg-purple-100 text-purple-800"
                                  : "bg-blue-100 text-blue-800"
                              }`}
                            >
                              {h.changedByRole}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-3.5 text-slate-600">{h.reason}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Owner-Only Material Activity Audit Log */}
      {isOwner && (
        <section className="mt-8 rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-6 py-4">
            <h2 className="text-base font-extrabold text-[#092547]">
              Material Activity & Audit Log
            </h2>
            <p className="text-xs text-slate-500">
              Complete Owner-only audit trail covering material creation, Tractor & Tipper price updates, and activation/deactivation events.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-6 py-3">Timestamp</th>
                  <th className="px-6 py-3">Action</th>
                  <th className="px-6 py-3">Material</th>
                  <th className="px-6 py-3">Performed By</th>
                  <th className="px-6 py-3">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activity.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-6 py-8 text-center text-slate-400">
                      No material activity audit events recorded yet.
                    </td>
                  </tr>
                ) : (
                  activity.map((item) => {
                    const badge = formatActivityActionLabel(item.action);
                    const d = item.details ?? {};
                    const matName =
                      (typeof d.materialName === "string" && d.materialName) ||
                      (typeof d.name === "string" && d.name) ||
                      `Material #${item.entityId ?? ""}`;
                    const matCode =
                      (typeof d.materialCode === "string" && d.materialCode) ||
                      (typeof d.code === "string" && d.code) ||
                      "";

                    let detailSummary =
                      typeof d.reason === "string" ? d.reason : "";
                    if (item.action === "CREATE_MATERIAL") {
                      const tr =
                        typeof d.tractorPricePerFt3 === "string"
                          ? formatLkr(d.tractorPricePerFt3)
                          : "—";
                      const tp =
                        typeof d.tipperPricePerFt3 === "string"
                          ? formatLkr(d.tipperPricePerFt3)
                          : "—";
                      detailSummary = `Registered active material · Tractor: ${tr}/ft³ · Tipper: ${tp}/ft³`;
                    } else if (item.action === "INITIALIZE_FIXED_MATERIAL_PRICE") {
                      const tr =
                        typeof d.newTractorPrice === "string"
                          ? formatLkr(d.newTractorPrice)
                          : "—";
                      const tp =
                        typeof d.newTipperPrice === "string"
                          ? formatLkr(d.newTipperPrice)
                          : "—";
                      const unitTag = d.pricingUnit === "FT3" ? "ft³" : "Load";
                      detailSummary = `Fixed per-load price initialized · Tractor: ${tr}/${unitTag} · Tipper: ${tp}/${unitTag}${detailSummary ? ` · ${detailSummary}` : ""}`;
                    } else if (
                      item.action === "ACTIVATE_MATERIAL" ||
                      item.action === "DEACTIVATE_MATERIAL"
                    ) {
                      const transition =
                        item.action === "ACTIVATE_MATERIAL"
                          ? "Inactive → Active"
                          : "Active → Inactive";
                      detailSummary = detailSummary
                        ? `${transition} (${detailSummary})`
                        : transition;
                    } else if (item.action === "UPDATE_MATERIAL_VEHICLE_PRICE") {
                      const cat =
                        d.vehicleCategory === "TRACTOR"
                          ? "Tractor"
                          : d.vehicleCategory === "TIPPER"
                          ? "Tipper"
                          : "";
                      const unitTag = d.pricingUnit === "LOAD" ? "/Load" : "/ft³";
                      const oldP =
                        typeof d.oldPrice === "string"
                          ? `${formatLkr(d.oldPrice)}${unitTag}`
                          : "Not Set";
                      const newP =
                        typeof d.newPrice === "string"
                          ? `${formatLkr(d.newPrice)}${unitTag}`
                          : "—";
                      detailSummary = `${cat ? `${cat}: ` : ""}${oldP} → ${newP}${detailSummary ? ` · ${detailSummary}` : ""}`;
                    }

                    return (
                      <tr key={item.id}>
                        <td className="px-6 py-3.5 text-xs text-slate-600">
                          {formatColomboDateTime(item.createdAt)}
                        </td>
                        <td className="px-6 py-3.5">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold ${badge.badgeClass}`}
                          >
                            {badge.label}
                          </span>
                        </td>
                        <td className="px-6 py-3.5 font-bold text-[#092547]">
                          {matName}
                          {matCode ? (
                            <span className="ml-1.5 font-mono text-xs text-slate-500">
                              ({matCode})
                            </span>
                          ) : null}
                        </td>
                        <td className="px-6 py-3.5 text-slate-700">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-[#092547]">
                              {item.username ?? item.fullName ?? "System"}
                            </span>
                            {item.role && (
                              <span
                                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  item.role === "OWNER"
                                    ? "bg-purple-100 text-purple-800"
                                    : "bg-blue-100 text-blue-800"
                                }`}
                              >
                                {item.role}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-3.5 text-xs text-slate-600">
                          {detailSummary || "—"}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {canManageMaterials && showAddModal && (
        <AddMaterialModal
          onClose={() => setShowAddModal(false)}
          onSuccess={async (created) => {
            setShowAddModal(false);
            setNotice(
              `Added new material "${created.name}" (${created.code}) with Tractor (${created.tractorPricePerFt3 ? formatLkr(created.tractorPricePerFt3) : "—"}) and Tipper (${created.tipperPricePerFt3 ? formatLkr(created.tipperPricePerFt3) : "—"}) prices per ft³. Available immediately for billing.`
            );
            await fetchAll({
              materialId: selectedMaterialId ? Number(selectedMaterialId) : undefined,
              vehicleCategory: (selectedVehicleCategory as VehicleCategory | "ALL") || "ALL",
              cashierId: cashierQuery.trim() || undefined,
              dateFrom: dateFrom || undefined,
              dateTo: dateTo || undefined,
            });
          }}
        />
      )}

      {editing && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Update Price for ${editing.material.name}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#092547]/55 p-4 backdrop-blur-sm"
        >
          <form
            onSubmit={handleSave}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-[#092547]">
                {editing.material.isActive
                  ? `Update Price — ${editing.material.name} (${editing.vehicleCategory === "TRACTOR" ? "Tractor" : "Tipper"})`
                  : `Configure Price & Activate — ${editing.material.name} (${editing.vehicleCategory === "TRACTOR" ? "Tractor" : "Tipper"})`}
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                aria-label="Close modal"
              >
                <Icon name="close" className="h-5 w-5" />
              </button>
            </div>

            {/* Category switcher tab */}
            <div className="mb-4 flex rounded-xl border border-slate-200 bg-slate-50 p-1">
              <button
                type="button"
                onClick={() => {
                  setEditing({ ...editing, vehicleCategory: "TRACTOR" });
                  setNewPrice(getVehicleSellingPrice(editing.material, "TRACTOR") ?? "");
                }}
                className={`flex-1 rounded-lg py-1.5 text-xs font-bold transition ${
                  editing.vehicleCategory === "TRACTOR"
                    ? "bg-white text-[#092547] shadow-sm"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                🚜 Tractor Rate
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditing({ ...editing, vehicleCategory: "TIPPER" });
                  setNewPrice(getVehicleSellingPrice(editing.material, "TIPPER") ?? "");
                }}
                className={`flex-1 rounded-lg py-1.5 text-xs font-bold transition ${
                  editing.vehicleCategory === "TIPPER"
                    ? "bg-white text-[#092547] shadow-sm"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                🚚 Tipper Rate
              </button>
            </div>

            {editing.material.isActive ? (
              <p className="mb-4 text-xs text-slate-500">
                Current {editing.vehicleCategory === "TRACTOR" ? "Tractor" : "Tipper"} Price:{" "}
                <strong className="text-[#092547]">
                  {getVehicleSellingPrice(editing.material, editing.vehicleCategory)
                    ? formatLkr(
                        getVehicleSellingPrice(editing.material, editing.vehicleCategory)!
                      )
                    : "Not Set (Rs. 0.00)"}
                </strong>{" "}
                / {isFixedMaterial(editing.material) ? "Load" : "ft³"} (Version v
                {(editing.vehicleCategory === "TRACTOR"
                  ? editing.material.vehiclePrices?.TRACTOR?.version
                  : editing.material.vehiclePrices?.TIPPER?.version) ?? 1}
                )
              </p>
            ) : (
              <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                This aggregate is currently <strong>Inactive</strong>. Enter an approved selling price per {isFixedMaterial(editing.material) ? "full Load" : "ft³"} to activate it for Cashier billing.
              </div>
            )}

            {isFixedMaterial(editing.material) && (
              <div className="mb-4 rounded-xl border border-purple-200 bg-purple-50 p-3 text-xs font-semibold text-purple-900">
                This fixed-load price represents the total charge for one full {editing.vehicleCategory === "TRACTOR" ? "Tractor" : "Tipper"} load (Rs./Load). Updates apply to future invoices and are recorded in the audit history.
              </div>
            )}

            {modalError && (
              <div role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">
                {modalError}
              </div>
            )}

            <div className="space-y-4">
              <div>
                <label
                  htmlFor="price-input"
                  className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600"
                >
                  {isFixedMaterial(editing.material)
                    ? "New Full Load Price (LKR per Load)"
                    : "New Unit Price (LKR per ft³)"}
                </label>
                <input
                  id="price-input"
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={newPrice}
                  onChange={(e) => setNewPrice(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-bold text-[#092547]"
                />
              </div>

              <div>
                <label
                  htmlFor="price-reason"
                  className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600"
                >
                  Reason for Change (Required)
                </label>
                <textarea
                  id="price-reason"
                  rows={3}
                  required
                  minLength={5}
                  placeholder="e.g., Quarry blasting & diesel transport rate adjustment"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-[#092547]"
                />
              </div>

              {canManageMaterials && !editing.material.isActive && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    id="activate-checkbox"
                    type="checkbox"
                    checked={activateOnSave}
                    onChange={(e) => setActivateOnSave(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#f58220] focus:ring-[#f58220]"
                  />
                  <label htmlFor="activate-checkbox" className="text-xs font-bold text-[#092547]">
                    Activate material for Cashier billing upon saving
                  </label>
                </div>
              )}
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-xl border border-slate-300 px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-[#f58220] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#df7318] disabled:opacity-60"
              >
                {saving
                  ? "Saving..."
                  : editing.material.isActive
                  ? "Save Price Update"
                  : "Activate & Save Price"}
              </button>
            </div>
          </form>
        </div>
      )}

      {statusTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${statusTarget.nextIsActive ? "Activate" : "Deactivate"} Material`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#092547]/55 p-4 backdrop-blur-sm"
        >
          <form
            onSubmit={handleConfirmStatus}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-extrabold text-[#092547]">
                {statusTarget.nextIsActive
                  ? `Activate Material — ${statusTarget.material.name}`
                  : `Deactivate Material — ${statusTarget.material.name}`}
              </h3>
              <button
                type="button"
                onClick={() => setStatusTarget(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                aria-label="Close status modal"
              >
                <Icon name="close" className="h-5 w-5" />
              </button>
            </div>

            <p className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
              {statusTarget.nextIsActive
                ? "Activating makes this material selectable on new invoices immediately."
                : "Soft deactivation removes this material from new invoice selection while preserving all historical invoices, payments, and audit logs."}
            </p>

            {statusError && (
              <div
                role="alert"
                className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700"
              >
                {statusError}
              </div>
            )}

            <div>
              <label
                htmlFor="status-reason"
                className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600"
              >
                Reason (Optional)
              </label>
              <textarea
                id="status-reason"
                rows={2}
                placeholder={
                  statusTarget.nextIsActive
                    ? "e.g., Crusher stock replenished"
                    : "e.g., Seasonal quarry aggregate unavailable"
                }
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-[#092547]"
              />
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setStatusTarget(null)}
                disabled={savingStatus}
                className="rounded-xl border border-slate-300 px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingStatus}
                className={`rounded-xl px-5 py-2.5 text-xs font-bold text-white disabled:opacity-60 ${
                  statusTarget.nextIsActive
                    ? "bg-emerald-600 hover:bg-emerald-700"
                    : "bg-amber-600 hover:bg-amber-700"
                }`}
              >
                {savingStatus
                  ? "Saving..."
                  : statusTarget.nextIsActive
                  ? "Confirm Activate"
                  : "Confirm Deactivate"}
              </button>
            </div>
          </form>
        </div>
      )}

      {isOwner && initFixedTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Initialize Fixed Prices for ${initFixedTarget.name}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#092547]/55 p-4 backdrop-blur-sm"
        >
          <form
            onSubmit={handleConfirmInitFixed}
            noValidate
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-purple-700">
                  Owner Fixed Per-Load Price Control
                </p>
                <h3 className="mt-0.5 text-lg font-extrabold text-[#092547]">
                  {getVehicleSellingPrice(initFixedTarget, "TRACTOR") &&
                  getVehicleSellingPrice(initFixedTarget, "TIPPER")
                    ? `Confirm Fixed Load Prices — ${initFixedTarget.name}`
                    : `Initialize Fixed Load Prices — ${initFixedTarget.name}`}
                </h3>
              </div>
              <button
                type="button"
                disabled={savingInit}
                onClick={() => setInitFixedTarget(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 disabled:opacity-50"
                aria-label="Close initialize modal"
              >
                <Icon name="close" className="h-5 w-5" />
              </button>
            </div>

            <div className="mb-4 rounded-xl border border-purple-200 bg-purple-50 p-3 text-xs text-purple-900">
              Set the standing full-vehicle load prices (<strong>Rs./Load</strong>) for <strong>{initFixedTarget.name}</strong> ({initFixedTarget.code}). These represent the total price for 1 full Tractor or Tipper load. Once initialized by Owner, both Owner and Cashiers can update future load prices with a mandatory audit reason.
            </div>

            {initError && (
              <div
                role="alert"
                className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700"
              >
                {initError}
              </div>
            )}

            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="init-tractor-price"
                    className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600"
                  >
                    Full Tractor Load Price (Rs./Load) *
                  </label>
                  <input
                    id="init-tractor-price"
                    name="initTractorPricePerLoad"
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    disabled={savingInit}
                    placeholder="0.00"
                    value={initTractorPrice}
                    onChange={(e) => setInitTractorPrice(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-bold text-[#092547]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="init-tipper-price"
                    className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600"
                  >
                    Full Tipper Load Price (Rs./Load) *
                  </label>
                  <input
                    id="init-tipper-price"
                    name="initTipperPricePerLoad"
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    disabled={savingInit}
                    placeholder="0.00"
                    value={initTipperPrice}
                    onChange={(e) => setInitTipperPrice(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-bold text-[#092547]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="init-fixed-reason"
                  className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600"
                >
                  Initialization Reason (Required) *
                </label>
                <textarea
                  id="init-fixed-reason"
                  name="initFixedReason"
                  rows={3}
                  required
                  minLength={5}
                  disabled={savingInit}
                  placeholder="e.g., Initial fixed selling prices approved by Owner"
                  value={initReason}
                  onChange={(e) => setInitReason(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-[#092547]"
                />
              </div>

              {!initFixedTarget.isActive && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    id="init-activate-checkbox"
                    type="checkbox"
                    disabled={savingInit}
                    checked={activateOnInit}
                    onChange={(e) => setActivateOnInit(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#f58220] focus:ring-[#f58220]"
                  />
                  <label
                    htmlFor="init-activate-checkbox"
                    className="text-xs font-bold text-[#092547]"
                  >
                    Activate material for billing upon initialization
                  </label>
                </div>
              )}
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setInitFixedTarget(null)}
                disabled={savingInit}
                className="rounded-xl border border-slate-300 px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingInit}
                className="rounded-xl bg-[#f58220] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#df7318] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {savingInit
                  ? "Saving..."
                  : !initFixedTarget.isActive && activateOnInit
                  ? "Initialize & Activate"
                  : getVehicleSellingPrice(initFixedTarget, "TRACTOR") &&
                    getVehicleSellingPrice(initFixedTarget, "TIPPER")
                  ? "Confirm Fixed Load Prices"
                  : "Initialize Fixed Load Prices"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
