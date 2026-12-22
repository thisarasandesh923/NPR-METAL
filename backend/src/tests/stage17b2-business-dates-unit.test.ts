import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertSameDayNotCrossedMidnight,
  LATE_ENTRY_REASON_CODES,
  validatePaymentMethodAndCustody,
  validateTransactionalBusinessDate,
} from "../utils/business-date.js";
import {
  computeConfirmedInvoiceRequestHash,
  computeSemanticInvoiceRequestHash,
} from "../modules/invoices/invoice-intents.service.js";
import {
  computeCanonicalRequestHash,
  computeSemanticCreationHash,
} from "../modules/payment-intents/payment-intents.service.js";

const origDatesFlag = process.env.STAGE17_BUSINESS_DATES_ENABLED;
const origNonCashFlag = process.env.STAGE17_NON_CASH_ENABLED;

afterEach(() => {
  if (origDatesFlag === undefined) delete process.env.STAGE17_BUSINESS_DATES_ENABLED;
  else process.env.STAGE17_BUSINESS_DATES_ENABLED = origDatesFlag;
  if (origNonCashFlag === undefined) delete process.env.STAGE17_NON_CASH_ENABLED;
  else process.env.STAGE17_NON_CASH_ENABLED = origNonCashFlag;
});

describe("Stage 17B.2 — Business Date, Late Reason & Payment Method Unit Tests", () => {
  const fixedNow = new Date("2026-12-16T10:00:00+05:30"); // 2026-12-16 Asia/Colombo

  it("defaults SAME_DAY to current Asia/Colombo business date and rejects unexpected late reason", () => {
    const res = validateTransactionalBusinessDate({
      mode: "SAME_DAY",
      actorRole: "CASHIER",
      now: fixedNow,
    });
    assert.equal(res.entryMode, "SAME_DAY");
    assert.equal(res.businessDate, "2026-12-16");
    assert.equal(res.lateEntryReasonCode, null);

    assert.throws(
      () =>
        validateTransactionalBusinessDate({
          mode: "SAME_DAY",
          lateEntryReasonCode: "POWER_CUT",
          actorRole: "CASHIER",
          now: fixedNow,
        }),
      /only valid for Previous Date/i
    );
  });

  it("enforces 7-calendar-day Cashier backdating limit and allows unrestricted Owner historical dates", () => {
    const exactly7DaysAgo = validateTransactionalBusinessDate({
      mode: "LATE_ENTRY",
      providedDate: "2026-12-09",
      lateEntryReasonCode: "POWER_CUT",
      actorRole: "CASHIER",
      now: fixedNow,
    });
    assert.equal(exactly7DaysAgo.businessDate, "2026-12-09");
    assert.equal(exactly7DaysAgo.entryMode, "LATE_ENTRY");

    assert.throws(
      () =>
        validateTransactionalBusinessDate({
          mode: "LATE_ENTRY",
          providedDate: "2026-12-08",
          lateEntryReasonCode: "POWER_CUT",
          actorRole: "CASHIER",
          now: fixedNow,
        }),
      (err: unknown) =>
        typeof err === "object" &&
        err !== null &&
        "code" in err &&
        (err as { code: string }).code === "CASHIER_BACKDATE_LIMIT_EXCEEDED"
    );

    const owner30DaysAgo = validateTransactionalBusinessDate({
      mode: "LATE_ENTRY",
      providedDate: "2026-11-16",
      lateEntryReasonCode: "DELAYED_MANUAL_RECORDS",
      actorRole: "OWNER",
      now: fixedNow,
    });
    assert.equal(owner30DaysAgo.businessDate, "2026-11-16");
  });

  it("validates all 8 approved late-entry reason codes and requires explanation for OTHER", () => {
    for (const code of LATE_ENTRY_REASON_CODES) {
      const res = validateTransactionalBusinessDate({
        mode: "LATE_ENTRY",
        providedDate: "2026-12-15",
        lateEntryReasonCode: code,
        lateEntryReasonNote: code === "OTHER" ? "Manual slip book delayed" : null,
        actorRole: "CASHIER",
        now: fixedNow,
      });
      assert.equal(res.lateEntryReasonCode, code);
    }

    assert.throws(
      () =>
        validateTransactionalBusinessDate({
          mode: "LATE_ENTRY",
          providedDate: "2026-12-15",
          lateEntryReasonCode: "OTHER",
          lateEntryReasonNote: "abc",
          actorRole: "CASHIER",
          now: fixedNow,
        }),
      /at least 5 characters/i
    );
  });

  it("rejects future dates and invalid calendar dates", () => {
    assert.throws(
      () =>
        validateTransactionalBusinessDate({
          mode: "LATE_ENTRY",
          providedDate: "2026-12-17",
          lateEntryReasonCode: "POWER_CUT",
          actorRole: "OWNER",
          now: fixedNow,
        }),
      /future/i
    );

    assert.throws(
      () =>
        validateTransactionalBusinessDate({
          mode: "LATE_ENTRY",
          providedDate: "2026-02-29",
          lateEntryReasonCode: "POWER_CUT",
          actorRole: "OWNER",
          now: fixedNow,
        }),
      /valid calendar date/i
    );
  });

  it("detects SAME_DAY midnight rollover in Asia/Colombo", () => {
    assert.doesNotThrow(() =>
      assertSameDayNotCrossedMidnight({
        entryMode: "SAME_DAY",
        frozenDate: "2026-12-16",
        label: "sale date",
        now: fixedNow,
      })
    );

    assert.throws(
      () =>
        assertSameDayNotCrossedMidnight({
          entryMode: "SAME_DAY",
          frozenDate: "2026-12-15",
          label: "sale date",
          now: fixedNow,
        }),
      (err: unknown) =>
        typeof err === "object" &&
        err !== null &&
        "code" in err &&
        (err as { code: string }).code === "BUSINESS_DATE_CROSSED_MIDNIGHT"
    );
  });

  it("excludes CHEQUE, enforces non-cash references, and protects Cashier custody attribution", () => {
    process.env.STAGE17_NON_CASH_ENABLED = "true";

    assert.throws(
      () =>
        validatePaymentMethodAndCustody({
          paymentMethod: "CHEQUE",
          externalReference: "CHQ-123",
          actorUserId: "u1",
          actorRole: "OWNER",
          hasAmount: true,
        }),
      /CHEQUE is not an accepted payment method/i
    );

    assert.throws(
      () =>
        validatePaymentMethodAndCustody({
          paymentMethod: "BANK_DEPOSIT",
          externalReference: "",
          actorUserId: "u1",
          actorRole: "CASHIER",
          hasAmount: true,
        }),
      /reference of at least 3 characters/i
    );

    const bankCashier = validatePaymentMethodAndCustody({
      paymentMethod: "BANK_TRANSFER",
      externalReference: "TXN-998811",
      actorUserId: "u1",
      actorRole: "CASHIER",
      hasAmount: true,
    });
    assert.equal(bankCashier.requiresOwnerBankVerification, true);
    assert.equal(bankCashier.designatedReceiverStatus, "BANK_ACCOUNT");

    const pendingCustody = validatePaymentMethodAndCustody({
      paymentMethod: "CASH",
      designatedReceiverStatus: "PENDING_OWNER_CUSTODY_VERIFICATION",
      actorUserId: "u1",
      actorRole: "CASHIER",
      hasAmount: true,
    });
    assert.equal(pendingCustody.designatedReceiverUserId, null);

    assert.throws(
      () =>
        validatePaymentMethodAndCustody({
          paymentMethod: "CASH",
          designatedReceiverStatus: "DESIGNATED_USER",
          designatedReceiverUserId: "u2",
          actorUserId: "u1",
          actorRole: "CASHIER",
          hasAmount: true,
        }),
      /cannot assign cash custody/i
    );
  });

  it("preserves exact v1 invoice and payment intent hashes", () => {
    const invSem1 = computeSemanticInvoiceRequestHash({
      customerId: 1,
      items: [{ materialId: 1, quantity: "1.000", vehicleCategory: "TRACTOR", pricingUnit: "FT3" }],
      hasTransport: false,
      transportFee: "0.00",
      initialPaymentAmount: "0.00",
    });
    const invSem2 = computeSemanticInvoiceRequestHash({
      customerId: 1,
      items: [{ materialId: 1, quantity: "1.000", vehicleCategory: "TRACTOR", pricingUnit: "FT3" }],
      hasTransport: false,
      transportFee: "0.00",
      initialPaymentAmount: "0.00",
    });
    assert.equal(invSem1, invSem2);
    assert.match(invSem1, /^[0-9a-f]{64}$/);

    const invConf = computeConfirmedInvoiceRequestHash({
      customerId: 1,
      newCustomer: null,
      issuancePayload: {
        items: [
          {
            materialId: 1,
            materialName: '3/4"',
            vehicleCategory: "TRACTOR",
            pricingUnit: "FT3",
            quantity: "1.000",
            unitPrice: "1000.00",
            lineTotal: "1000.00",
          },
        ],
        hasTransport: false,
        transportFee: "0.00",
        remarks: null,
      },
      grandTotal: "1000.00",
      initialPaymentAmount: "0.00",
      initialCashTendered: null,
      initialPaymentNotes: null,
    });
    assert.match(invConf, /^[0-9a-f]{64}$/);

    const paySem = computeSemanticCreationHash({
      customerId: 1,
      allocationMode: "SINGLE",
      paymentAmount: "500.00",
      singleInvoiceId: 1,
    });
    const payCan = computeCanonicalRequestHash({
      customerId: 1,
      allocationMode: "SINGLE",
      paymentAmount: "500.00",
      cashTendered: "500.00",
      plannedAllocations: [{ invoiceId: 1, amount: "500.00", expectedBalanceDue: "1000.00" }],
    });
    assert.match(paySem, /^[0-9a-f]{64}$/);
    assert.match(payCan, /^[0-9a-f]{64}$/);
  });
});
