import { useCallback, useEffect, useMemo, useState } from "react";
import { ApiError } from "../../api/client.ts";
import {
  createMachine,
  createWorker,
  fetchMachineLogs,
  fetchMachines,
  fetchWorkerHistory,
  fetchWorkers,
  updateMachine,
  updateWorker,
} from "../../api/operations.ts";
import { useAuth } from "../../context/AuthContext.tsx";
import { useLanguage } from "../../i18n/LanguageContext.tsx";
import type {
  EmploymentStatus,
  MachineRecord,
  MachineWorkLogRecord,
  WorkerHistoryRecord,
  WorkerRecord,
} from "../../types/operations.ts";
import { formatLkr } from "../../utils/formatters.ts";

export function WorkersMachinesPage() {
  const { user } = useAuth();
  const { t } = useLanguage();
  const isOwner = user?.role === "OWNER";
  const [tab, setTab] = useState<"workers" | "machines">("workers");
  const [workers, setWorkers] = useState<WorkerRecord[]>([]);
  const [machines, setMachines] = useState<MachineRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [workerSearch, setWorkerSearch] = useState("");
  const [workerStatusFilter, setWorkerStatusFilter] = useState<string>("");
  const [machineSearch, setMachineSearch] = useState("");

  // Edit / History Modals
  const [editingWorker, setEditingWorker] = useState<WorkerRecord | null>(null);
  const [editWorkerName, setEditWorkerName] = useState("");
  const [editWorkerPhone, setEditWorkerPhone] = useState("");
  const [editWorkerDesig, setEditWorkerDesig] = useState("");
  const [editWorkerJoined, setEditWorkerJoined] = useState("");
  const [editWorkerStatus, setEditWorkerStatus] = useState<EmploymentStatus>("ACTIVE");
  const [editWorkerNotes, setEditWorkerNotes] = useState("");

  const [workerHistoryTarget, setWorkerHistoryTarget] = useState<WorkerRecord | null>(null);
  const [workerHistoryData, setWorkerHistoryData] = useState<WorkerHistoryRecord | null>(null);
  const [loadingWorkerHistory, setLoadingWorkerHistory] = useState(false);

  const [editingMachine, setEditingMachine] = useState<MachineRecord | null>(null);
  const [editMachineName, setEditMachineName] = useState("");
  const [editMachineType, setEditMachineType] = useState("");
  const [editMachineDesc, setEditMachineDesc] = useState("");
  const [editMachineActive, setEditMachineActive] = useState(true);

  const [machineActivityTarget, setMachineActivityTarget] = useState<MachineRecord | null>(null);
  const [machineActivityLogs, setMachineActivityLogs] = useState<MachineWorkLogRecord[]>([]);
  const [machineDateFrom, setMachineDateFrom] = useState("");
  const [machineDateTo, setMachineDateTo] = useState("");
  const [loadingMachineActivity, setLoadingMachineActivity] = useState(false);

  // New worker form
  const [workerCode, setWorkerCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [designation, setDesignation] = useState("");
  const [joinedDate, setJoinedDate] = useState("");

  // New machine form
  const [machineCode, setMachineCode] = useState("");
  const [machineName, setMachineName] = useState("");
  const [machineType, setMachineType] = useState("CRUSHER");
  const [machineDesc, setMachineDesc] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [w, m] = await Promise.all([
        fetchWorkers(true),
        fetchMachines(true),
      ]);
      setWorkers(w);
      setMachines(m);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load directory.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleAddWorker(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const created = await createWorker({
        workerCode: workerCode.trim(),
        fullName: fullName.trim(),
        phone: phone.trim() || null,
        designation: designation.trim(),
        joinedDate: joinedDate.trim() || null,
        employmentStatus: "ACTIVE",
      });
      setWorkerCode("");
      setFullName("");
      setPhone("");
      setDesignation("");
      setJoinedDate("");
      setNotice(`Worker ${created.fullName} (${created.workerCode}) added.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to add worker.");
    }
  }

  async function handleWorkerStatus(w: WorkerRecord, status: EmploymentStatus) {
    setError(null);
    try {
      await updateWorker(w.id, {
        fullName: w.fullName,
        phone: w.phone,
        designation: w.designation,
        joinedDate: w.joinedDate,
        employmentStatus: status,
        notes: w.notes,
      });
      setNotice(`${w.fullName} marked ${status}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update worker.");
    }
  }

  const filteredWorkers = useMemo(() => {
    const q = workerSearch.trim().toLowerCase();
    return workers.filter((w) => {
      if (workerStatusFilter && w.employmentStatus !== workerStatusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        w.workerCode.toLowerCase().includes(q) ||
        w.fullName.toLowerCase().includes(q) ||
        w.designation.toLowerCase().includes(q) ||
        (w.phone ?? "").toLowerCase().includes(q)
      );
    });
  }, [workers, workerSearch, workerStatusFilter]);

  const filteredMachines = useMemo(() => {
    const q = machineSearch.trim().toLowerCase();
    return machines.filter((m) => {
      if (!q) return true;
      return (
        m.machineCode.toLowerCase().includes(q) ||
        m.machineName.toLowerCase().includes(q) ||
        m.machineType.toLowerCase().includes(q)
      );
    });
  }, [machines, machineSearch]);

  function openEditWorker(w: WorkerRecord) {
    setEditingWorker(w);
    setEditWorkerName(w.fullName);
    setEditWorkerPhone(w.phone ?? "");
    setEditWorkerDesig(w.designation);
    setEditWorkerJoined(w.joinedDate ?? "");
    setEditWorkerStatus(w.employmentStatus);
    setEditWorkerNotes(w.notes ?? "");
  }

  async function handleSaveEditWorker(e: React.FormEvent) {
    e.preventDefault();
    if (!editingWorker) return;
    setError(null);
    try {
      await updateWorker(editingWorker.id, {
        fullName: editWorkerName.trim(),
        phone: editWorkerPhone.trim() || null,
        designation: editWorkerDesig.trim(),
        joinedDate: editWorkerJoined.trim() || null,
        employmentStatus: editWorkerStatus,
        notes: editWorkerNotes.trim() || null,
      });
      setNotice(`Updated worker ${editWorkerName.trim()}.`);
      setEditingWorker(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update worker profile.");
    }
  }

  async function openWorkerHistory(w: WorkerRecord) {
    setWorkerHistoryTarget(w);
    setWorkerHistoryData(null);
    setLoadingWorkerHistory(true);
    setError(null);
    try {
      const h = await fetchWorkerHistory(w.id);
      setWorkerHistoryData(h);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load worker history.");
    } finally {
      setLoadingWorkerHistory(false);
    }
  }

  function openEditMachine(m: MachineRecord) {
    setEditingMachine(m);
    setEditMachineName(m.machineName);
    setEditMachineType(m.machineType);
    setEditMachineDesc(m.description ?? "");
    setEditMachineActive(m.isActive);
  }

  async function handleSaveEditMachine(e: React.FormEvent) {
    e.preventDefault();
    if (!editingMachine) return;
    setError(null);
    try {
      await updateMachine(editingMachine.id, {
        machineName: editMachineName.trim(),
        machineType: editMachineType.trim(),
        description: editMachineDesc.trim() || null,
        isActive: editMachineActive,
      });
      setNotice(`Updated machine ${editMachineName.trim()}.`);
      setEditingMachine(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update machine.");
    }
  }

  async function loadMachineActivity(m: MachineRecord, from?: string, to?: string) {
    setMachineActivityTarget(m);
    setLoadingMachineActivity(true);
    setError(null);
    try {
      const logs = await fetchMachineLogs({
        machineId: m.id,
        dateFrom: from || undefined,
        dateTo: to || undefined,
      });
      setMachineActivityLogs(logs);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load machine activity.");
    } finally {
      setLoadingMachineActivity(false);
    }
  }

  async function handleAddMachine(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const created = await createMachine({
        machineCode: machineCode.trim(),
        machineName: machineName.trim(),
        machineType: machineType.trim(),
        description: machineDesc.trim() || null,
        isActive: true,
      });
      setMachineCode("");
      setMachineName("");
      setMachineDesc("");
      setNotice(`Machine ${created.machineName} (${created.machineCode}) added.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to add machine.");
    }
  }

  async function handleToggleMachine(m: MachineRecord) {
    setError(null);
    try {
      await updateMachine(m.id, {
        machineName: m.machineName,
        machineType: m.machineType,
        description: m.description,
        isActive: !m.isActive,
      });
      setNotice(`${m.machineName} marked ${!m.isActive ? "Active" : "Inactive"}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update machine.");
    }
  }

  return (
    <div className="mx-auto max-w-[1400px] p-4 md:p-8 lg:p-10">
      <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-[0.12em] text-[#f58220]">
            Workshop Master Directory
          </p>
          <h1 className="mt-1 text-2xl font-extrabold text-[#092547] md:text-3xl">
            Workers &amp; Machines
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Maintain active quarry workers, crusher units, and heavy machinery used across daily operation logs.
          </p>
        </div>
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
          <button
            type="button"
            onClick={() => setTab("workers")}
            className={`rounded-lg px-4 py-2 text-xs font-bold ${
              tab === "workers"
                ? "bg-[#092547] text-white"
                : "text-slate-600 hover:bg-slate-50"
            }`}
          >
            Workers ({workers.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("machines")}
            className={`rounded-lg px-4 py-2 text-xs font-bold ${
              tab === "machines"
                ? "bg-[#092547] text-white"
                : "text-slate-600 hover:bg-slate-50"
            }`}
          >
            Machines ({machines.length})
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="mb-5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-700">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="mb-5 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800">
          {notice}
        </div>
      )}

      {tab === "workers" ? (
        <div className="space-y-6">
          <form
            onSubmit={handleAddWorker}
            className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-6"
          >
            <input
              type="text"
              required
              placeholder="Code (e.g. WRK-01)"
              value={workerCode}
              onChange={(e) => setWorkerCode(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="text"
              required
              placeholder="Full Name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="text"
              required
              placeholder="Designation (e.g. Operator)"
              value={designation}
              onChange={(e) => setDesignation(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="text"
              placeholder="Phone (Optional)"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="date"
              value={joinedDate}
              onChange={(e) => setJoinedDate(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="rounded-xl bg-[#f58220] px-4 py-2 text-sm font-bold text-white hover:bg-[#df7318]"
            >
              Add Worker
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <input
              type="search"
              aria-label="Search workers"
              placeholder={t("searchDirectoryPlaceholder")}
              value={workerSearch}
              onChange={(e) => setWorkerSearch(e.target.value)}
              className="min-w-[220px] flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <select
              aria-label="Filter worker status"
              value={workerStatusFilter}
              onChange={(e) => setWorkerStatusFilter(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold"
            >
              <option value="">All Statuses</option>
              <option value="ACTIVE">ACTIVE</option>
              <option value="ON_LEAVE">ON_LEAVE</option>
              <option value="INACTIVE">INACTIVE</option>
            </select>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3">Code</th>
                  <th className="px-5 py-3">Name</th>
                  <th className="px-5 py-3">Designation</th>
                  <th className="px-5 py-3">Phone</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-8 text-center text-slate-400">
                      Loading workers...
                    </td>
                  </tr>
                ) : filteredWorkers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-8 text-center text-slate-400">
                      No matching workers found.
                    </td>
                  </tr>
                ) : (
                  filteredWorkers.map((w) => (
                    <tr key={w.id}>
                      <td className="px-5 py-3 font-mono text-xs font-bold">{w.workerCode}</td>
                      <td className="px-5 py-3 font-bold text-[#092547]">{w.fullName}</td>
                      <td className="px-5 py-3 text-slate-600">{w.designation}</td>
                      <td className="px-5 py-3 text-slate-600">{w.phone ?? "-"}</td>
                      <td className="px-5 py-3">
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-700">
                          {w.employmentStatus}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openWorkerHistory(w)}
                            className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-700 hover:bg-blue-100"
                          >
                            {t("advanceHistoryBtn")}
                          </button>
                          {isOwner && (
                            <button
                              type="button"
                              onClick={() => openEditWorker(w)}
                              className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-800 hover:bg-amber-100"
                            >
                              {t("edit")}
                            </button>
                          )}
                          <select
                            aria-label={`Status for ${w.fullName}`}
                            value={w.employmentStatus}
                            onChange={(e) =>
                              void handleWorkerStatus(w, e.target.value as EmploymentStatus)
                            }
                            className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-semibold"
                          >
                            <option value="ACTIVE">ACTIVE</option>
                            <option value="ON_LEAVE">ON_LEAVE</option>
                            <option value="INACTIVE">INACTIVE</option>
                          </select>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <form
            onSubmit={handleAddMachine}
            className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-5"
          >
            <input
              type="text"
              required
              placeholder="Code (e.g. JAW-01)"
              value={machineCode}
              onChange={(e) => setMachineCode(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="text"
              required
              placeholder="Machine Name"
              value={machineName}
              onChange={(e) => setMachineName(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <select
              value={machineType}
              onChange={(e) => setMachineType(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="CRUSHER">CRUSHER</option>
              <option value="SCREEN">SCREEN</option>
              <option value="LOADER">LOADER</option>
              <option value="EXCAVATOR">EXCAVATOR</option>
              <option value="GENERATOR">GENERATOR</option>
              <option value="OTHER">OTHER</option>
            </select>
            <input
              type="text"
              placeholder="Notes (Optional)"
              value={machineDesc}
              onChange={(e) => setMachineDesc(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="rounded-xl bg-[#f58220] px-4 py-2 text-sm font-bold text-white hover:bg-[#df7318]"
            >
              Add Machine
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <input
              type="search"
              aria-label="Search machines"
              placeholder={t("searchDirectoryPlaceholder")}
              value={machineSearch}
              onChange={(e) => setMachineSearch(e.target.value)}
              className="min-w-[220px] flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3">Code</th>
                  <th className="px-5 py-3">Machine Name</th>
                  <th className="px-5 py-3">Type</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-slate-400">
                      Loading machines...
                    </td>
                  </tr>
                ) : filteredMachines.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-slate-400">
                      No matching machines found.
                    </td>
                  </tr>
                ) : (
                  filteredMachines.map((m) => (
                    <tr key={m.id}>
                      <td className="px-5 py-3 font-mono text-xs font-bold">{m.machineCode}</td>
                      <td className="px-5 py-3 font-bold text-[#092547]">{m.machineName}</td>
                      <td className="px-5 py-3 text-slate-600">{m.machineType}</td>
                      <td className="px-5 py-3">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            m.isActive
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-slate-100 text-slate-500"
                          }`}
                        >
                          {m.isActive ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void loadMachineActivity(m, machineDateFrom, machineDateTo)}
                            className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-bold text-blue-700 hover:bg-blue-100"
                          >
                            {t("advanceHistoryBtn")}
                          </button>
                          {isOwner && (
                            <button
                              type="button"
                              onClick={() => openEditMachine(m)}
                              className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-800 hover:bg-amber-100"
                            >
                              {t("edit")}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleToggleMachine(m)}
                            className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-bold text-[#092547] hover:bg-slate-50"
                          >
                            {m.isActive ? "Deactivate" : "Reactivate"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Owner Edit Worker Modal */}
      {editingWorker && isOwner && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("editWorkerTitle")}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#092547]/55 p-4 backdrop-blur-sm"
        >
          <form
            onSubmit={handleSaveEditWorker}
            className="w-full max-w-lg space-y-3 rounded-2xl bg-white p-6 shadow-2xl text-xs"
          >
            <h3 className="text-base font-extrabold text-[#092547]">
              {t("editWorkerTitle")} — {editingWorker.workerCode}
            </h3>
            <label className="block font-bold text-slate-600">
              Full Name
              <input
                type="text"
                required
                value={editWorkerName}
                onChange={(e) => setEditWorkerName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block font-bold text-slate-600">
              Designation
              <input
                type="text"
                required
                value={editWorkerDesig}
                onChange={(e) => setEditWorkerDesig(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block font-bold text-slate-600">
                Phone
                <input
                  type="text"
                  value={editWorkerPhone}
                  onChange={(e) => setEditWorkerPhone(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </label>
              <label className="block font-bold text-slate-600">
                Status
                <select
                  value={editWorkerStatus}
                  onChange={(e) => setEditWorkerStatus(e.target.value as EmploymentStatus)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="ON_LEAVE">ON_LEAVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                </select>
              </label>
            </div>
            <label className="block font-bold text-slate-600">
              Notes
              <textarea
                rows={2}
                value={editWorkerNotes}
                onChange={(e) => setEditWorkerNotes(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingWorker(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 font-bold text-slate-600"
              >
                {t("cancel")}
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[#f58220] px-4 py-2 font-bold text-white"
              >
                {t("save")}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Worker History Modal */}
      {workerHistoryTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${t("workerHistoryTitle")} ${workerHistoryTarget.fullName}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#092547]/55 p-4 backdrop-blur-sm"
        >
          <div className="max-h-[85vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[#092547]">
                {t("workerHistoryTitle")} — {workerHistoryTarget.fullName} ({workerHistoryTarget.workerCode})
              </h3>
              <button
                type="button"
                onClick={() => setWorkerHistoryTarget(null)}
                className="rounded-xl border border-slate-300 px-3 py-1 font-bold text-slate-600"
              >
                {t("close")}
              </button>
            </div>
            {loadingWorkerHistory || !workerHistoryData ? (
              <p className="text-slate-500">{t("loading")}</p>
            ) : (
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="font-bold text-[#092547]">Compensation Configuration</div>
                  {workerHistoryData.compensationProfile ? (
                    <p className="mt-1 text-slate-700">
                      {workerHistoryData.compensationProfile.payArrangement} · Base:{" "}
                      {workerHistoryData.compensationProfile.baseRate
                        ? formatLkr(workerHistoryData.compensationProfile.baseRate)
                        : "Manual"}{" "}
                      · Effective {workerHistoryData.compensationProfile.effectiveFrom}
                    </p>
                  ) : (
                    <p className="mt-1 text-slate-500">Manual / unconfigured</p>
                  )}
                </div>
                <div>
                  <div className="mb-1 font-bold text-[#092547]">
                    Recent Attendance ({workerHistoryData.recentAttendance.length})
                  </div>
                  <ul className="space-y-1">
                    {workerHistoryData.recentAttendance.slice(0, 10).map((a) => (
                      <li key={a.id} className="flex justify-between rounded-lg bg-slate-50 px-3 py-1.5">
                        <span>
                          {a.workDate} ({a.startTime}-{a.endTime}) · {a.hoursWorked}h
                        </span>
                        <span className="font-bold">
                          {a.approvalStatus}
                          {a.isSuperseded ? ` (${t("supersededBadge")})` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="mb-1 font-bold text-[#092547]">
                    Salary Advances ({workerHistoryData.advances.length})
                  </div>
                  <ul className="space-y-1">
                    {workerHistoryData.advances.slice(0, 10).map((adv) => (
                      <li key={adv.id} className="flex justify-between rounded-lg bg-slate-50 px-3 py-1.5">
                        <span>
                          {adv.advanceNumber} · {adv.advanceDate} · {adv.reason}
                        </span>
                        <span className="font-bold">{formatLkr(adv.effectiveAmount)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="mb-1 font-bold text-[#092547]">
                    Payroll Entries ({workerHistoryData.payrollEntries.length})
                  </div>
                  <ul className="space-y-1">
                    {workerHistoryData.payrollEntries.slice(0, 10).map((pe) => (
                      <li key={pe.id} className="flex justify-between rounded-lg bg-slate-50 px-3 py-1.5">
                        <span>
                          {pe.periodLabel} ({pe.startDate}..{pe.endDate}) · {pe.status}
                        </span>
                        <span className="font-bold">Net {formatLkr(pe.netPayable)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Owner Edit Machine Modal */}
      {editingMachine && isOwner && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("editMachineTitle")}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#092547]/55 p-4 backdrop-blur-sm"
        >
          <form
            onSubmit={handleSaveEditMachine}
            className="w-full max-w-lg space-y-3 rounded-2xl bg-white p-6 shadow-2xl text-xs"
          >
            <h3 className="text-base font-extrabold text-[#092547]">
              {t("editMachineTitle")} — {editingMachine.machineCode}
            </h3>
            <label className="block font-bold text-slate-600">
              Machine Name
              <input
                type="text"
                required
                value={editMachineName}
                onChange={(e) => setEditMachineName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block font-bold text-slate-600">
              Type
              <input
                type="text"
                required
                value={editMachineType}
                onChange={(e) => setEditMachineType(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block font-bold text-slate-600">
              Description
              <textarea
                rows={2}
                value={editMachineDesc}
                onChange={(e) => setEditMachineDesc(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingMachine(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 font-bold text-slate-600"
              >
                {t("cancel")}
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[#f58220] px-4 py-2 font-bold text-white"
              >
                {t("save")}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Machine Activity History Modal */}
      {machineActivityTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${t("machineActivityTitle")} ${machineActivityTarget.machineName}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#092547]/55 p-4 backdrop-blur-sm"
        >
          <div className="max-h-[85vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[#092547]">
                {t("machineActivityTitle")} — {machineActivityTarget.machineName}
              </h3>
              <button
                type="button"
                onClick={() => setMachineActivityTarget(null)}
                className="rounded-xl border border-slate-300 px-3 py-1 font-bold text-slate-600"
              >
                {t("close")}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                aria-label="Machine Activity Date From"
                value={machineDateFrom}
                onChange={(e) => setMachineDateFrom(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
              <input
                type="date"
                aria-label="Machine Activity Date To"
                value={machineDateTo}
                onChange={(e) => setMachineDateTo(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
              <button
                type="button"
                onClick={() =>
                  void loadMachineActivity(machineActivityTarget, machineDateFrom, machineDateTo)
                }
                className="rounded-lg bg-[#092547] px-3 py-1.5 font-bold text-white"
              >
                {t("filter")}
              </button>
            </div>
            {loadingMachineActivity ? (
              <p className="text-slate-500">{t("loading")}</p>
            ) : machineActivityLogs.length === 0 ? (
              <p className="text-slate-500">No machine logs found for selected dates.</p>
            ) : (
              <ul className="space-y-1.5">
                {machineActivityLogs.map((l) => (
                  <li key={l.id} className="flex justify-between rounded-lg bg-slate-50 px-3 py-2">
                    <span>
                      {l.workDate} ({l.startTime}-{l.endTime}) · {l.netOperatingHours}h net ·{" "}
                      {l.operatorWorkerName ?? "No operator"}
                    </span>
                    <span className="font-bold">
                      {l.approvalStatus}
                      {l.isSuperseded ? ` (${t("supersededBadge")})` : ""}
                    </span>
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

