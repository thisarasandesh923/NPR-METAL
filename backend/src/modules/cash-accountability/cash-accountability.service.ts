import { createHash } from "node:crypto";
import type { Pool } from "pg";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../errors/appError.js";
import type { HistoricalRecoveryService } from "../historical-recovery/historical-recovery.service.js";
import { colomboTodayIso, parseStrictIsoDate } from "../reports/reporting-period.js";
import {
  findPriorDayCountedClosing,
  formatCents,
  listCashUsers,
  listMovementsInRange,
  listPendingCustodyItems,
  listReconciliationsInRange,
  parseCents,
  queryCashOutflowsInRange,
  queryEffectivePaymentsInRange,
  queryPendingBankTotalInRange,
  type Queryable,
} from "./cash-accountability.repository.js";
import type {
  CashAccountabilityActor,
  CashAccountabilityQuery,
  CashAccountabilitySummaryDto,
  CashCustodyMovementDto,
  CashCustodyType,
  CashDrilldownItemDto,
  CashHolderSummaryDto,
  CashReconciliationRecordDto,
  RecordCashMovementInput,
  RecordCashReconciliationInput,
  VarianceClassification,
  VerifyHistoricalCustodyInput,
} from "./cash-accountability.types.js";

function assertOwnerActor(actor: CashAccountabilityActor): void {
  if (actor.role !== "OWNER") {
    throw new ForbiddenError(
      "Only an OWNER may access or record Cash Accountability operations.",
      "FORBIDDEN"
    );
  }
}

function hashPayload(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function isPgErrorCode(err: unknown, code: string): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: unknown }).code === code
  );
}

function holderKey(custodyType: CashCustodyType, userId: string | null): string {
  return custodyType === "OWNER_SAFE" ? "OWNER_SAFE:NONE" : `CASHIER_DRAWER:${userId}`;
}

export class CashAccountabilityService {
  constructor(
    private readonly pool: Pool,
    private readonly historicalRecoveryService: HistoricalRecoveryService
  ) {}

  async getSummary(
    query: CashAccountabilityQuery,
    actor: CashAccountabilityActor
  ): Promise<CashAccountabilitySummaryDto> {
    assertOwnerActor(actor);

    if (!parseStrictIsoDate(query.dateFrom) || !parseStrictIsoDate(query.dateTo)) {
      throw new ValidationError("Invalid dateFrom or dateTo.", "INVALID_DATE_RANGE");
    }
    if (query.dateFrom > query.dateTo) {
      throw new ValidationError(
        "dateFrom cannot be later than dateTo.",
        "INVALID_DATE_RANGE"
      );
    }

    const custodyFilter = query.custodyType ?? "ALL";
    const userFilter = query.custodyUserId ?? null;

    return this.computeSummary(this.pool, {
      dateFrom: query.dateFrom,
      dateTo: query.dateTo,
      custodyType: custodyFilter,
      custodyUserId: userFilter,
    });
  }

