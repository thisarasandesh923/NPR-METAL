import { useState } from "react";
import { createCustomerRequest, updateCustomerRequest } from "../../../api/billing.ts";
import { ApiError } from "../../../api/client.ts";
import { Icon } from "../../../components/ui/Icon.tsx";
import type { CustomerDirectoryItem, CustomerRecord } from "../../../types/billing.ts";

interface CustomerModalProps {
  customer?: CustomerDirectoryItem | null;
  existingCustomers?: CustomerDirectoryItem[];
  onClose: () => void;
  onSuccess: (saved: CustomerRecord) => void;
}

export function CustomerModal({
  customer,
  existingCustomers = [],
  onClose,
  onSuccess,
}: CustomerModalProps) {
  const isEdit = Boolean(customer);

  const [name, setName] = useState(customer?.name ?? "");
  const [phone, setPhone] = useState(customer?.phone ?? "");
  const [location, setLocation] = useState(customer?.location ?? "");
  const [notes, setNotes] = useState(customer?.notes ?? "");

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Duplicate phone warning check
  const trimmedPhone = phone.trim();
  const duplicateMatch =
    trimmedPhone.length >= 7
      ? existingCustomers.find(
          (c) => c.phone.trim() === trimmedPhone && (!isEdit || c.id !== customer?.id)
        )
      : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    const trimmedLoc = location.trim();

    if (trimmedName.length < 2) {
      setError("Customer name must be at least 2 characters.");
      return;
    }
    if (trimmedPhone.length < 7) {
      setError("Phone number must be at least 7 characters.");
      return;
    }
    if (trimmedLoc.length < 2) {
      setError("Delivery location must be at least 2 characters.");
      return;
    }

    setIsSubmitting(true);
    try {
      let saved: CustomerRecord;
      if (isEdit && customer) {
        saved = await updateCustomerRequest(customer.id, {
          name: trimmedName,
          phone: trimmedPhone,
          location: trimmedLoc,
          notes: notes.trim() || null,
        });
      } else {
        saved = await createCustomerRequest({
          name: trimmedName,
          phone: trimmedPhone,
          location: trimmedLoc,
          notes: notes.trim() || null,
        });
      }
      onSuccess(saved);
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : isEdit
          ? "Failed to update customer details."
          : "Failed to register new customer."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="customer-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#071b35]/60 p-4 backdrop-blur-sm"
    >
      <div className="relative w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl sm:p-8">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#092547] text-white">
              <Icon name="customers" className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="customer-modal-title"
                className="text-lg font-extrabold text-[#092547]"
              >
                {isEdit ? "Edit Customer Details" : "Register New Customer"}
              </h2>
              <p className="text-xs text-slate-500">
                {isEdit
                  ? `Update contact and delivery details for customer #${customer?.id}`
                  : "Add customer profile to directory for billing and tracking"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label="Close modal"
          >
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700"
          >
            <Icon name="close" className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
        )}

        {duplicateMatch && (
          <div
            role="status"
            className="mt-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-900"
          >
            <Icon name="balance" className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              Note: Phone <strong>{trimmedPhone}</strong> is already used by{" "}
              <strong>{duplicateMatch.name}</strong> (#{duplicateMatch.id}). Multiple accounts may share a site phone.
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="customer-name-input" className="form-label">
              Customer Name *
            </label>
            <input
              id="customer-name-input"
              type="text"
              required
              disabled={isSubmitting}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Sunil Perera"
              className="form-control"
              maxLength={150}
            />
          </div>

          <div>
            <label htmlFor="customer-phone-input" className="form-label">
              Phone Number *
            </label>
            <input
              id="customer-phone-input"
              type="tel"
              required
              disabled={isSubmitting}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="e.g. 0771234567"
              className="form-control"
              maxLength={20}
            />
          </div>

          <div>
            <label htmlFor="customer-location-input" className="form-label">
              Delivery Location *
            </label>
            <input
              id="customer-location-input"
              type="text"
              required
              disabled={isSubmitting}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="e.g. Seenimodara, Tangalle"
              className="form-control"
              maxLength={255}
            />
          </div>

          <div>
            <label htmlFor="customer-notes-input" className="form-label">
              Notes (Optional)
            </label>
            <textarea
              id="customer-notes-input"
              rows={3}
              disabled={isSubmitting}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Regular contractor, calls prior to dispatch"
              className="form-control resize-none"
              maxLength={500}
            />
          </div>

          <div className="mt-6 flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#f58220] px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#e77418] disabled:opacity-50"
            >
              {isSubmitting ? (
                <span>Saving...</span>
              ) : (
                <>
                  <Icon name="check" className="h-4 w-4" />
                  <span>{isEdit ? "Save Changes" : "Register Customer"}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
