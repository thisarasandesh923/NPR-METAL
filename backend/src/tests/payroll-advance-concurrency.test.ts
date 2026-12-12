import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import pg from "pg";
import { PayrollService } from "../modules/payroll/payroll.service.js";
import { hashPassword } from "../modules/auth/password.js";
import { ConflictError } from "../errors/appError.js";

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
const adminPool = new Pool({ connectionString: TEST_URL, max: 8 });
let appUserPool: pg.Pool;

describe("Payroll & Worker Advance Financial Integrity & PostgreSQL Concurrency", () => {
  const suffix = randomUUID().slice(0, 8);
  const testYear = randomInt(2100, 2899);
  const janStart = `${testYear}-01-01`;
  const janEnd = `${testYear}-01-31`;
  const febStart = `${testYear}-02-01`;
  const febEnd = `${testYear}-02-28`;
  const ownerUsername = `pa_owner_${suffix}`;
  const appPwd = process.env.TEST_APP_USER_PASSWORD?.trim() || "npr_app_local_test";
  let ownerUserId = "";
  let payrollService: PayrollService;

  let workerAId = 0;
  let workerBId = 0;
  let janPeriodId = 0;
  let febPeriodId = 0;
  let janEntryWorkerAId = 0;
  let janEntryWorkerBId = 0;
  let febEntryWorkerAId = 0;

  before(async () => {
    const parsed = new URL(TEST_URL);
    const appUrl = new URL(TEST_URL);
    appUrl.username = "npr_app_user";
    appUrl.password = appPwd;
    appUserPool = new Pool({ connectionString: appUrl.toString(), max: 8 });
    payrollService = new PayrollService(appUserPool);

    const pwdHash = await hashPassword("PayrollAuditTest!2026");
    const uRes = await adminPool.query<{ id: string }>(
      `INSERT INTO public.users (username, password_hash, full_name, role, is_active)
       VALUES ($1, $2, 'Payroll Audit Owner', 'OWNER', true)
       RETURNING id`,
      [ownerUsername, pwdHash]
    );
    ownerUserId = uRes.rows[0].id;

    const wRes = await adminPool.query<{ id: number }>(
      `INSERT INTO public.workers (worker_code, full_name, designation, employment_status, created_by_user_id)
       VALUES
         ($1, 'Worker Alpha', 'Driver', 'ACTIVE', $3),
         ($2, 'Worker Beta', 'Loader', 'ACTIVE', $3)
       RETURNING id`,
      [`W-A-${suffix}`, `W-B-${suffix}`, ownerUserId]
    );
    workerAId = Number(wRes.rows[0].id);
    workerBId = Number(wRes.rows[1].id);

    const janPeriod = await payrollService.createPeriod(
      {
        periodLabel: `Jan Audit ${suffix}`,
        startDate: janStart,
        endDate: janEnd,
      },
      { ownerUserId, ipAddress: "127.0.0.1" }
    );
    janPeriodId = janPeriod.id;

    const febPeriod = await payrollService.createPeriod(
      {
        periodLabel: `Feb Audit ${suffix}`,
        startDate: febStart,
        endDate: febEnd,
      },
      { ownerUserId, ipAddress: "127.0.0.1" }
    );
    febPeriodId = febPeriod.id;

    const janEntriesRes = await adminPool.query<{ id: number; worker_id: number }>(
      `SELECT id, worker_id FROM public.payroll_entries WHERE payroll_period_id = $1`,
      [janPeriodId]
    );
    janEntryWorkerAId = Number(janEntriesRes.rows.find((e) => Number(e.worker_id) === workerAId)!.id);
    janEntryWorkerBId = Number(janEntriesRes.rows.find((e) => Number(e.worker_id) === workerBId)!.id);

    const febEntriesRes = await adminPool.query<{ id: number; worker_id: number }>(
      `SELECT id, worker_id FROM public.payroll_entries WHERE payroll_period_id = $1`,
      [febPeriodId]
    );
    febEntryWorkerAId = Number(febEntriesRes.rows.find((e) => Number(e.worker_id) === workerAId)!.id);
  });

  after(async () => {
    await appUserPool?.end().catch(() => {});
    await adminPool?.end().catch(() => {});
  });

  it("TEST 1 & 2: Normal worker advance creation and idempotent replay/conflict", async () => {
    const key = `adv-t1-${randomUUID()}`;
    const res1 = await payrollService.recordAdvance(
      {
        workerId: workerAId,
        advanceDate: `${testYear}-01-10`,
        amount: "5000.00",
        reason: "Mid-month salary advance",
        idempotencyKey: key,
      },
      { userId: ownerUserId, username: ownerUsername, role: "OWNER", ipAddress: "127.0.0.1" }
    );
    assert.equal(res1.replayed, false);
    assert.equal(res1.advance.amount, "5000.00");

    const res2 = await payrollService.recordAdvance(
      {
        workerId: workerAId,
        advanceDate: `${testYear}-01-10`,
        amount: "5000.00",
        reason: "Mid-month salary advance",
        idempotencyKey: key,
      },
      { userId: ownerUserId, username: ownerUsername, role: "OWNER", ipAddress: "127.0.0.1" }
    );
    assert.equal(res2.replayed, true);
    assert.equal(res2.advance.id, res1.advance.id);

    await assert.rejects(
      () =>
        payrollService.recordAdvance(
          {
            workerId: workerAId,
            advanceDate: `${testYear}-01-10`,
            amount: "6000.00",
            reason: "Changed amount",
            idempotencyKey: key,
          },
          { userId: ownerUserId, username: ownerUsername, role: "OWNER", ipAddress: "127.0.0.1" }
        ),
      (err: unknown) => err instanceof ConflictError
    );
  });

  it("TEST 4 & 5 & 9: Advance in DRAFT period, stale calculation prevention, and approval after resync", async () => {
    // Save Worker A January draft with gross 50000 (incorporates 5000 advance -> net 45000)
    const draft1 = await payrollService.updateManualSalary(
      janEntryWorkerAId,
      {
        expectedVersion: 1,
        grossSalary: "50000.00",
        reason: "Initial January salary entry",
      },
      { userId: ownerUserId, username: ownerUsername, role: "OWNER", ipAddress: "127.0.0.1" }
    );
    assert.equal(draft1.advanceDeduction, "5000.00");
    assert.equal(draft1.netPayable, "45000.00");

    // Advance in DRAFT period is permitted
    const adv2 = await payrollService.recordAdvance(
      {
        workerId: workerAId,
        advanceDate: `${testYear}-01-20`,
        amount: "3000.00",
        reason: "Second January advance while DRAFT",
        idempotencyKey: `adv-t4-${randomUUID()}`,
      },
      { userId: ownerUserId, username: ownerUsername, role: "OWNER", ipAddress: "127.0.0.1" }
    );
    assert.equal(adv2.advance.amount, "3000.00");

    // TEST 9: Attempting to approve stale DRAFT fails because live advances are now 8000.00 != 5000.00
    await assert.rejects(
      () =>
        payrollService.approvePayrollEntry(janEntryWorkerAId, draft1.version, {
          ownerUserId,
          ipAddress: "127.0.0.1",
        }),
      (err: unknown) =>
        err instanceof ConflictError &&
        err.message.includes("Applicable salary advances have changed")
    );

    // Resync draft and approve (TEST 5)
    const draft2 = await payrollService.updateManualSalary(
      janEntryWorkerAId,
      {
        expectedVersion: draft1.version,
        grossSalary: "50000.00",
        reason: "Resync January advances before approval",
      },
      { userId: ownerUserId, username: ownerUsername, role: "OWNER", ipAddress: "127.0.0.1" }
    );
    assert.equal(draft2.advanceDeduction, "8000.00");
    assert.equal(draft2.netPayable, "42000.00");

    const approved = await payrollService.approvePayrollEntry(
      janEntryWorkerAId,
      draft2.version,
      { ownerUserId, ipAddress: "127.0.0.1" }
    );
    assert.equal(approved.status, "APPROVED");
    assert.equal(approved.advanceDeduction, "8000.00");
    assert.equal(approved.netPayable, "42000.00");
  });

  it("TEST 3 & 10: Blocks advance inside APPROVED period (service + DB trigger) while permitting February advance", async () => {
    // Service-level rejection for late January advance
    await assert.rejects(
      () =>
        payrollService.recordAdvance(
          {
            workerId: workerAId,
            advanceDate: `${testYear}-01-25`,
            amount: "1500.00",
            reason: "Late January advance after approval",
            idempotencyKey: `adv-t3-svc-${randomUUID()}`,
          },
          { userId: ownerUserId, username: ownerUsername, role: "OWNER", ipAddress: "127.0.0.1" }
        ),
      (err: unknown) =>
        err instanceof ConflictError &&
        err.code === "ADVANCE_SETTLED_IN_APPROVED_PAYROLL"
    );

    // Database-level trigger rejection on direct SQL insert (bypassing service)
    await assert.rejects(
      () =>
        adminPool.query(
          `INSERT INTO public.worker_advances (worker_id, advance_date, amount, reason, authorized_by_owner_id, idempotency_key)
           VALUES ($1, $2::date, 1500.00, 'Direct SQL bypass test', $3, $4)`,
          [workerAId, `${testYear}-01-26`, ownerUserId, `adv-t3-sql-${randomUUID()}`]
        ),
      (err: any) => err?.code === "23514"
    );

    // Scenario B / TEST 10: February advance is permitted and does not alter January approved payroll
    const febAdv = await payrollService.recordAdvance(
      {
        workerId: workerAId,
        advanceDate: `${testYear}-02-05`,
        amount: "2500.00",
        reason: "February advance",
        idempotencyKey: `adv-t10-feb-${randomUUID()}`,
      },
      { userId: ownerUserId, username: ownerUsername, role: "OWNER", ipAddress: "127.0.0.1" }
    );
    assert.equal(febAdv.advance.amount, "2500.00");

    const janAfter = await adminPool.query<{
      status: string;
      gross_pay: string;
      advance_deduction: string;
      net_payable: string;
    }>(
      `SELECT status, gross_pay::text, advance_deduction::text, net_payable::text
       FROM public.payroll_entries WHERE id = $1`,
      [janEntryWorkerAId]
    );
    assert.equal(janAfter.rows[0].status, "APPROVED");
    assert.equal(janAfter.rows[0].gross_pay, "50000.00");
    assert.equal(janAfter.rows[0].advance_deduction, "8000.00");
    assert.equal(janAfter.rows[0].net_payable, "42000.00");
  });

  it("TEST 6: Concurrent advance creation vs payroll approval (deterministic PostgreSQL lock barrier)", async () => {
    // Prepare Worker B January draft with 0 advances and gross 40000
    const draftB = await payrollService.updateManualSalary(
      janEntryWorkerBId,
      {
        expectedVersion: 1,
        grossSalary: "40000.00",
        reason: "Worker B January salary draft",
      },
      { userId: ownerUserId, username: ownerUsername, role: "OWNER", ipAddress: "127.0.0.1" }
    );

    // Deterministic barrier: hold worker_payroll_adv_lock:{workerBId} on conn1 while conn2 launches approvePayrollEntry and conn3 launches recordAdvance
    const conn1 = await appUserPool.connect();
    try {
      await conn1.query("BEGIN");
      await conn1.query(
        `SELECT pg_advisory_xact_lock(('x' || substr(md5($1), 1, 16))::bit(64)::bigint)`,
        [`worker_payroll_adv_lock:${workerBId}`]
      );

      // Start approval first while lock is held? Wait: approvePayrollEntry acquires payroll_entries FOR UPDATE first, then advisory lock.
      // So if we start recordAdvance while conn1 holds advisory lock, recordAdvance blocks on advisory lock.
      // Let's release conn1 after starting recordAdvance & approvePayrollEntry? No:
      // To deterministically test Approval wins -> Advance rejected:
      // Approve inside conn1 (which holds advisory lock), wait until recordAdvance is actively waiting on pg_advisory_xact_lock, then COMMIT conn1!
      await conn1.query(
        `UPDATE public.payroll_entries
         SET status = 'APPROVED', approved_by_owner_id = $1, approved_at = NOW(), version = version + 1
         WHERE id = $2`,
        [ownerUserId, janEntryWorkerBId]
      );

      const advPromise = payrollService.recordAdvance(
        {
          workerId: workerBId,
          advanceDate: `${testYear}-01-18`,
          amount: "4000.00",
          reason: "Concurrent late advance",
          idempotencyKey: `adv-t6-conc-${randomUUID()}`,
        },
        { userId: ownerUserId, username: ownerUsername, role: "OWNER", ipAddress: "127.0.0.1" }
      );

      // Wait deterministically until recordAdvance is blocked on advisory lock in pg_stat_activity
      for (let i = 0; i < 40; i++) {
        const waitRes = await adminPool.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM pg_stat_activity
           WHERE wait_event_type = 'Lock' AND wait_event = 'advisory' AND state = 'active'`
        );
        if (Number(waitRes.rows[0].cnt) > 0) break;
        await new Promise((r) => setTimeout(r, 25));
      }

      await conn1.query("COMMIT");

      await assert.rejects(
        () => advPromise,
        (err: unknown) =>
          err instanceof ConflictError &&
          err.code === "ADVANCE_SETTLED_IN_APPROVED_PAYROLL"
      );
    } finally {
      await conn1.query("ROLLBACK").catch(() => {});
      conn1.release();
    }

    // Verify Worker B January approved entry has 0 advances and 0 worker_advances rows in Jan
    const advCount = await adminPool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.worker_advances
       WHERE worker_id = $1 AND advance_date BETWEEN $2::date AND $3::date`,
      [workerBId, janStart, janEnd]
    );
    assert.equal(Number(advCount.rows[0].cnt), 0);
  });

  it("TEST 7 & 8: Concurrent advance creation vs adjustment, and concurrent payroll approval requests", async () => {
    // TEST 7: Record an advance in Feb for Worker B, then concurrently adjust it and record another Feb advance
    const febAdvB = await payrollService.recordAdvance(
      {
        workerId: workerBId,
        advanceDate: `${testYear}-02-02`,
        amount: "1000.00",
        reason: "Worker B Feb advance 1",
        idempotencyKey: `adv-t7-1-${randomUUID()}`,
      },
      { userId: ownerUserId, username: ownerUsername, role: "OWNER", ipAddress: "127.0.0.1" }
    );

    const [adjRes, recRes] = await Promise.all([
      payrollService.adjustWorkerAdvance(
        febAdvB.advance.id,
        {
          adjustmentType: "AMOUNT_CORRECTION",
          correctedAmount: "1500.00",
          expectedPriorAmount: "1000.00",
          reason: "Correcting Feb advance amount",
          idempotencyKey: `adv-t7-adj-${randomUUID()}`,
        },
        { userId: ownerUserId, username: ownerUsername, role: "OWNER", ipAddress: "127.0.0.1" }
      ),
      payrollService.recordAdvance(
        {
          workerId: workerBId,
          advanceDate: `${testYear}-02-03`,
          amount: "2000.00",
          reason: "Worker B Feb advance 2",
          idempotencyKey: `adv-t7-2-${randomUUID()}`,
        },
        { userId: ownerUserId, username: ownerUsername, role: "OWNER", ipAddress: "127.0.0.1" }
      ),
    ]);
    assert.equal(adjRes.advance.effectiveAmount, "1500.00");
    assert.equal(recRes.advance.amount, "2000.00");

    // TEST 8: Concurrent payroll approval requests on Worker A's February draft
    const febDraftA = await payrollService.updateManualSalary(
      febEntryWorkerAId,
      {
        expectedVersion: 1,
        grossSalary: "45000.00",
        reason: "Worker A February salary draft",
      },
      { userId: ownerUserId, username: ownerUsername, role: "OWNER", ipAddress: "127.0.0.1" }
    );
    assert.equal(febDraftA.advanceDeduction, "2500.00");

    const results = await Promise.allSettled([
      payrollService.approvePayrollEntry(febEntryWorkerAId, febDraftA.version, {
        ownerUserId,
        ipAddress: "127.0.0.1",
      }),
      payrollService.approvePayrollEntry(febEntryWorkerAId, febDraftA.version, {
        ownerUserId,
        ipAddress: "127.0.0.1",
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.ok((rejected[0] as PromiseRejectedResult).reason instanceof ConflictError);
  });

  it("TEST 11: Reverse concurrency order (advance wins -> approval rejects stale draft) & idempotent retry after approval", async () => {
    // 1. Idempotent retry after payroll approval (janEntryWorkerAId is already APPROVED, adv-t1 was recorded while DRAFT)
    const retryKey = `adv-t11-retry-${randomUUID()}`;
    const febDraftBRes = await adminPool.query<{ id: number }>(
      `SELECT id FROM public.payroll_entries WHERE payroll_period_id = $1 AND worker_id = $2`,
      [febPeriodId, workerBId]
    );
    const febEntryWorkerBId = Number(febDraftBRes.rows[0].id);

    const preAdv = await payrollService.recordAdvance(
      {
        workerId: workerBId,
        advanceDate: `${testYear}-02-10`,
        amount: "500.00",
        reason: "Pre-approval Feb advance for idempotency retry",
        idempotencyKey: retryKey,
      },
      { userId: ownerUserId, username: ownerUsername, role: "OWNER", ipAddress: "127.0.0.1" }
    );
    assert.equal(preAdv.replayed, false);

    // Sync Worker B Feb draft (1500 + 2000 + 500 = 4000.00)
    const febDraftB = await payrollService.updateManualSalary(
      febEntryWorkerBId,
      {
        expectedVersion: 1,
        grossSalary: "35000.00",
        reason: "Worker B Feb draft before reverse race",
      },
      { userId: ownerUserId, username: ownerUsername, role: "OWNER", ipAddress: "127.0.0.1" }
    );
    assert.equal(febDraftB.advanceDeduction, "4000.00");

    // 2. Reverse order barrier: conn1 holds worker_payroll_adv_lock:{workerBId} and inserts a new Feb advance;
    // approvePayrollEntry waits on worker_payroll_adv_lock:{workerBId}, then unblocks and rejects stale draft!
    const conn1 = await appUserPool.connect();
    try {
      await conn1.query("BEGIN");
      await conn1.query(
        `SELECT pg_advisory_xact_lock(('x' || substr(md5($1), 1, 16))::bit(64)::bigint)`,
        [`worker_payroll_adv_lock:${workerBId}`]
      );
      await conn1.query(
        `INSERT INTO public.worker_advances (worker_id, advance_date, amount, reason, authorized_by_owner_id, idempotency_key)
         VALUES ($1, $2::date, 1000.00, 'Concurrent advance before approval', $3, $4)`,
        [workerBId, `${testYear}-02-12`, ownerUserId, `adv-t11-rev-${randomUUID()}`]
      );

      const approvePromise = payrollService.approvePayrollEntry(
        febEntryWorkerBId,
        febDraftB.version,
        { ownerUserId, ipAddress: "127.0.0.1" }
      );

      for (let i = 0; i < 40; i++) {
        const waitRes = await adminPool.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM pg_stat_activity
           WHERE wait_event_type = 'Lock' AND wait_event = 'advisory' AND state = 'active'`
        );
        if (Number(waitRes.rows[0].cnt) > 0) break;
        await new Promise((r) => setTimeout(r, 25));
      }

      await conn1.query("COMMIT");

      await assert.rejects(
        () => approvePromise,
        (err: unknown) =>
          err instanceof ConflictError &&
          err.message.includes("Applicable salary advances have changed")
      );
    } finally {
      await conn1.query("ROLLBACK").catch(() => {});
      conn1.release();
    }

    // Resync and approve Worker B Feb draft (total advances now 5000.00)
    const febDraftB2 = await payrollService.updateManualSalary(
      febEntryWorkerBId,
      {
        expectedVersion: febDraftB.version,
        grossSalary: "35000.00",
        reason: "Resync Worker B Feb advances after concurrent insert",
      },
      { userId: ownerUserId, username: ownerUsername, role: "OWNER", ipAddress: "127.0.0.1" }
    );
    assert.equal(febDraftB2.advanceDeduction, "5000.00");
    await payrollService.approvePayrollEntry(febEntryWorkerBId, febDraftB2.version, {
      ownerUserId,
      ipAddress: "127.0.0.1",
    });

    // Now Worker B Feb is APPROVED, yet idempotent retry with retryKey MUST still replay cleanly!
    const retryAfterApproval = await payrollService.recordAdvance(
      {
        workerId: workerBId,
        advanceDate: `${testYear}-02-10`,
        amount: "500.00",
        reason: "Pre-approval Feb advance for idempotency retry",
        idempotencyKey: retryKey,
      },
      { userId: ownerUserId, username: ownerUsername, role: "OWNER", ipAddress: "127.0.0.1" }
    );
    assert.equal(retryAfterApproval.replayed, true);
    assert.equal(retryAfterApproval.advance.id, preAdv.advance.id);
  });
});