  private async computeSummary(
    db: Queryable,
    filter: {
      dateFrom: string;
      dateTo: string;
      custodyType: CashCustodyType | "ALL";
      custodyUserId: string | null;
    }
  ): Promise<CashAccountabilitySummaryDto> {
    const [users, payments, pendingBankTotal, outflows, movements, reconciliations] =
      await Promise.all([
        listCashUsers(db),
        queryEffectivePaymentsInRange(db, filter.dateFrom, filter.dateTo),
        queryPendingBankTotalInRange(db, filter.dateFrom, filter.dateTo),
        queryCashOutflowsInRange(db, filter.dateFrom, filter.dateTo),
        listMovementsInRange(db, filter.dateFrom, filter.dateTo),
        listReconciliationsInRange(db, filter.dateFrom, filter.dateTo),
      ]);

    const holderDefs: Array<{
      custodyType: CashCustodyType;
      userId: string | null;
      label: string;
      userRole: string | null;
    }> = [
      {
        custodyType: "OWNER_SAFE",
        userId: null,
        label: "Owner Safe",
        userRole: "OWNER",
      },
      ...users
        .filter((u) => u.role === "CASHIER")
        .map((u) => ({
          custodyType: "CASHIER_DRAWER" as const,
          userId: u.id,
          label: `${u.fullName} (Drawer)`,
          userRole: u.role,
        })),
    ];

    const filteredHolderDefs = holderDefs.filter((h) => {
      if (filter.custodyType !== "ALL" && h.custodyType !== filter.custodyType) {
        return false;
      }
      if (filter.custodyUserId && h.userId !== filter.custodyUserId) {
        return false;
      }
      return true;
    });

    const drilldowns: CashDrilldownItemDto[] = [];
    let verifiedBankCents = 0n;
    let pendingCustodyCents = 0n;
    let unknownOrLegacyCents = 0n;

    const receiptsByHolder = new Map<string, bigint>();
    const pendingCustodyItems = await listPendingCustodyItems(
      db,
      filter.dateFrom,
      filter.dateTo
    );

    for (const p of payments) {
      const amt = parseCents(p.amount);
      if (
        p.effectiveMethod === "BANK_DEPOSIT" ||
        p.effectiveMethod === "BANK_TRANSFER"
      ) {
        verifiedBankCents += amt;
        drilldowns.push({
          category: "BANK_COLLECTION",
          entityId: p.paymentId,
          referenceNumber: p.receiptNumber,
          partyName: p.customerName,
          effectiveDate: p.effectiveDate,
          amount: p.amount,
          paymentMethod: p.effectiveMethod,
          custodyType: "BANK_ACCOUNT",
          custodyUserId: null,
          custodyUserName: "Own Bank Account",
          custodyStatus: p.effectiveCustodyStatus,
        });
        continue;
      }

      // Physical CASH payment
      if (
        p.effectiveCustodyStatus === "RECORDED_USER" ||
        p.effectiveCustodyStatus === "DESIGNATED_USER"
      ) {
        const isOwnerHolder = p.effectiveCustodyUserRole === "OWNER";
        const cType: CashCustodyType = isOwnerHolder
          ? "OWNER_SAFE"
          : "CASHIER_DRAWER";
        const hUserId = isOwnerHolder ? null : p.effectiveCustodyUserId;
        const key = holderKey(cType, hUserId);
        receiptsByHolder.set(key, (receiptsByHolder.get(key) ?? 0n) + amt);
        drilldowns.push({
          category: "CASH_RECEIPT",
          entityId: p.paymentId,
          referenceNumber: p.receiptNumber,
          partyName: p.customerName,
          effectiveDate: p.effectiveDate,
          amount: p.amount,
          paymentMethod: "CASH",
          custodyType: cType,
          custodyUserId: hUserId,
          custodyUserName: isOwnerHolder
            ? "Owner Safe"
            : p.effectiveCustodyUserName,
          custodyStatus: p.effectiveCustodyStatus,
        });
      } else if (
        p.effectiveCustodyStatus === "PENDING_OWNER_CUSTODY_VERIFICATION"
      ) {
        pendingCustodyCents += amt;
      } else {
        unknownOrLegacyCents += amt;
      }
    }

    const expensesByHolder = new Map<string, bigint>();
    const advancesByHolder = new Map<string, bigint>();
    const salariesByHolder = new Map<string, bigint>();
    const refundsByHolder = new Map<string, bigint>();

    for (const o of outflows) {
      const amt = parseCents(o.amount);
      const cType: CashCustodyType =
        o.custodyType === "CASHIER_DRAWER" ? "CASHIER_DRAWER" : "OWNER_SAFE";
      const hUserId = cType === "OWNER_SAFE" ? null : o.custodyUserId;
      const key = holderKey(cType, hUserId);
      if (o.category === "CASH_EXPENSE") {
        expensesByHolder.set(key, (expensesByHolder.get(key) ?? 0n) + amt);
      } else if (o.category === "CASH_ADVANCE") {
        advancesByHolder.set(key, (advancesByHolder.get(key) ?? 0n) + amt);
      } else if (o.category === "CASH_SALARY") {
        salariesByHolder.set(key, (salariesByHolder.get(key) ?? 0n) + amt);
      } else if (o.category === "CASH_REFUND") {
        refundsByHolder.set(key, (refundsByHolder.get(key) ?? 0n) + amt);
      }
      drilldowns.push({
        ...o,
        custodyType: cType,
        custodyUserId: hUserId,
        custodyUserName:
          cType === "OWNER_SAFE" ? "Owner Safe" : o.custodyUserName,
      });
    }

    const openingByHolder = new Map<string, bigint>();
    const hasOpeningMovement = new Set<string>();
    const handoversInByHolder = new Map<string, bigint>();
    const handoversOutByHolder = new Map<string, bigint>();
    const bankDepositsByHolder = new Map<string, bigint>();
    let totalInternalHandoversCents = 0n;
    let totalBankDepositsCents = 0n;

    const movementsById = new Map<number, CashCustodyMovementDto>(
      movements.map((m) => [m.id, m])
    );

    for (const m of movements) {
      const amt = parseCents(m.amount);

      if (m.movementType === "OPENING_FLOAT_VERIFICATION") {
        const toType = m.toCustodyType as CashCustodyType;
        const toUid = toType === "OWNER_SAFE" ? null : m.toUserId;
        const k = holderKey(toType, toUid);
        openingByHolder.set(k, (openingByHolder.get(k) ?? 0n) + amt);
        hasOpeningMovement.add(k);
        continue;
      }

      if (m.movementType === "MOVEMENT_REVERSAL" && m.reversesMovementId) {
        const orig = movementsById.get(m.reversesMovementId);
        if (orig?.movementType === "OPENING_FLOAT_VERIFICATION") {
          const fromType = m.fromCustodyType as CashCustodyType;
          const fromUid = fromType === "OWNER_SAFE" ? null : m.fromUserId;
          const k = holderKey(fromType, fromUid);
          openingByHolder.set(k, (openingByHolder.get(k) ?? 0n) - amt);
          continue;
        }
        if (orig?.movementType === "CASH_BANK_DEPOSIT") {
          const toType = m.toCustodyType as CashCustodyType;
          const toUid = toType === "OWNER_SAFE" ? null : m.toUserId;
          const k = holderKey(toType, toUid);
          bankDepositsByHolder.set(k, (bankDepositsByHolder.get(k) ?? 0n) - amt);
          totalBankDepositsCents -= amt;
          continue;
        }
      }

      if (m.toCustodyType === "OWN_BANK_ACCOUNT") {
        const fromType = m.fromCustodyType as CashCustodyType;
        const fromUid = fromType === "OWNER_SAFE" ? null : m.fromUserId;
        const k = holderKey(fromType, fromUid);
        bankDepositsByHolder.set(k, (bankDepositsByHolder.get(k) ?? 0n) + amt);
        totalBankDepositsCents += amt;
        continue;
      }

      if (
        (m.fromCustodyType === "OWNER_SAFE" ||
          m.fromCustodyType === "CASHIER_DRAWER") &&
        (m.toCustodyType === "OWNER_SAFE" ||
          m.toCustodyType === "CASHIER_DRAWER")
      ) {
        const fromType = m.fromCustodyType as CashCustodyType;
        const fromUid = fromType === "OWNER_SAFE" ? null : m.fromUserId;
        const toType = m.toCustodyType as CashCustodyType;
        const toUid = toType === "OWNER_SAFE" ? null : m.toUserId;
        const fk = holderKey(fromType, fromUid);
        const tk = holderKey(toType, toUid);
        handoversOutByHolder.set(fk, (handoversOutByHolder.get(fk) ?? 0n) + amt);
        handoversInByHolder.set(tk, (handoversInByHolder.get(tk) ?? 0n) + amt);
        if (m.movementType === "MOVEMENT_REVERSAL") {
          totalInternalHandoversCents -= amt;
        } else {
          totalInternalHandoversCents += amt;
        }
      }
    }

    const latestRecByHolder = new Map<string, CashReconciliationRecordDto>();
    for (const r of reconciliations) {
      const k = holderKey(
        r.custodyType,
        r.custodyType === "OWNER_SAFE" ? null : r.custodyUserId
      );
      if (!latestRecByHolder.has(k)) {
        latestRecByHolder.set(k, r);
      }
    }

    const holders: CashHolderSummaryDto[] = [];
    const incompleteReasons = new Set<string>();

    if (pendingCustodyCents > 0n) {
      incompleteReasons.add("PENDING_CUSTODY_VERIFICATION");
    }
    if (unknownOrLegacyCents > 0n) {
      incompleteReasons.add("UNKNOWN_HISTORICAL_CUSTODY");
    }

    let totalConfirmedReceipts = 0n;
    let totalExpenses = 0n;
    let totalAdvances = 0n;
    let totalSalaries = 0n;
    let totalRefunds = 0n;
    let totalNetMovement = 0n;

    let allHaveOpening = filteredHolderDefs.length > 0;
    let totalOpening = 0n;
    let allHaveCount = filteredHolderDefs.length > 0;
    let totalCounted = 0n;

    for (const h of filteredHolderDefs) {
      const k = holderKey(h.custodyType, h.userId);
      const receipts = receiptsByHolder.get(k) ?? 0n;
      const hIn = handoversInByHolder.get(k) ?? 0n;
      const exp = expensesByHolder.get(k) ?? 0n;
      const adv = advancesByHolder.get(k) ?? 0n;
      const sal = salariesByHolder.get(k) ?? 0n;
      const ref = refundsByHolder.get(k) ?? 0n;
      const hOut = handoversOutByHolder.get(k) ?? 0n;
      const bDep = bankDepositsByHolder.get(k) ?? 0n;

      const net = receipts + hIn - exp - adv - sal - ref - hOut - bDep;

      let verifiedOpeningCash: string | null = null;
      let openingSource: CashHolderSummaryDto["openingSource"] = "MISSING";

      if (hasOpeningMovement.has(k)) {
        verifiedOpeningCash = formatCents(openingByHolder.get(k) ?? 0n);
        openingSource = "VERIFIED_MOVEMENT";
      } else {
        const prior = await findPriorDayCountedClosing(
          db,
          filter.dateFrom,
          h.custodyType,
          h.userId
        );
        if (prior !== null) {
          verifiedOpeningCash = prior;
          openingSource = "PRIOR_DAY_COUNT";
        }
      }

      const hasActivity =
        receipts !== 0n ||
        hIn !== 0n ||
        exp !== 0n ||
        adv !== 0n ||
        sal !== 0n ||
        ref !== 0n ||
        hOut !== 0n ||
        bDep !== 0n;

      if (verifiedOpeningCash === null) {
        if (hasActivity || filter.custodyUserId === h.userId || h.custodyType === "OWNER_SAFE") {
          allHaveOpening = false;
          incompleteReasons.add("MISSING_OPENING_FLOAT");
        }
      } else {
        totalOpening += parseCents(verifiedOpeningCash);
      }

      const expectedClosingCash =
        verifiedOpeningCash !== null
          ? formatCents(parseCents(verifiedOpeningCash) + net)
          : null;

      const latestRec = latestRecByHolder.get(k) ?? null;
      const actualCountedCash = latestRec?.actualCountedCash ?? null;

      if (actualCountedCash === null) {
        if (hasActivity || verifiedOpeningCash !== null) {
          allHaveCount = false;
          incompleteReasons.add("MISSING_PHYSICAL_COUNT");
        }
      } else {
        totalCounted += parseCents(actualCountedCash);
      }

      const varianceCents =
        expectedClosingCash !== null && actualCountedCash !== null
          ? parseCents(actualCountedCash) - parseCents(expectedClosingCash)
          : null;
      const varianceAmount =
        varianceCents !== null ? formatCents(varianceCents) : null;

      let varianceClassification: VarianceClassification;
      if (verifiedOpeningCash === null) {
        varianceClassification = "OPENING_UNVERIFIED";
      } else if (actualCountedCash === null) {
        varianceClassification = "COUNT_MISSING";
      } else if (varianceCents === 0n) {
        varianceClassification = "MATCHED";
      } else if ((varianceCents ?? 0n) < 0n) {
        varianceClassification = "SHORTAGE";
      } else {
        varianceClassification = "EXCESS";
      }

      totalConfirmedReceipts += receipts;
      totalExpenses += exp;
      totalAdvances += adv;
      totalSalaries += sal;
      totalRefunds += ref;
      totalNetMovement += net;

      holders.push({
        custodyType: h.custodyType,
        userId: h.userId,
        label: h.label,
        userRole: h.userRole,
        verifiedOpeningCash,
        openingSource,
        confirmedCashReceipts: formatCents(receipts),
        handoversIn: formatCents(hIn),
        cashExpenses: formatCents(exp),
        cashAdvances: formatCents(adv),
        cashSalaries: formatCents(sal),
        cashRefunds: formatCents(ref),
        handoversOut: formatCents(hOut),
        bankDeposits: formatCents(bDep),
        netCashMovement: formatCents(net),
        expectedClosingCash,
        actualCountedCash,
        varianceAmount,
        varianceClassification,
        latestReconciliation: latestRec,
      });
    }

    const totalVerifiedOpening = allHaveOpening ? formatCents(totalOpening) : null;
    const totalExpectedClosing = allHaveOpening
      ? formatCents(totalOpening + totalNetMovement)
      : null;
    const totalActualCounted = allHaveCount ? formatCents(totalCounted) : null;
    const totalVariance =
      totalExpectedClosing !== null && totalActualCounted !== null
        ? formatCents(totalCounted - (totalOpening + totalNetMovement))
        : null;

    const filteredDrilldowns = drilldowns.filter((d) => {
      if (filter.custodyType === "ALL" && !filter.custodyUserId) return true;
      if (d.custodyType === "BANK_ACCOUNT") return filter.custodyType === "ALL";
      if (filter.custodyType !== "ALL" && d.custodyType !== filter.custodyType) {
        return false;
      }
      if (filter.custodyUserId && d.custodyUserId !== filter.custodyUserId) {
        return false;
      }
      return true;
    });

    return {
      dateFrom: filter.dateFrom,
      dateTo: filter.dateTo,
      custodyType: filter.custodyType,
      custodyUserId: filter.custodyUserId,
      status: incompleteReasons.size === 0 ? "COMPLETE" : "INCOMPLETE",
      incompleteReasons: Array.from(incompleteReasons),
      totals: {
        verifiedOpeningCash: totalVerifiedOpening,
        confirmedCashReceipts: formatCents(totalConfirmedReceipts),
        verifiedBankCollections: formatCents(verifiedBankCents),
        pendingBankVerification: pendingBankTotal,
        pendingCustodyCash: formatCents(pendingCustodyCents),
        unknownOrLegacyCash: formatCents(unknownOrLegacyCents),
        cashExpenses: formatCents(totalExpenses),
        cashAdvances: formatCents(totalAdvances),
        cashSalaries: formatCents(totalSalaries),
        cashRefunds: formatCents(totalRefunds),
        internalHandovers: formatCents(totalInternalHandoversCents),
        cashBankDeposits: formatCents(totalBankDepositsCents),
        netCashMovement: formatCents(totalNetMovement),
        expectedClosingCash: totalExpectedClosing,
        actualCountedCash: totalActualCounted,
        varianceAmount: totalVariance,
      },
      holders,
      movements,
      reconciliations,
      pendingCustodyItems,
      drilldowns: filteredDrilldowns,
      users,
    };
  }

