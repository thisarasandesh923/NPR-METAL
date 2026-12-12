import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import pg from "pg";
import { createApp } from "../app.js";
import type { SecurityConfig } from "../config/securityConfig.js";
import { hashPassword } from "../modules/auth/password.js";

const { Pool } = pg;

function getVerifiedLocalTestUrl(): string {
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) {
    throw new Error("SAFETY ABORT: TEST_DATABASE_URL is not set.");
  }
  if (testUrl.toLowerCase().includes("supabase")) {
    throw new Error("SAFETY ABORT: TEST_DATABASE_URL references Supabase.");
  }
  const parsed = new URL(testUrl);
  if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    throw new Error("SAFETY ABORT: Host must be local.");
  }
  const approvedPort = process.env.NPR_TEST_APPROVED_PORT?.trim() || "55432";
  if (parsed.port !== approvedPort || parsed.pathname !== "/npr_test_db") {
    throw new Error(
      `SAFETY ABORT: Target must be 127.0.0.1:${approvedPort}/npr_test_db.`
    );
  }
  return testUrl;
}

const TEST_URL = getVerifiedLocalTestUrl();
const adminPool = new Pool({ connectionString: TEST_URL, max: 6 });
let appUserPool: pg.Pool;

function extractCookie(setCookieHeader: string | null): string {
  assert.ok(setCookieHeader, "Expected Set-Cookie header");
  return setCookieHeader.split(";")[0];
}

function buildConfig(): SecurityConfig {
  return {
    isProduction: false,
    allowedOrigins: new Set(["http://localhost:5173"]),
    cookieSecure: false,
    trustProxy: 1,
    sessionIdleTtlMs: 30 * 60 * 1000,
    sessionMaxLifetimeMs: 12 * 60 * 60 * 1000,
    sessionRenewThresholdMs: 15 * 60 * 1000,
    loginRateLimitMaxFailures: 5,
    loginRateLimitWindowMs: 15 * 60 * 1000,
  };
}

