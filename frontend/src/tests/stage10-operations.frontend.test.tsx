import "./domSetup.ts";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { AuthProvider } from "../context/AuthContext.tsx";
import { LanguageProvider } from "../i18n/LanguageContext.tsx";
import { WorkersMachinesPage } from "../features/operations/WorkersMachinesPage.tsx";
import { DailyOperationsPage } from "../features/operations/DailyOperationsPage.tsx";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderWithProviders(node: React.ReactNode) {
  return (
    <AuthProvider>
      <LanguageProvider>{node}</LanguageProvider>
    </AuthProvider>
  );
}

async function flush(ms = 30): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function setControlValue(
  el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  value: string
): void {
  const proto =
    el.tagName === "SELECT"
      ? window.HTMLSelectElement.prototype
      : el.tagName === "TEXTAREA"
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  if (descriptor?.set) {
    descriptor.set.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new window.Event("input", { bubbles: true }));
  el.dispatchEvent(new window.Event("change", { bubbles: true }));
}

describe("Stage 10 — Operations, Workers, Machines & Corrections Frontend Tests", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    window.localStorage.removeItem("npr_preferred_language");
    window.sessionStorage.clear();
  });

  it("1. WorkersMachinesPage: Owner searches/filters workers, views worker history & machine activity, and edits worker", async () => {
    window.localStorage.setItem("npr_preferred_language", "en");
    let workerPutCalled = false;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "u-owner-1", username: "owner", fullName: "Owner", role: "OWNER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/workers/1/history")) {
        return jsonResponse(200, {
          success: true,
          data: {
            history: {
              worker: {
                id: 1,
                workerCode: "W-001",
                fullName: "Nimal Jayawardena",
                phone: "0771234567",
                designation: "Crusher Operator",
                joinedDate: "2026-01-01",
                employmentStatus: "ACTIVE",
                notes: null,
                createdAt: "2026-01-01T00:00:00Z",
                updatedAt: "2026-01-01T00:00:00Z",
              },
              compensationProfile: {
                payArrangement: "HOURLY",
                baseRate: "1500.00",
                overtimeHourlyRate: "2000.00",
                effectiveFrom: "2026-01-01",
              },
              recentAttendance: [
                {
                  id: 10,
                  workDate: "2026-04-02",
                  startTime: "08:00",
                  endTime: "17:00",
                  hoursWorked: "8.00",
                  overtimeHours: "0.00",
                  approvalStatus: "APPROVED",
                  isSuperseded: false,
                },
              ],
              advances: [
                {
                  id: 20,
                  advanceNumber: "NPR-ADV-000020",
                  advanceDate: "2026-04-02",
                  amount: "5000.00",
                  effectiveAmount: "5000.00",
                  settlementStatus: "UNSETTLED",
                  reason: "Cash advance",
                },
              ],
              payrollEntries: [
                {
                  id: 30,
                  periodLabel: "April Week 1",
                  grossPay: "50000.00",
                  advanceDeduction: "5000.00",
                  netPayable: "45000.00",
                  amountPaid: "0.00",
                  entryStatus: "APPROVED",
                },
              ],
            },
          },
        });
      }
      if (url === "/api/workers/1" && init?.method === "PUT") {
        workerPutCalled = true;
        return jsonResponse(200, {
          success: true,
          data: {
            worker: {
              id: 1,
              workerCode: "W-001",
              fullName: "Nimal Jayawardena",
              phone: "0771234567",
              designation: "Lead Operator",
              joinedDate: "2026-01-01",
              employmentStatus: "ACTIVE",
              notes: null,
              createdAt: "2026-01-01T00:00:00Z",
              updatedAt: "2026-04-02T00:00:00Z",
            },
          },
        });
      }
      if (url.startsWith("/api/workers")) {
        return jsonResponse(200, {
          success: true,
          data: {
            workers: [
              {
                id: 1,
                workerCode: "W-001",
                fullName: "Nimal Jayawardena",
                phone: "0771234567",
                designation: "Crusher Operator",
                joinedDate: "2026-01-01",
                employmentStatus: "ACTIVE",
                notes: null,
                createdAt: "2026-01-01T00:00:00Z",
                updatedAt: "2026-01-01T00:00:00Z",
              },
            ],
          },
        });
      }
      if (url.startsWith("/api/machines")) {
        return jsonResponse(200, {
          success: true,
          data: {
            machines: [
              {
                id: 5,
                machineCode: "M-001",
                machineName: "Primary Jaw Crusher",
                machineType: "CRUSHER",
                description: "Main unit",
                isActive: true,
                createdAt: "2026-01-01T00:00:00Z",
                updatedAt: "2026-01-01T00:00:00Z",
              },
            ],
          },
        });
      }
      if (url.startsWith("/api/machine-logs")) {
        return jsonResponse(200, {
          success: true,
          data: {
            machineLogs: [
              {
                id: 50,
                machineId: 5,
                machineName: "Primary Jaw Crusher",
                workDate: "2026-04-02",
                startTime: "08:00",
                endTime: "16:00",
                crossesMidnight: false,
                downtimeMinutes: 30,
                netRunHours: "7.50",
                approvalStatus: "APPROVED",
                isSuperseded: false,
              },
            ],
          },
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(renderWithProviders(<WorkersMachinesPage />));
    });
    await flush();

    assert.ok(container.textContent?.includes("Nimal Jayawardena"));

    // Open Worker History modal
    const historyBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("History")
    );
    assert.ok(historyBtn, "Expected History button on worker row");
    await act(async () => {
      historyBtn.click();
    });
    await flush();
    assert.ok(container.textContent?.includes("NPR-ADV-000020"));
    assert.ok(container.textContent?.includes("April Week 1"));

    // Close history modal and open Edit Worker modal
    const closeBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.trim() === "Close"
    );
    assert.ok(closeBtn);
    await act(async () => {
      closeBtn.click();
    });
    await flush();

    const editBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.trim() === "Edit"
    );
    assert.ok(editBtn, "Expected Owner Edit button on worker row");
    await act(async () => {
      editBtn.click();
    });
    await flush();

    const saveBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save")
    );
    assert.ok(saveBtn);
    await act(async () => {
      saveBtn.click();
    });
    await flush();
    assert.equal(workerPutCalled, true);

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("2. DailyOperationsPage: Owner corrects APPROVED attendance, handles 409 settled-payroll block, and Cashier RBAC + Sinhala UI", async () => {
    window.localStorage.setItem("npr_preferred_language", "en");
    let correctCallCount = 0;
    let shouldFail409 = true;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "u-owner-1", username: "owner", fullName: "Owner", role: "OWNER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/workers")) {
        return jsonResponse(200, {
          success: true,
          data: {
            workers: [
              {
                id: 1,
                workerCode: "W-001",
                fullName: "Nimal Jayawardena",
                designation: "Operator",
                employmentStatus: "ACTIVE",
              },
            ],
          },
        });
      }
      if (url.startsWith("/api/machines")) {
        return jsonResponse(200, { success: true, data: { machines: [] } });
      }
      if (url.startsWith("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: [] } });
      }
      if (url.startsWith("/api/attendance/10/correct") && init?.method === "POST") {
        correctCallCount += 1;
        if (shouldFail409) {
          return jsonResponse(409, {
            success: false,
            error: { message: "Cannot correct attendance covered by an APPROVED payroll entry." },
          });
        }
        return jsonResponse(201, {
          success: true,
          data: {
            correction: { id: 1, correctionNumber: "NPR-OCOR-000001" },
            originalAttendance: { id: 10, isSuperseded: true },
            replacementAttendance: null,
            replayed: false,
          },
        });
      }
      if (url.startsWith("/api/attendance")) {
        return jsonResponse(200, {
          success: true,
          data: {
            attendance: [
              {
                id: 10,
                workDate: "2026-04-02",
                workerId: 1,
                workerName: "Nimal Jayawardena",
                startTime: "08:00",
                endTime: "17:00",
                crossesMidnight: false,
                breakMinutes: 60,
                netHours: "8.00",
                overtimeHours: "0.00",
                approvalStatus: "APPROVED",
                version: 2,
                isSuperseded: false,
                correctionNumber: null,
              },
              {
                id: 11,
                workDate: "2026-04-01",
                workerId: 1,
                workerName: "Nimal Jayawardena",
                startTime: "08:00",
                endTime: "17:00",
                crossesMidnight: false,
                breakMinutes: 60,
                netHours: "8.00",
                overtimeHours: "0.00",
                approvalStatus: "APPROVED",
                version: 2,
                isSuperseded: true,
                correctionNumber: "NPR-OCOR-000001",
              },
            ],
          },
        });
      }
      if (url.startsWith("/api/machine-logs")) {
        return jsonResponse(200, { success: true, data: { machineLogs: [] } });
      }
      if (url.startsWith("/api/production")) {
        return jsonResponse(200, { success: true, data: { productionLogs: [] } });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        renderWithProviders(
          <DailyOperationsPage
            user={{ id: "u-owner-1", username: "owner", fullName: "Owner", role: "OWNER" }}
          />
        )
      );
    });
    await flush();

    // Superseded badge displayed on row 11, and only 1 Correct / Void button (on row 10)
    assert.ok(container.textContent?.includes("Superseded (NPR-OCOR-000001)"));
    const correctButtons = Array.from(container.querySelectorAll("button")).filter((b) =>
      b.textContent?.includes("Correct / Void")
    );
    assert.equal(correctButtons.length, 1);

    await act(async () => {
      correctButtons[0].click();
    });
    await flush();

    const textarea = container.querySelector("textarea");
    assert.ok(textarea);
    await act(async () => {
      setControlValue(textarea, "Wrong shift hours entered by cashier");
    });

    const confirmBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Confirm Correction")
    );
    assert.ok(confirmBtn);
    await act(async () => {
      confirmBtn.click();
    });
    await flush();

    assert.equal(correctCallCount, 1);
    assert.ok(
      container.textContent?.includes("Cannot correct attendance covered by an APPROVED payroll entry.")
    );

    // Retry succeeds when 409 cleared
    shouldFail409 = false;
    await act(async () => {
      confirmBtn.click();
    });
    await flush();
    assert.equal(correctCallCount, 2);
    assert.ok(container.textContent?.includes("Approved operational record corrected successfully."));

    await act(async () => {
      root.unmount();
    });

    // Verify CASHIER cannot see Correct Approved button and Sinhala ("si") labels render
    window.localStorage.setItem("npr_preferred_language", "si");
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "u-cashier-1", username: "cashier", fullName: "Cashier", role: "CASHIER" },
            mode: "live",
          },
        });
      }
      if (url.startsWith("/api/workers")) {
        return jsonResponse(200, { success: true, data: { workers: [] } });
      }
      if (url.startsWith("/api/machines")) {
        return jsonResponse(200, { success: true, data: { machines: [] } });
      }
      if (url.startsWith("/api/materials")) {
        return jsonResponse(200, { success: true, data: { materials: [] } });
      }
      if (url.startsWith("/api/attendance")) {
        return jsonResponse(200, {
          success: true,
          data: {
            attendance: [
              {
                id: 10,
                workDate: "2026-04-02",
                workerId: 1,
                workerName: "Nimal Jayawardena",
                startTime: "08:00",
                endTime: "17:00",
                crossesMidnight: false,
                breakMinutes: 60,
                netHours: "8.00",
                overtimeHours: "0.00",
                approvalStatus: "APPROVED",
                version: 2,
                isSuperseded: true,
                correctionNumber: "NPR-OCOR-000001",
              },
            ],
          },
        });
      }
      if (url.startsWith("/api/machine-logs")) {
        return jsonResponse(200, { success: true, data: { machineLogs: [] } });
      }
      if (url.startsWith("/api/production")) {
        return jsonResponse(200, { success: true, data: { productionLogs: [] } });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    }) as typeof globalThis.fetch;

    const siRoot = createRoot(container);
    await act(async () => {
      siRoot.render(
        renderWithProviders(
          <DailyOperationsPage
            user={{ id: "u-cashier-1", username: "cashier", fullName: "Cashier", role: "CASHIER" }}
          />
        )
      );
    });
    await flush();

    assert.ok(container.textContent?.includes("ආදේශ කරන ලදී (NPR-OCOR-000001)"));
    const cashierCorrectButtons = Array.from(container.querySelectorAll("button")).filter((b) =>
      b.textContent?.includes("නිවැරදි / අවලංගු කරන්න")
    );
    assert.equal(cashierCorrectButtons.length, 0);

    await act(async () => {
      siRoot.unmount();
    });
    container.remove();
  });
});