  async recordMovement(
    input: RecordCashMovementInput,
    actor: CashAccountabilityActor
  ): Promise<{ replayed: boolean; movement: CashCustodyMovementDto }> {
    assertOwnerActor(actor);

    const todayIso = colomboTodayIso();
    if (!parseStrictIsoDate(input.businessDate)) {
      throw new ValidationError("Invalid businessDate.", "INVALID_BUSINESS_DATE");
    }
    if (input.businessDate > todayIso) {
      throw new ValidationError(
        `Business date (${input.businessDate}) cannot be in the future (${todayIso}).`,
        "FUTURE_BUSINESS_DATE"
      );
    }

    const trimmedNotes = input.notes.trim();
    if (trimmedNotes.length < 5) {
      throw new ValidationError(
        "Movement notes must be at least 5 characters.",
        "NOTES_REQUIRED"
      );
    }

    const amountCents = parseCents(input.amount);
    if (input.movementType !== "MOVEMENT_REVERSAL" && amountCents <= 0n) {
      throw new ValidationError(
        "Movement amount must be greater than zero.",
        "INVALID_AMOUNT"
      );
    }

    const requestFingerprint = hashPayload(input);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT set_config('app.current_user_id', $1, true), set_config('app.current_user_role', $2, true)",
        [actor.userId, actor.role]
      );

