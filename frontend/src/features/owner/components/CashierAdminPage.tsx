import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../../../api/client.ts";
import {
  createCashierAccount,
  fetchManagedUserDetail,
  fetchManagedUsers,
  resetCashierPassword,
  setCashierAccountStatus,
  updateCashierProfile,
} from "../../../api/users.ts";
import { useAuth } from "../../../context/AuthContext.tsx";
import { useLanguage } from "../../../i18n/LanguageContext.tsx";
import type { ManagedUserRecord, UserAccountAuditRecord } from "../../../types/users.ts";

function validateStrongPassword(pwd: string): string | null {
  if (pwd.length < 8 || pwd.length > 128) {
    return "Password must be between 8 and 128 characters long.";
  }
  if (!/[A-Z]/.test(pwd) || !/[a-z]/.test(pwd) || !/[0-9]/.test(pwd)) {
    return "Password must include at least one uppercase letter, one lowercase letter, and one number.";
  }
  return null;
}

export function CashierAdminPage() {
  const { user } = useAuth();
  const { t, language } = useLanguage();

  const [users, setUsers] = useState<ManagedUserRecord[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "INACTIVE">("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create Cashier Modal
  const [showCreate, setShowCreate] = useState(false);
  const [newUsername, setNewUsername] = useState("");
  const [newFullName, setNewFullName] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);

  // Edit Cashier Modal
  const [editTarget, setEditTarget] = useState<ManagedUserRecord | null>(null);
  const [editFullName, setEditFullName] = useState("");
  const [editReason, setEditReason] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const editingRef = useRef(false);

  // Status Change Modal
  const [statusTarget, setStatusTarget] = useState<ManagedUserRecord | null>(null);
  const [statusReason, setStatusReason] = useState("");
  const [statusError, setStatusError] = useState<string | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const statusRef = useRef(false);

  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState<ManagedUserRecord | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState("");
  const [resetConfirmVal, setResetConfirmVal] = useState("");
  const [resetReason, setResetReason] = useState("");
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const resetRef = useRef(false);

  // History Modal
  const [historyTarget, setHistoryTarget] = useState<ManagedUserRecord | null>(null);
  const [historyRows, setHistoryRows] = useState<UserAccountAuditRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchManagedUsers({
        search: search.trim() || undefined,
        status: statusFilter,
        role: "ALL",
      });
      setUsers(list);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to load user accounts."
      );
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    function handleKeyDown(ev: KeyboardEvent) {
      if (ev.key !== "Escape") return;
      if (creating || editing || updatingStatus || resetting) return;
      if (showCreate) setShowCreate(false);
      else if (editTarget) setEditTarget(null);
      else if (statusTarget) setStatusTarget(null);
      else if (resetTarget) setResetTarget(null);
      else if (historyTarget) setHistoryTarget(null);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    showCreate,
    editTarget,
    statusTarget,
    resetTarget,
    historyTarget,
    creating,
    editing,
    updatingStatus,
    resetting,
  ]);

  if (!user || user.role !== "OWNER") {
    return (
      <div className="mx-auto max-w-3xl p-6">
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm font-bold text-rose-800">
          {language === "si"
            ? "ප්‍රවේශය ප්‍රතික්ෂේප විය. හිමිකරු පමණක් ගිණුම් පරිපාලනයට අවසර ඇත."
            : "Access denied. Only the Owner can manage cashier accounts."}
        </div>
      </div>
    );
  }

  async function handleCreateCashier(e: React.FormEvent) {
    e.preventDefault();
    if (creatingRef.current) return;
    setCreateError(null);

    const uname = newUsername.trim();
    const fname = newFullName.trim();
    if (uname.length < 3 || !/^[a-zA-Z0-9._-]+$/.test(uname)) {
      setCreateError("Username must be 3-50 characters (letters, numbers, '.', '_' or '-').");
      return;
    }
    if (fname.length < 2) {
      setCreateError("Full name must be at least 2 characters.");
      return;
    }
    const pwdErr = validateStrongPassword(newPassword);
    if (pwdErr) {
      setCreateError(pwdErr);
      return;
    }
    if (newPassword !== confirmPassword) {
      setCreateError("Password confirmation does not match.");
      return;
    }

    creatingRef.current = true;
    setCreating(true);
    try {
      const created = await createCashierAccount({
        username: uname,
        fullName: fname,
        password: newPassword,
        isActive: true,
      });
      setShowCreate(false);
      setNewUsername("");
      setNewFullName("");
      setNewPassword("");
      setConfirmPassword("");
      setNotice(`Cashier account "${created.username}" created successfully.`);
      await loadUsers();
    } catch (err) {
      setCreateError(
        err instanceof ApiError ? err.message : "Failed to create cashier account."
      );
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  }

  async function handleEditProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget || editingRef.current) return;
    setEditError(null);

    const fname = editFullName.trim();
    if (fname.length < 2) {
      setEditError("Full name must be at least 2 characters.");
      return;
    }

    editingRef.current = true;
    setEditing(true);
    try {
      const updated = await updateCashierProfile(editTarget.id, {
        fullName: fname,
        reason: editReason.trim() || null,
      });
      setEditTarget(null);
      setNotice(`Cashier "${updated.username}" updated successfully.`);
      await loadUsers();
    } catch (err) {
      setEditError(
        err instanceof ApiError ? err.message : "Failed to update cashier profile."
      );
    } finally {
      editingRef.current = false;
      setEditing(false);
    }
  }

  async function handleToggleStatus(e: React.FormEvent) {
    e.preventDefault();
    if (!statusTarget || statusRef.current) return;
    setStatusError(null);

    const reason = statusReason.trim();
    if (reason.length < 5) {
      setStatusError("Please provide a business reason (minimum 5 characters).");
      return;
    }

    const nextActive = !statusTarget.isActive;
    statusRef.current = true;
    setUpdatingStatus(true);
    try {
      const res = await setCashierAccountStatus(statusTarget.id, {
        isActive: nextActive,
        reason,
      });
      setStatusTarget(null);
      setStatusReason("");
      setNotice(
        nextActive
          ? `Cashier "${res.user.username}" reactivated.`
          : `Cashier "${res.user.username}" deactivated (${res.revokedSessionCount} active sessions revoked).`
      );
      await loadUsers();
    } catch (err) {
      setStatusError(
        err instanceof ApiError ? err.message : "Failed to update account status."
      );
    } finally {
      statusRef.current = false;
      setUpdatingStatus(false);
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetTarget || resetRef.current) return;
    setResetError(null);

    const pwdErr = validateStrongPassword(resetPasswordVal);
    if (pwdErr) {
      setResetError(pwdErr);
      return;
    }
    if (resetPasswordVal !== resetConfirmVal) {
      setResetError("Password confirmation does not match.");
      return;
    }
    const reason = resetReason.trim();
    if (reason.length < 5) {
      setResetError("Please provide a business reason (minimum 5 characters).");
      return;
    }

    resetRef.current = true;
    setResetting(true);
    try {
      const res = await resetCashierPassword(resetTarget.id, {
        newPassword: resetPasswordVal,
        reason,
      });
      setResetTarget(null);
      setResetPasswordVal("");
      setResetConfirmVal("");
      setResetReason("");
      setNotice(
        `Password reset for "${res.username}" (${res.revokedSessionCount} active sessions revoked).`
      );
      await loadUsers();
    } catch (err) {
      setResetError(
        err instanceof ApiError ? err.message : "Failed to reset cashier password."
      );
    } finally {
      resetRef.current = false;
      setResetting(false);
    }
  }

  async function openHistory(target: ManagedUserRecord) {
    setHistoryTarget(target);
    setHistoryRows([]);
    setHistoryLoading(true);
    try {
      const detail = await fetchManagedUserDetail(target.id);
      setHistoryRows(detail.history);
    } catch {
      setHistoryRows([]);
    } finally {
      setHistoryLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-[1400px] p-4 md:p-8 lg:p-10">
      <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-[0.12em] text-[#f58220]">
            {t("workspace")}
          </p>
          <h1 className="mt-1 text-2xl font-black text-[#092547] md:text-3xl">
            {t("cashierAdminTitle")}
          </h1>
          <p className="mt-1 text-sm text-slate-500">{t("cashierAdminSubtitle")}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setCreateError(null);
            setShowCreate(true);
          }}
          className="rounded-xl bg-[#f58220] px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#df7318]"
        >
          {t("createCashierBtn")}
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800"
        >
          {notice}
        </div>
      )}

      <div className="mb-5 flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label={
            language === "si"
              ? "පරිශීලක නාමය හෝ නම සොයන්න"
              : "Search by username or full name"
          }
          placeholder={
            language === "si"
              ? "පරිශීලක නාමය හෝ නම සොයන්න..."
              : "Search by username or full name..."
          }
          className="min-h-[40px] w-full rounded-xl border border-slate-300 px-3 py-2 text-sm sm:max-w-xs"
        />
        <div className="flex items-center gap-2">
          {(["ALL", "ACTIVE", "INACTIVE"] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold ${
                statusFilter === st
                  ? "bg-[#092547] text-white"
                  : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
          <thead className="bg-slate-50 text-[11px] font-extrabold uppercase tracking-wider text-slate-600">
            <tr>
              <th className="px-4 py-3">{language === "si" ? "පරිශීලක නාමය" : "Username"}</th>
              <th className="px-4 py-3">{language === "si" ? "සම්පූර්ණ නම" : "Full Name"}</th>
              <th className="px-4 py-3">{language === "si" ? "භූමිකාව" : "Role"}</th>
              <th className="px-4 py-3">{language === "si" ? "තත්ත්වය" : "Status"}</th>
              <th className="px-4 py-3">{language === "si" ? "සක්‍රිය සැසි" : "Active Sessions"}</th>
              <th className="px-4 py-3">{language === "si" ? "අවසන් පිවිසුම" : "Last Login"}</th>
              <th className="px-4 py-3 text-right">{language === "si" ? "ක්‍රියා" : "Actions"}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                  {t("loading")}
                </td>
              </tr>
            ) : users.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                  {language === "si"
                    ? "ගිණුම් හමු නොවීය."
                    : "No user accounts match the current filter."}
                </td>
              </tr>
            ) : (
              users.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-bold text-[#092547]">{u.username}</td>
                  <td className="px-4 py-3 font-medium text-slate-700">{u.fullName}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                        u.role === "OWNER"
                          ? "bg-amber-100 text-amber-900"
                          : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {u.role}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                        u.isActive
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-rose-100 text-rose-800"
                      }`}
                    >
                      {u.isActive ? "ACTIVE" : "INACTIVE"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{u.activeSessionCount}</td>
                  <td className="px-4 py-3 text-slate-500">
                    {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : "Never"}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex flex-wrap justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => void openHistory(u)}
                        className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        {t("accountHistoryBtn")}
                      </button>
                      {u.role === "CASHIER" && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditTarget(u);
                              setEditFullName(u.fullName);
                              setEditReason("");
                              setEditError(null);
                            }}
                            className="rounded-lg border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-[#092547] hover:bg-slate-50"
                          >
                            {t("editCashierBtn")}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setResetTarget(u);
                              setResetPasswordVal("");
                              setResetConfirmVal("");
                              setResetReason("");
                              setResetError(null);
                            }}
                            className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                          >
                            {t("resetPasswordBtn")}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setStatusTarget(u);
                              setStatusReason("");
                              setStatusError(null);
                            }}
                            className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                              u.isActive
                                ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                                : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                            }`}
                          >
                            {u.isActive
                              ? t("deactivateCashierBtn")
                              : t("reactivateCashierBtn")}
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Create Cashier Modal */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleCreateCashier}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
          >
            <h2 className="text-lg font-extrabold text-[#092547]">
              {t("createCashierBtn")}
            </h2>
            {createError && (
              <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                {createError}
              </div>
            )}
            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label htmlFor="create-cashier-username" className="block font-bold text-slate-600">
                  {language === "si" ? "පරිශීලක නාමය" : "Username"}
                </label>
                <input
                  id="create-cashier-username"
                  type="text"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label htmlFor="create-cashier-fullname" className="block font-bold text-slate-600">
                  {language === "si" ? "සම්පූර්ණ නම" : "Full Name"}
                </label>
                <input
                  id="create-cashier-fullname"
                  type="text"
                  value={newFullName}
                  onChange={(e) => setNewFullName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label htmlFor="create-cashier-password" className="block font-bold text-slate-600">
                  {language === "si" ? "මුරපදය" : "Password"}
                </label>
                <input
                  id="create-cashier-password"
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label htmlFor="create-cashier-confirm" className="block font-bold text-slate-600">
                  {language === "si" ? "මුරපදය තහවුරු කරන්න" : "Confirm Password"}
                </label>
                <input
                  id="create-cashier-confirm"
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={creating}
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700"
              >
                {t("cancel")}
              </button>
              <button
                type="submit"
                disabled={creating}
                className="rounded-lg bg-[#092547] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {creating ? t("saving") : t("createCashierBtn")}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Profile Modal */}
      {editTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleEditProfile}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
          >
            <h2 className="text-lg font-extrabold text-[#092547]">
              {t("editCashierBtn")} — {editTarget.username}
            </h2>
            {editError && (
              <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                {editError}
              </div>
            )}
            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-600">Full Name</label>
                <input
                  type="text"
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-600">Reason (Optional)</label>
                <input
                  type="text"
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={editing}
                onClick={() => setEditTarget(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700"
              >
                {t("cancel")}
              </button>
              <button
                type="submit"
                disabled={editing}
                className="rounded-lg bg-[#092547] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {editing ? t("saving") : t("save")}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Status Confirmation Modal */}
      {statusTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleToggleStatus}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
          >
            <h2 className="text-lg font-extrabold text-[#092547]">
              {statusTarget.isActive
                ? `${t("deactivateCashierBtn")} — ${statusTarget.username}`
                : `${t("reactivateCashierBtn")} — ${statusTarget.username}`}
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              {statusTarget.isActive
                ? "Deactivating revokes all active sessions while preserving historical invoices, payments, and Option B recovery."
                : "Reactivating allows future sign-ins without restoring previously revoked sessions."}
            </p>
            {statusError && (
              <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                {statusError}
              </div>
            )}
            <div className="mt-4 text-xs">
              <label className="block font-bold text-slate-600">
                Business Reason (min 5 chars)
              </label>
              <textarea
                rows={3}
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={updatingStatus}
                onClick={() => setStatusTarget(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700"
              >
                {t("cancel")}
              </button>
              <button
                type="submit"
                disabled={updatingStatus}
                className="rounded-lg bg-[#092547] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {updatingStatus
                  ? t("saving")
                  : statusTarget.isActive
                    ? t("deactivateCashierBtn")
                    : t("reactivateCashierBtn")}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleResetPassword}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
          >
            <h2 className="text-lg font-extrabold text-[#092547]">
              {t("resetPasswordBtn")} — {resetTarget.username}
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Resetting the password immediately revokes all active sessions for this cashier.
            </p>
            {resetError && (
              <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                {resetError}
              </div>
            )}
            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-600">New Password</label>
                <input
                  type="password"
                  value={resetPasswordVal}
                  onChange={(e) => setResetPasswordVal(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-600">Confirm New Password</label>
                <input
                  type="password"
                  value={resetConfirmVal}
                  onChange={(e) => setResetConfirmVal(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-600">
                  Business Reason (min 5 chars)
                </label>
                <textarea
                  rows={2}
                  value={resetReason}
                  onChange={(e) => setResetReason(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={resetting}
                onClick={() => setResetTarget(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700"
              >
                {t("cancel")}
              </button>
              <button
                type="submit"
                disabled={resetting}
                className="rounded-lg bg-[#092547] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {resetting ? t("saving") : t("resetPasswordBtn")}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Activity History Modal */}
      {historyTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-extrabold text-[#092547]">
                {t("accountHistoryBtn")} — {historyTarget.username}
              </h2>
              <button
                type="button"
                onClick={() => setHistoryTarget(null)}
                className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-bold text-slate-700"
              >
                Close
              </button>
            </div>
            {historyLoading ? (
              <p className="mt-4 text-xs text-slate-500">{t("loading")}</p>
            ) : historyRows.length === 0 ? (
              <p className="mt-4 text-xs text-slate-500">No account activity recorded.</p>
            ) : (
              <ul className="mt-4 space-y-2 text-xs">
                {historyRows.map((h) => (
                  <li
                    key={h.id}
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2"
                  >
                    <div className="flex items-center justify-between font-bold text-[#092547]">
                      <span>{h.action}</span>
                      <span className="text-[11px] font-normal text-slate-500">
                        {new Date(h.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      Actor: {h.actorUsername ?? "system"} · {JSON.stringify(h.details)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
