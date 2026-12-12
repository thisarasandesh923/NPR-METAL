import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import {
  addDecimals,
  centsToDecimal,
  decimalToCents,
  subtractDecimals,
  sumDecimals,
} from "../modules/reports/money.js";
import {
  colomboTodayIso,
  daysBetweenInclusive,
  mondayOfColomboWeek,
  parseStrictIsoDate,
  resolveReportingPeriod,
} from "../modules/reports/reporting-period.js";
import { fetchStage03FinancialReport } from "../modules/reports/financial-report.repository.js";

describe("Stage 03 — Reporting Period & Monetary Precision Unit Tests", () => {
  const fixedNow = new Date("2026-12-06T10:00:00+05:30"); // Sunday in Asia/Colombo

  it("resolves default preset to today in Asia/Colombo", () => {
    const resolved = resolveReportingPeriod({}, { defaultPreset: "today", now: fixedNow });
    assert.equal(resolved.preset, "today");
    assert.equal(resolved.isAllTime, false);
    assert.equal(resolved.dateFrom, "2026-12-06");
    assert.equal(resolved.dateTo, "2026-12-06");
    assert.equal(resolved.startTimestamp, "2026-12-06T00:00:00+05:30");
    assert.equal(resolved.endExclusiveTimestamp, "2026-12-07T00:00:00+05:30");
  });

  it("resolves yesterday, this_week (Monday-based), this_month, specific_date, custom, all_time", () => {
    const yest = resolveReportingPeriod({ preset: "yesterday" }, { now: fixedNow });
    assert.equal(yest.dateFrom, "2026-12-05");
    assert.equal(yest.dateTo, "2026-12-05");

    const week = resolveReportingPeriod({ preset: "this_week" }, { now: fixedNow });
    // 2026-12-06 is Sunday, so Monday of that week is 2026-11-30
    assert.equal(week.dateFrom, "2026-11-30");
    assert.equal(week.dateTo, "2026-12-06");

    const month = resolveReportingPeriod({ preset: "this_month" }, { now: fixedNow });
    assert.equal(month.dateFrom, "2026-12-01");
    assert.equal(month.dateTo, "2026-12-06");

    const spec = resolveReportingPeriod(
      { preset: "specific_date", date: "2024-02-29" },
      { now: fixedNow }
    );
    assert.equal(spec.dateFrom, "2024-02-29");
    assert.equal(spec.dateTo, "2024-02-29");

    const custom = resolveReportingPeriod(
      { preset: "custom", dateFrom: "2026-11-01", dateTo: "2026-11-30" },
      { now: fixedNow }
    );
    assert.equal(custom.dateFrom, "2026-11-01");
    assert.equal(custom.dateTo, "2026-11-30");

    const allTime = resolveReportingPeriod({ preset: "all_time" }, { now: fixedNow });
    assert.equal(allTime.isAllTime, true);
    assert.equal(allTime.dateFrom, null);
    assert.equal(allTime.dateTo, null);
    assert.equal(allTime.startTimestamp, null);
    assert.equal(allTime.endExclusiveTimestamp, null);
    assert.equal(allTime.asOfDate, "2026-12-06");
  });

  it("handles Colombo timezone midnight boundary accurately", () => {
    // 2026-12-06 18:45 UTC is 2026-12-07 00:15 in Asia/Colombo
    const colomboNextDay = new Date("2026-12-06T18:45:00Z");
    assert.equal(colomboTodayIso(colomboNextDay), "2026-12-07");
    assert.equal(mondayOfColomboWeek("2026-12-07"), "2026-12-07");
  });

  it("enforces strict calendar & leap-year validation and rejects ambiguous/invalid params", () => {
    assert.equal(parseStrictIsoDate("2024-02-29"), "2024-02-29");
    assert.throws(() => parseStrictIsoDate("2025-02-29"), /not a valid calendar date/);
    assert.throws(() => parseStrictIsoDate("2026-02-30"), /not a valid calendar date/);
    assert.throws(() => parseStrictIsoDate("2026-04-31"), /not a valid calendar date/);
    assert.throws(() => parseStrictIsoDate("2026-13-01"), /not a valid calendar date/);
    assert.throws(() => parseStrictIsoDate("06-12-2026"), /YYYY-MM-DD/);

    assert.throws(
      () =>
        resolveReportingPeriod(
          { preset: "custom", dateFrom: "2026-11-10", dateTo: "2026-11-01" },
          { now: fixedNow }
        ),
      /dateFrom cannot be after dateTo/
    );
    assert.throws(
      () =>
        resolveReportingPeriod(
          { preset: "specific_date", date: "2026-12-07" },
          { now: fixedNow }
        ),
      /cannot be in the future/
    );
    assert.throws(
      () =>
        resolveReportingPeriod(
          { preset: "all_time", dateFrom: "2026-11-01" },
          { now: fixedNow }
        ),
      /cannot be combined/
    );
    assert.throws(
      () =>
        resolveReportingPeriod(
          { preset: "today", date: "2026-12-05" },
          { now: fixedNow }
        ),
      /Conflicting date parameters/
    );
    assert.throws(
      () => resolveReportingPeriod({ preset: "unknown_mode" }, { now: fixedNow }),
      /Invalid reporting preset/
    );
    assert.throws(
      () => resolveReportingPeriod({ preset: "specific_date" }, { now: fixedNow }),
      /requires a valid date/
    );
    assert.throws(
      () =>
        resolveReportingPeriod(
          { preset: "custom", dateFrom: "2026-11-01" },
          { now: fixedNow }
        ),
      /requires both dateFrom and dateTo/
    );
  });

  it("computes daysBetweenInclusive accurately", () => {
    assert.equal(daysBetweenInclusive("2026-12-01", "2026-12-01"), 1);
    assert.equal(daysBetweenInclusive("2026-11-01", "2026-11-30"), 30);
  });

  it("performs exact BigInt cents arithmetic for large NUMERIC aggregates without float drift", () => {
    const hugeA = "9007199254740991.50"; // > Number.MAX_SAFE_INTEGER / 100
    const hugeB = "1000000000000.55";
    assert.equal(addDecimals(hugeA, hugeB), "9008199254740992.05");
    assert.equal(subtractDecimals(hugeA, "0.51"), "9007199254740990.99");
    assert.equal(sumDecimals(["100000.00", "25000.00", "-5000.00"]), "120000.00");
    assert.equal(centsToDecimal(decimalToCents("-12345.67")), "-12345.67");
  });

  it("flags historicalAsOfOutstanding unavailable when unbacked cancelled invoices exist", async () => {
    const mockPool = {
      query: async (sql: string) => {
        if (sql.includes("unbacked_cancelled_count")) {
          return {
            rows: [
              {
                as_of_outstanding: "50000.00",
                as_of_open_count: 1,
                as_of_refund_liabilities: "0.00",
                unbacked_cancelled_count: 1,
              },
            ],
          };
        }
        return { rows: [] };
      },
    } as unknown as Pool;

    const report = await fetchStage03FinancialReport(mockPool, "2026-11-01", "2026-11-30");
    assert.equal(report.outstanding.historicalAsOfOutstanding.available, false);
    assert.equal(report.outstanding.historicalAsOfOutstanding.total, null);
    assert.match(
      report.outstanding.historicalAsOfOutstanding.unavailableReason ?? "",
      /lack credit note records/
    );
  });
});