describe("Stage 10 — Payroll & Operational Management (PG 17 + npr_app_user)", () => {
  const suffix = randomUUID().slice(0, 8);
  const ownerUsername = `s10_owner_${suffix}`;
  const cashierUsername = `s10_cashier_${suffix}`;
  const pwd = "Stage10OpsPayrollPwd!2026";
  const appPwd = process.env.TEST_APP_USER_PASSWORD?.trim() || "npr_app_local_test";

  let server: Server;
  let baseUrl = "";
  let ownerCookie = "";
  let cashierCookie = "";
  let materialId = 0;

  async function api(
    cookie: string,
    method: string,
    path: string,
    body?: unknown
  ): Promise<{ status: number; json: any; headers: Headers }> {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        "X-Requested-With": "XMLHttpRequest",
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json, headers: res.headers };
  }

  before(async () => {
    const parsed = new URL(TEST_URL);
    const appUserUrl = `postgresql://npr_app_user:${appPwd}@${parsed.hostname}:${parsed.port}${parsed.pathname}`;
    appUserPool = new Pool({ connectionString: appUserUrl, max: 12 });

    const ownerHash = await hashPassword(pwd);
    const cashierHash = await hashPassword(pwd);

    await adminPool.query(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage10 Owner', 'OWNER', true)`,
      [ownerUsername, ownerHash]
    );
    await adminPool.query(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Stage10 Cashier', 'CASHIER', true)`,
      [cashierUsername, cashierHash]
    );

    const matRes = await adminPool.query<{ id: number }>(
      `SELECT id FROM public.materials WHERE is_active = true ORDER BY id ASC LIMIT 1`
    );
    assert.ok(matRes.rows[0], "Expected an active material");
    materialId = Number(matRes.rows[0].id);

    const app = createApp({ pool: appUserPool, securityConfig: buildConfig() });
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const loginOwner = await api("", "POST", "/api/auth/login", {
      username: ownerUsername,
      password: pwd,
    });
    assert.equal(loginOwner.status, 200);
    ownerCookie = extractCookie(loginOwner.headers.get("set-cookie"));

    const loginCashier = await api("", "POST", "/api/auth/login", {
      username: cashierUsername,
      password: pwd,
    });
    assert.equal(loginCashier.status, 200);
    cashierCookie = extractCookie(loginCashier.headers.get("set-cookie"));
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await appUserPool.end();
    await adminPool.end();
  });

  it("1. Employee management: registration, search/status filters, update, history preservation, and Cashier RBAC", async () => {
    const code = `S10-W-${suffix.slice(0, 4)}`;
    // Cashier cannot create worker
    const cashierCreate = await api(cashierCookie, "POST", "/api/workers", {
      workerCode: code,
      fullName: "Blocked Worker",
      designation: "Operator",
    });
    assert.equal(cashierCreate.status, 403);

    // Owner creates worker
    const ownerCreate = await api(ownerCookie, "POST", "/api/workers", {
      workerCode: code,
      fullName: `Kamal Perera ${suffix}`,
      phone: "0771122334",
      designation: "Crusher Operator",
      joinedDate: "2026-01-15",
      employmentStatus: "ACTIVE",
    });
    assert.equal(ownerCreate.status, 201);
    const workerId = Number(ownerCreate.json.data.worker.id);

    // Cashier cannot update worker
    const cashierUpdate = await api(cashierCookie, "PUT", `/api/workers/${workerId}`, {
      fullName: "Tampered",
      designation: "Operator",
      employmentStatus: "INACTIVE",
    });
    assert.equal(cashierUpdate.status, 403);

    // Owner updates worker designation
    const ownerUpdate = await api(ownerCookie, "PUT", `/api/workers/${workerId}`, {
      fullName: `Kamal Perera ${suffix}`,
      phone: "0771122334",
      designation: "Senior Crusher Operator",
      joinedDate: "2026-01-15",
      employmentStatus: "ACTIVE",
    });
    assert.equal(ownerUpdate.status, 200);
    assert.equal(ownerUpdate.json.data.worker.designation, "Senior Crusher Operator");

    // Search & status filtering
    const searchRes = await api(
      cashierCookie,
      "GET",
      `/api/workers?includeInactive=true&search=${encodeURIComponent(code)}&status=ACTIVE`
    );
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.json.data.workers.length, 1);
    assert.equal(searchRes.json.data.workers[0].id, workerId);

    // Historical relationship view
    const historyRes = await api(cashierCookie, "GET", `/api/workers/${workerId}/history`);
    assert.equal(historyRes.status, 200);
    assert.equal(historyRes.json.data.history.worker.id, workerId);
    assert.ok(Array.isArray(historyRes.json.data.history.recentAttendance));
    assert.ok(Array.isArray(historyRes.json.data.history.advances));
    assert.ok(Array.isArray(historyRes.json.data.history.payrollEntries));
  });

  it("2. Attendance duplicate rejection, Owner VOID/REPLACEMENT correction, and settled-payroll 409 block", async () => {
    const wRes = await api(ownerCookie, "POST", "/api/workers", {
      workerCode: `S10-ATT-${suffix.slice(0, 4)}`,
      fullName: `Attendance Worker ${suffix}`,
      designation: "Loader",
      employmentStatus: "ACTIVE",
    });
    assert.equal(wRes.status, 201);
    const workerId = Number(wRes.json.data.worker.id);

    // Create + submit + approve attendance 08:00-18:00 (60m break = 9h) on 2026-04-02
    const att1 = await api(cashierCookie, "POST", "/api/attendance", {
      workDate: "2026-04-02",
      workerId,
      startTime: "08:00",
      endTime: "18:00",
      crossesMidnight: false,
      breakMinutes: 60,
      overtimeHours: "0.00",
    });
    assert.equal(att1.status, 201);
    const att1Id = Number(att1.json.data.attendance.id);

    // Overlapping attendance on same date must be rejected (409)
    const overlapAtt = await api(cashierCookie, "POST", "/api/attendance", {
      workDate: "2026-04-02",
      workerId,
      startTime: "10:00",
      endTime: "15:00",
      crossesMidnight: false,
      breakMinutes: 0,
      overtimeHours: "0.00",
    });
    assert.equal(overlapAtt.status, 409);

    const sub1 = await api(cashierCookie, "POST", `/api/attendance/${att1Id}/submit`, {
      expectedVersion: att1.json.data.attendance.version,
    });
    assert.equal(sub1.status, 200);

    const app1 = await api(ownerCookie, "POST", `/api/attendance/${att1Id}/review`, {
      decision: "APPROVED",
      expectedVersion: sub1.json.data.attendance.version,
    });
    assert.equal(app1.status, 200);

    // Cashier cannot correct approved attendance
    const cashierCorr = await api(cashierCookie, "POST", `/api/attendance/${att1Id}/correct`, {
      correctionType: "VOID",
      reason: "Cashier attempt to void approved attendance",
      idempotencyKey: randomUUID(),
    });
    assert.equal(cashierCorr.status, 403);

    // Owner replaces approved attendance with 08:00-19:00 (60m break = 10h)
    const corrKey = randomUUID();
    const ownerCorr = await api(ownerCookie, "POST", `/api/attendance/${att1Id}/correct`, {
      correctionType: "REPLACEMENT",
      reason: "Correcting shift end time from 18:00 to 19:00",
      idempotencyKey: corrKey,
      replacement: {
        workDate: "2026-04-02",
        workerId,
        startTime: "08:00",
        endTime: "19:00",
        crossesMidnight: false,
        breakMinutes: 60,
        overtimeHours: "0.00",
      },
    });
    assert.equal(ownerCorr.status, 201);
    assert.equal(ownerCorr.json.data.originalAttendance.isSuperseded, true);
    const replId = Number(ownerCorr.json.data.replacementAttendance.id);
    assert.equal(ownerCorr.json.data.replacementAttendance.hoursWorked, "10.00");

    // Idempotency replay returns same correction without creating another row
    const replayCorr = await api(ownerCookie, "POST", `/api/attendance/${att1Id}/correct`, {
      correctionType: "REPLACEMENT",
      reason: "Correcting shift end time from 18:00 to 19:00",
      idempotencyKey: corrKey,
      replacement: {
        workDate: "2026-04-02",
        workerId,
        startTime: "08:00",
        endTime: "19:00",
        crossesMidnight: false,
        breakMinutes: 60,
        overtimeHours: "0.00",
      },
    });
    assert.ok(replayCorr.status === 200 || replayCorr.status === 201);
    assert.equal(replayCorr.json.data.replayed, true);
    assert.equal(Number(replayCorr.json.data.replacementAttendance.id), replId);

    // Set up hourly rate 5000.00 -> 10h = 50,000.00 gross, advance 5,000.00 -> 45,000.00 net
    const compRes = await api(ownerCookie, "PUT", "/api/payroll/compensation", {
      workerId,
      payArrangement: "HOURLY",
      baseRate: "5000.00",
      overtimeHourlyRate: "0.00",
      effectiveFrom: "2026-04-01",
      reason: "Stage 10 hourly rate setup for exact payroll test",
    });
    assert.equal(compRes.status, 200);

    const advRes = await api(cashierCookie, "POST", "/api/payroll/advances", {
      workerId,
      advanceDate: "2026-04-02",
      amount: "5000.00",
      reason: "Midweek cash advance",
      idempotencyKey: randomUUID(),
    });
    assert.equal(advRes.status, 201);

    const periodRes = await api(ownerCookie, "POST", "/api/payroll/periods", {
      periodLabel: `Stage10-Exact-${suffix}`,
      startDate: "2026-04-01",
      endDate: "2026-04-05",
    });
    assert.equal(periodRes.status, 201);
    const periodId = Number(periodRes.json.data.period.id);

    const prepRes = await api(ownerCookie, "POST", `/api/payroll/periods/${periodId}/prepare`, {});
    assert.equal(prepRes.status, 200);
    const entry = prepRes.json.data.entries.find((e: any) => Number(e.workerId) === workerId);
    assert.ok(entry, "Expected prepared payroll entry for worker");
    // Only replacement 10h attendance is included (superseded 9h attendance is excluded!)
    assert.equal(entry.approvedRegularHours, "10.00");
    assert.equal(entry.grossPay, "50000.00");
    assert.equal(entry.advanceDeduction, "5000.00");
    assert.equal(entry.netPayable, "45000.00");

    // Cashier cannot approve payroll entry
    const cashierApprove = await api(
      cashierCookie,
      "POST",
      `/api/payroll/entries/${entry.id}/approve`,
      { expectedVersion: entry.version }
    );
    assert.equal(cashierApprove.status, 403);

    // Owner approves payroll entry
    const ownerApprove = await api(
      ownerCookie,
      "POST",
      `/api/payroll/entries/${entry.id}/approve`,
      { expectedVersion: entry.version }
    );
    assert.equal(ownerApprove.status, 200);
    assert.equal(ownerApprove.json.data.entry.status, "APPROVED");

    // Now that payroll covering 2026-04-02 is APPROVED, correcting replacement attendance must be blocked (409)
    const blockedAttCorr = await api(ownerCookie, "POST", `/api/attendance/${replId}/correct`, {
      correctionType: "VOID",
      reason: "Attempt to void attendance after payroll approval",
      idempotencyKey: randomUUID(),
    });
    assert.equal(blockedAttCorr.status, 409);

    // Before salary settlement: only Rs. 5,000 advance is a cash outflow (45,000 unpaid liability excluded)
    const beforeReport = await api(
      ownerCookie,
      "GET",
      "/api/reports/financial?preset=custom&dateFrom=2026-04-02&dateTo=2026-04-02"
    );
    assert.equal(beforeReport.status, 200);
    assert.equal(beforeReport.json.data.financial.expenses.salaryAdvances, "5000.00");
    assert.equal(beforeReport.json.data.financial.expenses.salaryPayments, "0.00");
    assert.equal(beforeReport.json.data.financial.cashFlow.netCashFlow, "-5000.00");

    // Settle remaining Rs. 45,000.00 salary payment
    const salPayKey = randomUUID();
    const payRes = await api(cashierCookie, "POST", `/api/payroll/entries/${entry.id}/payments`, {
      paymentDate: "2026-04-02",
      amount: "45000.00",
      paymentMethod: "CASH",
      idempotencyKey: salPayKey,
    });
    assert.equal(payRes.status, 201);

    // Duplicate payment with a new key is rejected (409 / 422 - zero balance remaining)
    const dupPay = await api(cashierCookie, "POST", `/api/payroll/entries/${entry.id}/payments`, {
      paymentDate: "2026-04-02",
      amount: "100.00",
      paymentMethod: "CASH",
      idempotencyKey: randomUUID(),
    });
    assert.ok(dupPay.status === 409 || dupPay.status === 422);

    // Retry with same idempotencyKey replays safely without duplicate cash outflow
    const replayPay = await api(cashierCookie, "POST", `/api/payroll/entries/${entry.id}/payments`, {
      paymentDate: "2026-04-02",
      amount: "45000.00",
      paymentMethod: "CASH",
      idempotencyKey: salPayKey,
    });
    assert.ok(replayPay.status === 200 || replayPay.status === 201);

    // After full settlement: total salary-related cash outflows = Rs. 50,000.00 (not 55,000.00)
    const afterReport = await api(
      ownerCookie,
      "GET",
      "/api/reports/financial?preset=custom&dateFrom=2026-04-02&dateTo=2026-04-02"
    );
    assert.equal(afterReport.status, 200);
    assert.equal(afterReport.json.data.financial.expenses.salaryAdvances, "5000.00");
    assert.equal(afterReport.json.data.financial.expenses.salaryPayments, "45000.00");
    assert.equal(afterReport.json.data.financial.cashFlow.netCashFlow, "-50000.00");
  });

  it("3. Concurrent payroll approval vs worker advance correction maintains consistent approved payroll", async () => {
    const wRes = await api(ownerCookie, "POST", "/api/workers", {
      workerCode: `S10-CON-${suffix.slice(0, 4)}`,
      fullName: `Concurrent Worker ${suffix}`,
      designation: "Helper",
      employmentStatus: "ACTIVE",
    });
    assert.equal(wRes.status, 201);
    const workerId = Number(wRes.json.data.worker.id);

    await api(ownerCookie, "PUT", "/api/payroll/compensation", {
      workerId,
      payArrangement: "DAILY",
      baseRate: "4000.00",
      overtimeHourlyRate: "0.00",
      effectiveFrom: "2026-05-01",
      reason: "Concurrent lock test daily rate",
    });

    const att = await api(cashierCookie, "POST", "/api/attendance", {
      workDate: "2026-05-02",
      workerId,
      startTime: "08:00",
      endTime: "17:00",
      crossesMidnight: false,
      breakMinutes: 60,
      overtimeHours: "0.00",
    });
    assert.equal(att.status, 201);
    const sub = await api(cashierCookie, "POST", `/api/attendance/${att.json.data.attendance.id}/submit`, {
      expectedVersion: att.json.data.attendance.version,
    });
    await api(ownerCookie, "POST", `/api/attendance/${att.json.data.attendance.id}/review`, {
      decision: "APPROVED",
      expectedVersion: sub.json.data.attendance.version,
    });

    const adv = await api(cashierCookie, "POST", "/api/payroll/advances", {
      workerId,
      advanceDate: "2026-05-02",
      amount: "1000.00",
      reason: "Advance for concurrent test",
      idempotencyKey: randomUUID(),
    });
    assert.equal(adv.status, 201);
    const advanceId = Number(adv.json.data.advance.id);

    const period = await api(ownerCookie, "POST", "/api/payroll/periods", {
      periodLabel: `Stage10-Concurrent-${suffix}`,
      startDate: "2026-05-01",
      endDate: "2026-05-05",
    });
    const periodId = Number(period.json.data.period.id);
    const prep = await api(ownerCookie, "POST", `/api/payroll/periods/${periodId}/prepare`, {});
    const entry = prep.json.data.entries.find((e: any) => Number(e.workerId) === workerId);
    assert.ok(entry);

    // Race approveEntry vs adjustWorkerAdvance concurrently
    const [approveResult, adjustResult] = await Promise.all([
      api(ownerCookie, "POST", `/api/payroll/entries/${entry.id}/approve`, {
        expectedVersion: entry.version,
      }),
      api(ownerCookie, "POST", `/api/payroll/advances/${advanceId}/adjust`, {
        adjustmentType: "VOID",
        reason: "Concurrent void attempt against payroll approval",
        idempotencyKey: randomUUID(),
      }),
    ]);

    assert.equal(approveResult.status, 200);
    // Advisory lock serializes them: either approve won first (adjust rejected 409 because settled),
    // or adjust won first (approve ran after and entry advanceDeduction reflects adjusted advance = 0.00).
    const entriesAfter = await api(ownerCookie, "GET", `/api/payroll/periods/${periodId}/entries`);
    const finalEntry = entriesAfter.json.data.entries.find((e: any) => Number(e.id) === Number(entry.id));
    if (adjustResult.status === 409) {
      assert.equal(finalEntry.advanceDeduction, "1000.00");
      assert.equal(finalEntry.netPayable, "3000.00");
    } else {
      assert.equal(adjustResult.status, 200);
      assert.equal(finalEntry.advanceDeduction, "0.00");
      assert.equal(finalEntry.netPayable, "4000.00");
    }
  });

  it("4. Machine management & Production duplicate prevention + Owner approved-record corrections", async () => {
    const mCode = `S10-M-${suffix.slice(0, 4)}`;
    // Cashier cannot register machine
    const cashierMach = await api(cashierCookie, "POST", "/api/machines", {
      machineCode: mCode,
      machineName: "Blocked Machine",
      machineType: "CRUSHER",
    });
    assert.equal(cashierMach.status, 403);

    const ownerMach = await api(ownerCookie, "POST", "/api/machines", {
      machineCode: mCode,
      machineName: `Primary Jaw ${suffix}`,
      machineType: "CRUSHER",
      isActive: true,
    });
    assert.equal(ownerMach.status, 201);
    const machineId = Number(ownerMach.json.data.machine.id);

    const searchMach = await api(
      cashierCookie,
      "GET",
      `/api/machines?includeInactive=true&search=${encodeURIComponent(mCode)}`
    );
    assert.equal(searchMach.status, 200);
    assert.equal(searchMach.json.data.machines.length, 1);

    // Machine log draft -> submit -> approve -> Owner VOID correction
    const mlDraft = await api(cashierCookie, "POST", "/api/machine-logs", {
      workDate: "2026-04-03",
      machineId,
      startTime: "08:00",
      endTime: "16:00",
      crossesMidnight: false,
      downtimeMinutes: 30,
      downtimeReason: "Scheduled crusher lubrication",
    });
    assert.equal(mlDraft.status, 201);
    const mlId = Number(mlDraft.json.data.machineLog.id);
    const mlSub = await api(cashierCookie, "POST", `/api/machine-logs/${mlId}/submit`, {
      expectedVersion: mlDraft.json.data.machineLog.version,
    });
    await api(ownerCookie, "POST", `/api/machine-logs/${mlId}/review`, {
      decision: "APPROVED",
      expectedVersion: mlSub.json.data.machineLog.version,
    });

    const mlCashierCorr = await api(cashierCookie, "POST", `/api/machine-logs/${mlId}/correct`, {
      correctionType: "VOID",
      reason: "Cashier should be denied",
      idempotencyKey: randomUUID(),
    });
    assert.equal(mlCashierCorr.status, 403);

    const mlOwnerCorr = await api(ownerCookie, "POST", `/api/machine-logs/${mlId}/correct`, {
      correctionType: "VOID",
      reason: "Logged against wrong crusher unit",
      idempotencyKey: randomUUID(),
    });
    assert.equal(mlOwnerCorr.status, 201);
    assert.equal(mlOwnerCorr.json.data.originalMachineLog.isSuperseded, true);

    // Production draft + duplicate rejection + approved REPLACEMENT correction
    const prod1 = await api(cashierCookie, "POST", "/api/production", {
      productionDate: "2026-04-03",
      materialId,
      machineId,
      shiftLabel: "DAY",
      quantityProduced: "42.500",
    });
    assert.equal(prod1.status, 201);
    const prodId = Number(prod1.json.data.productionLog.id);

    const dupProd = await api(cashierCookie, "POST", "/api/production", {
      productionDate: "2026-04-03",
      materialId,
      machineId,
      shiftLabel: "day",
      quantityProduced: "10.000",
    });
    assert.equal(dupProd.status, 409);

    const prodSub = await api(cashierCookie, "POST", `/api/production/${prodId}/submit`, {
      expectedVersion: prod1.json.data.productionLog.version,
    });
    await api(ownerCookie, "POST", `/api/production/${prodId}/review`, {
      decision: "APPROVED",
      expectedVersion: prodSub.json.data.productionLog.version,
    });

    const prodCashierCorr = await api(cashierCookie, "POST", `/api/production/${prodId}/correct`, {
      correctionType: "VOID",
      reason: "Cashier should be denied",
      idempotencyKey: randomUUID(),
    });
    assert.equal(prodCashierCorr.status, 403);

    const prodOwnerCorr = await api(ownerCookie, "POST", `/api/production/${prodId}/correct`, {
      correctionType: "REPLACEMENT",
      reason: "Adjusted loader bucket count to 45.000 m3",
      idempotencyKey: randomUUID(),
      replacement: {
        productionDate: "2026-04-03",
        materialId,
        machineId,
        shiftLabel: "DAY",
        quantityProduced: "45.000",
      },
    });
    assert.equal(prodOwnerCorr.status, 201);
    assert.equal(prodOwnerCorr.json.data.originalProductionLog.isSuperseded, true);
    assert.equal(prodOwnerCorr.json.data.replacementProductionLog.quantityProduced, "45.000");
  });
});