      await client.query(
        `SELECT pg_advisory_xact_lock(('x' || substr(md5($1), 1, 16))::bit(64)::bigint)`,
        [`cash_mov_idem:${input.idempotencyKey.trim()}`]
      );

      const existing = await client.query<{ id: string }>(
        `SELECT id::text FROM public.cash_custody_movements WHERE idempotency_key = $1`,
        [input.idempotencyKey.trim()]
      );
      if (existing.rows[0]) {
        const list = await listMovementsInRange(client, "1900-01-01", "2999-12-31");
        const found = list.find((m) => m.id === Number(existing.rows[0].id));
        if (!found) {
          throw new NotFoundError("Existing movement not found.", "NOT_FOUND");
        }
        await client.query("COMMIT");
        return { replayed: true, movement: found };
      }

      let fromCustodyType: string;
      let fromUserId: string | null = null;
      let toCustodyType: string;
      let toUserId: string | null = null;
      let finalAmount = formatCents(amountCents);
      let bankReference: string | null = null;
      let reversesMovementId: number | null = null;

      if (input.movementType === "OPENING_FLOAT_VERIFICATION") {
        const targetType = input.custodyType ?? "OWNER_SAFE";
        if (targetType === "CASHIER_DRAWER" && !input.custodyUserId) {
          throw new ValidationError(
            "custodyUserId is required for CASHIER_DRAWER opening float.",
            "CUSTODY_USER_REQUIRED"
          );
        }
        fromCustodyType = "EXTERNAL_OPENING";
        toCustodyType = targetType;
        toUserId = targetType === "CASHIER_DRAWER" ? (input.custodyUserId ?? null) : null;
      } else if (input.movementType === "OWNER_TO_CASHIER_HANDOVER") {
        if (!input.custodyUserId) {
          throw new ValidationError(
            "custodyUserId (target cashier) is required for OWNER_TO_CASHIER_HANDOVER.",
            "CUSTODY_USER_REQUIRED"
          );
        }
        fromCustodyType = "OWNER_SAFE";
        toCustodyType = "CASHIER_DRAWER";
        toUserId = input.custodyUserId;
      } else if (input.movementType === "CASHIER_TO_OWNER_HANDOVER") {
        if (!input.custodyUserId) {
          throw new ValidationError(
            "custodyUserId (source cashier) is required for CASHIER_TO_OWNER_HANDOVER.",
            "CUSTODY_USER_REQUIRED"
          );
        }
        fromCustodyType = "CASHIER_DRAWER";
        fromUserId = input.custodyUserId;
        toCustodyType = "OWNER_SAFE";
      } else if (input.movementType === "CASH_BANK_DEPOSIT") {
        const ref = input.bankReference?.trim() ?? "";
        if (ref.length < 2) {
          throw new ValidationError(
            "Bank deposit slip reference is required.",
            "BANK_REFERENCE_REQUIRED"
          );
        }
        const sourceType = input.fromCustodyType ?? "OWNER_SAFE";
        if (sourceType === "CASHIER_DRAWER" && !input.fromUserId) {
          throw new ValidationError(
            "fromUserId is required when depositing directly from CASHIER_DRAWER.",
            "CUSTODY_USER_REQUIRED"
          );
        }
        fromCustodyType = sourceType;
        fromUserId = sourceType === "CASHIER_DRAWER" ? (input.fromUserId ?? null) : null;
        toCustodyType = "OWN_BANK_ACCOUNT";
        bankReference = ref;
      } else {
        if (!input.reversesMovementId) {
          throw new ValidationError(
            "reversesMovementId is required for MOVEMENT_REVERSAL.",
            "REVERSES_MOVEMENT_REQUIRED"
          );
        }
        await client.query(
          `SELECT pg_advisory_xact_lock(('x' || substr(md5($1), 1, 16))::bit(64)::bigint)`,
          [`cash_mov_rev:${input.reversesMovementId}`]
        );
        const origRes = await client.query<{
          id: string;
          movement_type: string;
          from_custody_type: string;
          from_user_id: string | null;
          to_custody_type: string;
          to_user_id: string | null;
          amount: string;
          bank_reference: string | null;
        }>(
          `SELECT id::text, movement_type, from_custody_type, from_user_id::text,
                  to_custody_type, to_user_id::text, amount::numeric(12,2)::text, bank_reference
           FROM public.cash_custody_movements
           WHERE id = $1`,
          [input.reversesMovementId]
        );
        const orig = origRes.rows[0];
        if (!orig) {
          throw new NotFoundError(
            `Movement #${input.reversesMovementId} was not found.`,
            "MOVEMENT_NOT_FOUND"
          );
        }
        if (orig.movement_type === "MOVEMENT_REVERSAL") {
          throw new ConflictError(
            "Cannot reverse a reversal movement.",
            "CANNOT_REVERSE_REVERSAL"
          );
        }
        const alreadyRev = await client.query(
          `SELECT 1 FROM public.cash_custody_movements WHERE reverses_movement_id = $1`,
          [input.reversesMovementId]
        );
        if (alreadyRev.rows[0]) {
          throw new ConflictError(
            `Movement #${input.reversesMovementId} has already been reversed.`,
            "ALREADY_REVERSED"
          );
        }
        fromCustodyType = orig.to_custody_type;
        fromUserId = orig.to_user_id;
        toCustodyType = orig.from_custody_type;
        toUserId = orig.from_user_id;
        finalAmount = orig.amount;
        bankReference = orig.bank_reference;
        reversesMovementId = input.reversesMovementId;
      }

