import { useState, type FormEvent } from "react";
import { ApiError } from "../../api/client.ts";
import { createMaterial } from "../../api/operations.ts";
import { Icon } from "../../components/ui/Icon.tsx";
import type { MaterialCatalogItem } from "../../types/billing.ts";

interface AddMaterialModalProps {
  onClose: () => void;
  onSuccess: (created: MaterialCatalogItem) => Promise<void> | void;
}

const POSITIVE_MONEY_REGEX = /^\d+(?:\.\d{1,2})?$/;

function validatePositivePrice(raw: string, label: string): string | null {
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

export function AddMaterialModal({ onClose, onSuccess }: AddMaterialModalProps) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [tractorPrice, setTractorPrice] = useState("");
  const [tipperPrice, setTipperPrice] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) {
      return;
    }

    const trimmedName = name.trim();
    const normalizedCode = code.trim().toUpperCase();

    if (trimmedName.length < 1 || trimmedName.length > 100) {
      setError("Material Name is required (1 to 100 characters).");
      return;
    }
    if (normalizedCode.length < 1 || normalizedCode.length > 20) {
      setError("Unique Material Code is required (1 to 20 characters).");
      return;
    }
    if (!/^[A-Za-z0-9/_.\- "']+$/.test(normalizedCode)) {
      setError(
        "Material Code may only contain letters, numbers, spaces, and / _ - . \" ' characters."
      );
      return;
    }

    const tractorErr = validatePositivePrice(tractorPrice, "Tractor Price (Rs./ft³)");
    if (tractorErr) {
      setError(tractorErr);
      return;
    }

    const tipperErr = validatePositivePrice(tipperPrice, "Tipper Price (Rs./ft³)");
    if (tipperErr) {
      setError(tipperErr);
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const created = await createMaterial({
        name: trimmedName,
        code: normalizedCode,
        tractorPricePerFt3: tractorPrice.trim(),
        tipperPricePerFt3: tipperPrice.trim(),
      });
      await onSuccess(created);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Failed to register new material. Please try again."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Add New Material"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#092547]/55 p-4 backdrop-blur-sm"
    >
      <form
        onSubmit={handleSubmit}
        noValidate
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-[#f58220]">
              Catalog Management
            </p>
            <h3 className="mt-0.5 text-lg font-extrabold text-[#092547]">
              Add New Material
            </h3>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 disabled:opacity-50"
            aria-label="Close modal"
          >
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>

        <p className="mb-4 text-xs text-slate-500">
          Register a new aggregate product with Tractor and Tipper prices per cubic foot (ft³). Once saved, it will immediately appear in New Invoice billing.
        </p>

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700"
          >
            {error}
          </div>
        )}

        <div className="space-y-4">
          <div>
            <label
              htmlFor="new-material-name"
              className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600"
            >
              Material Name *
            </label>
            <input
              id="new-material-name"
              name="materialName"
              type="text"
              required
              maxLength={100}
              disabled={saving}
              placeholder='e.g., 3/8 Metal or Quarry Chips'
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-semibold text-[#092547] placeholder:font-normal placeholder:text-slate-400"
            />
          </div>

          <div>
            <label
              htmlFor="new-material-code"
              className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600"
            >
              Unique Material Code *
            </label>
            <input
              id="new-material-code"
              name="materialCode"
              type="text"
              required
              maxLength={20}
              disabled={saving}
              placeholder="e.g., 3/8 or CHIP_FINE"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 font-mono text-sm font-bold uppercase text-[#092547] placeholder:font-sans placeholder:font-normal placeholder:normal-case placeholder:text-slate-400"
            />
            <p className="mt-1 text-[11px] text-slate-400">
              Normalized to uppercase (max 20 characters). Must be unique across the catalog.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="new-material-tractor-price"
                className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600"
              >
                Tractor Price (Rs./ft³) *
              </label>
              <input
                id="new-material-tractor-price"
                name="tractorPricePerFt3"
                type="number"
                step="0.01"
                min="0.01"
                required
                disabled={saving}
                placeholder="0.00"
                value={tractorPrice}
                onChange={(e) => setTractorPrice(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-bold text-[#092547]"
              />
            </div>

            <div>
              <label
                htmlFor="new-material-tipper-price"
                className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-600"
              >
                Tipper Price (Rs./ft³) *
              </label>
              <input
                id="new-material-tipper-price"
                name="tipperPricePerFt3"
                type="number"
                step="0.01"
                min="0.01"
                required
                disabled={saving}
                placeholder="0.00"
                value={tipperPrice}
                onChange={(e) => setTipperPrice(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-bold text-[#092547]"
              />
            </div>
          </div>
        </div>

        <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="min-h-10 rounded-xl border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-10 rounded-xl bg-[#f58220] px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#df7318] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {saving ? "Saving..." : "Save Material"}
          </button>
        </div>
      </form>
    </div>
  );
}