      const insRes = await client.query<{ id: string }>(
        `INSERT INTO public.cash_custody_movements (
           business_date, movement_type, from_custody_type, from_user_id,
           to_custody_type, to_user_id, amount, bank_reference, notes,
           reverses_movement_id, recorded_by_user_id, idempotency_key
         )
         VALUES ($1::date, $2, $3, $4::uuid, $5, $6::uuid, $7::numeric(12,2), $8, $9, $10, $11::uuid, $12)
         RETURNING id::text`,
        [
          input.businessDate,
          input.movementType,
          fromCustodyType,
          fromUserId,
          toCustodyType,
          toUserId,
          finalAmount,
          bankReference,
          trimmedNotes,
          reversesMovementId,
          actor.userId,
          input.idempotencyKey.trim(),
        ]
      );
      const insertedId = Number(insRes.rows[0].id);

      await client.query(
        `INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details, ip_address)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
        [
          actor.userId,
          "CASH_CUSTODY_MOVEMENT_RECORDED",
          "CASH_CUSTODY_MOVEMENT",
          String(insertedId),
          JSON.stringify({
            movementType: input.movementType,
            businessDate: input.businessDate,
            amount: finalAmount,
            requestFingerprint,
          }),
          actor.ipAddress,
        ]
      );

      await client.query("COMMIT");

      const all = await listMovementsInRange(this.pool, input.businessDate, input.businessDate);
      const movement = all.find((m) => m.id === insertedId)!;
      return { replayed: false, movement };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      if (isPgErrorCode(err, "23514")) {
        throw new ConflictError(
          err instanceof Error ? err.message : "Cash movement constraint violation.",
          "MOVEMENT_CONSTRAINT_VIOLATION"
        );
      }
      if (isPgErrorCode(err, "23503")) {
        throw new NotFoundError(
          err instanceof Error ? err.message : "Referenced user or movement not found.",
          "ENTITY_NOT_FOUND"
        );
      }
      if (isPgErrorCode(err, "42501")) {
        throw new ForbiddenError(
          err instanceof Error ? err.message : "Owner authorization required.",
          "FORBIDDEN"
        );
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async recordReconciliation(
    input: RecordCashReconciliationInput,
    actor: CashAccountabilityActor
  ): Promise<{ replayed: boolean; reconciliation: CashReconciliationRecordDto }> {
    assertOwnerActor(actor);

    const todayIso = colomboTodayIso();
    if (!parseStrictIsoDate(input.businessDate)) {
      throw new ValidationError("Invalid businessDate.", "INVALID_BUSINESS_DATE");
    }
    if (input.businessDate > todayIso) {
      throw new ValidationError(
        `Business date (${input.businessDate}) cannot be in the future (${todayIso}).`,
        "FUTURE_BUSINESS_DATE"
      );
    }

    const normalizedUserId =
      input.custodyType === "CASHIER_DRAWER" ? (input.custodyUserId ?? null) : null;
    if (input.custodyType === "CASHIER_DRAWER" && !normalizedUserId) {
      throw new ValidationError(
        "custodyUserId is required for CASHIER_DRAWER reconciliation.",
        "CUSTODY_USER_REQUIRED"
      );
    }

    if (
      input.ownerResolutionStatus === "RESOLVED_EXPLAINED" &&
      (!input.ownerResolutionNote || input.ownerResolutionNote.trim().length < 5)
    ) {
      throw new ValidationError(
        "ownerResolutionNote (min 5 chars) is required when status is RESOLVED_EXPLAINED.",
        "RESOLUTION_NOTE_REQUIRED"
      );
    }

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT set_config('app.current_user_id', $1, true), set_config('app.current_user_role', $2, true)",
        [actor.userId, actor.role]
      );

      await client.query(
        `SELECT pg_advisory_xact_lock(('x' || substr(md5($1), 1, 16))::bit(64)::bigint)`,
        [
          `cash_rec:${input.businessDate}:${input.custodyType}:${
            normalizedUserId ?? "NONE"
          }`,
        ]
      );

      const existing = await client.query<{ id: string }>(
        `SELECT id::text FROM public.cash_reconciliation_records WHERE idempotency_key = $1`,
        [input.idempotencyKey.trim()]
      );
      if (existing.rows[0]) {
        const list = await listReconciliationsInRange(
          client,
          input.businessDate,
          input.businessDate
        );
        const found = list.find((r) => r.id === Number(existing.rows[0].id));
        if (!found) {
          throw new NotFoundError("Existing reconciliation not found.", "NOT_FOUND");
        }
        await client.query("COMMIT");
        return { replayed: true, reconciliation: found };
      }

      const summary = await this.computeSummary(client, {
        dateFrom: input.businessDate,
        dateTo: input.businessDate,
        custodyType: input.custodyType,
        custodyUserId: normalizedUserId,
      });

      const holder = summary.holders.find(
        (h) =>
          h.custodyType === input.custodyType &&
          (input.custodyType === "OWNER_SAFE" || h.userId === normalizedUserId)
      );
      if (!holder) {
        throw new NotFoundError(
          "Target custody holder not found.",
          "CUSTODY_HOLDER_NOT_FOUND"
        );
      }

      const expectedOpening = holder.verifiedOpeningCash;
      const computedNet = holder.netCashMovement;
      const expectedClosing = holder.expectedClosingCash;
      const actualCounted =
        input.actualCountedCash !== null && input.actualCountedCash !== undefined
          ? formatCents(parseCents(input.actualCountedCash))
          : null;

      if (actualCounted !== null && parseCents(actualCounted) < 0n) {
        throw new ValidationError(
          "actualCountedCash cannot be negative.",
          "NEGATIVE_COUNT_FORBIDDEN"
        );
      }

      const varianceCents =
        expectedClosing !== null && actualCounted !== null
          ? parseCents(actualCounted) - parseCents(expectedClosing)
          : null;
      const varianceAmount =
        varianceCents !== null ? formatCents(varianceCents) : null;

      let varianceClassification: VarianceClassification;
      if (expectedOpening === null) {
        varianceClassification = "OPENING_UNVERIFIED";
      } else if (actualCounted === null) {
        varianceClassification = "COUNT_MISSING";
      } else if (varianceCents === 0n) {
        varianceClassification = "MATCHED";
      } else if ((varianceCents ?? 0n) < 0n) {
        varianceClassification = "SHORTAGE";
      } else {
        varianceClassification = "EXCESS";
      }

      const revRes = await client.query<{ next_rev: number }>(
        `SELECT COALESCE(MAX(revision), 0) + 1 AS next_rev
         FROM public.cash_reconciliation_records
         WHERE business_date = $1::date
           AND custody_type = $2
           AND custody_user_id IS NOT DISTINCT FROM $3::uuid`,
        [input.businessDate, input.custodyType, normalizedUserId]
      );
      const nextRev = Number(revRes.rows[0].next_rev);

      const insRes = await client.query<{ id: string }>(
        `INSERT INTO public.cash_reconciliation_records (
           business_date, custody_type, custody_user_id, revision,
           expected_opening_cash, computed_net_cash_movement, expected_closing_cash,
           actual_counted_cash, variance_amount, variance_classification,
           cashier_explanation, owner_resolution_status, owner_resolution_note,
           recorded_by_owner_id, idempotency_key
         )
         VALUES ($1::date, $2, $3::uuid, $4, $5::numeric(12,2), $6::numeric(12,2), $7::numeric(12,2),
                 $8::numeric(12,2), $9::numeric(12,2), $10, $11, $12, $13, $14::uuid, $15)
         RETURNING id::text`,
        [
          input.businessDate,
          input.custodyType,
          normalizedUserId,
          nextRev,
          expectedOpening,
          computedNet,
          expectedClosing,
          actualCounted,
          varianceAmount,
          varianceClassification,
          input.cashierExplanation?.trim() || null,
          input.ownerResolutionStatus,
          input.ownerResolutionNote?.trim() || null,
          actor.userId,
          input.idempotencyKey.trim(),
        ]
      );
      const insertedId = Number(insRes.rows[0].id);

      await client.query(
        `INSERT INTO public.audit_logs (user_id, action, entity_type, entity_id, details, ip_address)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
        [
          actor.userId,
          "CASH_RECONCILIATION_RECORDED",
          "CASH_RECONCILIATION_RECORD",
          String(insertedId),
          JSON.stringify({
            businessDate: input.businessDate,
            custodyType: input.custodyType,
            custodyUserId: normalizedUserId,
            revision: nextRev,
            varianceClassification,
            varianceAmount,
          }),
          actor.ipAddress,
        ]
      );

      await client.query("COMMIT");

      const list = await listReconciliationsInRange(
        this.pool,
        input.businessDate,
        input.businessDate
      );
      const reconciliation = list.find((r) => r.id === insertedId)!;
      return { replayed: false, reconciliation };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      if (isPgErrorCode(err, "23514")) {
        throw new ConflictError(
          err instanceof Error ? err.message : "Reconciliation invariant rejected.",
          "RECONCILIATION_CONSTRAINT_VIOLATION"
        );
      }
      if (isPgErrorCode(err, "42501")) {
        throw new ForbiddenError(
          err instanceof Error ? err.message : "Owner authorization required.",
          "FORBIDDEN"
        );
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async verifyHistoricalCustody(
    input: VerifyHistoricalCustodyInput,
    actor: CashAccountabilityActor
  ) {
    assertOwnerActor(actor);

    const rec = await this.historicalRecoveryService.getRecordHistory(
      "PAYMENT",
      input.paymentId,
      actor
    );

    const effectiveDate =
      input.effectiveBusinessDate ?? rec.record.effectiveBusinessDate;

    return this.historicalRecoveryService.commitBatch(
      {
        idempotencyKey: input.idempotencyKey,
        reasonCode: input.reasonCode,
        ownerReviewNote: input.ownerReviewNote,
        items: [
          {
            entityType: "PAYMENT",
            entityId: input.paymentId,
            expectedRevision: input.expectedRevision,
            attributionStatus: "OWNER_VERIFIED",
            effectiveBusinessDate: effectiveDate,
            effectivePaymentMethod: "CASH",
            effectiveCustodyStatus: input.custodyStatus,
            effectiveCustodyUserId:
              input.custodyStatus === "DESIGNATED_USER"
                ? input.custodyUserId ?? null
                : input.custodyStatus === "RECORDED_USER"
                  ? rec.record.effectiveCustodyUserId
                  : null,
          },
        ],
      },
      actor
    );
  }
}
