import "./domSetup.ts";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { AuthProvider } from "../context/AuthContext.tsx";
import { LanguageProvider } from "../i18n/LanguageContext.tsx";
import { PayrollPage } from "../features/payroll/PayrollPage.tsx";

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

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

function setInputValue(el: HTMLInputElement | HTMLSelectElement, val: string) {
  const proto =
    el.tagName === "SELECT"
      ? window.HTMLSelectElement.prototype
      : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
  setter.call(el, val);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function createBaseFetch(options?: {
  role?: "OWNER" | "CASHIER";
  initialExpenses?: Array<Record<string, unknown>>;
  onPostExpense?: (body: Record<string, unknown>) => Promise<Response> | Response;
}) {
  const role = options?.role ?? "CASHIER";
  const expensesList = options?.initialExpenses ?? [
    {
      id: 1,
      expenseNumber: "NPR-EXP-000001",
      expenseDate: "2026-12-08",
      category: "FUEL",
      description: "Generator diesel",
      amount: "10000.00",
      recordedByName: "Cashier One",
      recordedByRole: "CASHIER",
      createdAt: "2026-12-08T09:00:00Z",
    },
    {
      id: 2,
      expenseNumber: "NPR-EXP-000002",
      expenseDate: "2026-12-07",
      category: "TEA",
      description: "Morning tea",
      amount: "2000.00",
      recordedByName: "Owner One",
      recordedByRole: "OWNER",
      createdAt: "2026-12-07T09:00:00Z",
    },
  ];

  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url === "/api/auth/me") {
      return jsonResponse(200, {
        success: true,
        data: {
          user: {
            id: role === "OWNER" ? "owner-1" : "cashier-1",
            username: role.toLowerCase(),
            fullName: role === "OWNER" ? "Owner User" : "Cashier User",
            role,
          },
          mode: "live",
        },
      });
    }
    if (url.startsWith("/api/workers")) {
      return jsonResponse(200, { success: true, data: { workers: [] } });
    }
    if (url.startsWith("/api/payroll/compensation")) {
      return jsonResponse(200, { success: true, data: { profiles: [] } });
    }
    if (url.startsWith("/api/payroll/periods")) {
      return jsonResponse(200, { success: true, data: { periods: [] } });
    }
    if (url.startsWith("/api/payroll/advances")) {
      return jsonResponse(200, { success: true, data: { advances: [] } });
    }
    if (url.startsWith("/api/payroll/payments")) {
      return jsonResponse(200, { success: true, data: { payments: [] } });
    }
    if (url.startsWith("/api/expenses") && (!init?.method || init.method === "GET")) {
      return jsonResponse(200, { success: true, data: { expenses: expensesList } });
    }
    if (url === "/api/expenses" && init?.method === "POST") {
      const parsed = JSON.parse(String(init.body)) as Record<string, unknown>;
      if (options?.onPostExpense) {
        return options.onPostExpense(parsed);
      }
      return jsonResponse(201, {
        success: true,
        data: {
          replayed: false,
          expense: {
            id: 99,
            expenseNumber: "NPR-EXP-000099",
            expenseDate: parsed.expenseDate,
            category: parsed.category,
            description: parsed.description,
            amount: parsed.amount,
            recordedByName: "Cashier User",
            recordedByRole: role,
            createdAt: new Date().toISOString(),
          },
        },
      });
    }
    return jsonResponse(404, { success: false, error: { message: "Not found" } });
  }) as typeof globalThis.fetch;
}

async function openExpensesTab(container: HTMLElement) {
  await flush();
  await flush();
  const expTabBtn = Array.from(container.querySelectorAll("button")).find((b) =>
    b.textContent?.includes("Operating Expenses")
  )!;
  assert.ok(expTabBtn, "Operating Expenses tab button must exist");
  await act(async () => {
    expTabBtn.click();
  });
  await flush();
}

describe("Stage 08 — Expense Management Frontend Acceptance Tests", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    window.localStorage.removeItem("npr_preferred_language");
  });

  it("1. Submits valid operational expense with category, amount, description, and idempotencyKey", async () => {
    window.localStorage.setItem("npr_preferred_language", "en");
    let capturedBody: Record<string, unknown> | null = null;
    globalThis.fetch = createBaseFetch({
      onPostExpense: (body) => {
        capturedBody = body;
        return jsonResponse(201, {
          success: true,
          data: {
            replayed: false,
            expense: {
              id: 10,
              expenseNumber: "NPR-EXP-000010",
              expenseDate: body.expenseDate,
              category: body.category,
              description: body.description,
              amount: body.amount,
              recordedByRole: "CASHIER",
              createdAt: new Date().toISOString(),
            },
          },
        });
      },
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(renderWithProviders(<PayrollPage />));
    });
    await openExpensesTab(container);

    const catSelect = container.querySelector<HTMLSelectElement>("select[aria-label='Expense Category']")!;
    const descInput = container.querySelector<HTMLInputElement>("input[placeholder*='description']")!;
    const amtInput = container.querySelector<HTMLInputElement>("input[placeholder='Amount (LKR)']")!;
    const form = container.querySelector("form")!;

    await act(async () => {
      setInputValue(catSelect, "DRIVER_TIPS");
      setInputValue(descInput, "Tipper driver trip bonus");
      setInputValue(amtInput, "750.00");
    });
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush();

    assert.equal(capturedBody?.["category"], "DRIVER_TIPS");
    assert.equal(capturedBody?.["amount"], "750.00");
    assert.equal(capturedBody?.["description"], "Tipper driver trip bonus");
    assert.ok(String(capturedBody?.["idempotencyKey"]).length >= 16);
    assert.ok(container.textContent?.includes("NPR-EXP-000010"));

    await act(async () => { root.unmount(); });
    container.remove();
  });

  it("2. Displays all 9 categories and prevents bypassing Payroll for SALARY_PAYMENTS & SALARY_ADVANCES", async () => {
    window.localStorage.setItem("npr_preferred_language", "en");
    let postCalls = 0;
    globalThis.fetch = createBaseFetch({
      onPostExpense: () => {
        postCalls++;
        return jsonResponse(201, { success: true, data: {} });
      },
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(renderWithProviders(<PayrollPage />));
    });
    await openExpensesTab(container);

    const catSelect = container.querySelector<HTMLSelectElement>("select[aria-label='Expense Category']")!;
    const options = Array.from(catSelect.options).map((o) => o.value);
    for (const expected of [
      "FUEL",
      "DRIVER_TIPS",
      "ELECTRICITY",
      "WATER",
      "TEA",
      "LUNCH",
      "OTHER",
      "SALARY_PAYMENTS",
      "SALARY_ADVANCES",
    ]) {
      assert.ok(options.includes(expected), `Missing category ${expected}`);
    }

    const descInput = container.querySelector<HTMLInputElement>("input[placeholder*='description']")!;
    const amtInput = container.querySelector<HTMLInputElement>("input[placeholder='Amount (LKR)']")!;
    const form = container.querySelector("form")!;

    await act(async () => {
      setInputValue(catSelect, "SALARY_PAYMENTS");
      setInputValue(descInput, "Bypass salary");
      setInputValue(amtInput, "5000.00");
    });
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush();

    assert.equal(postCalls, 0, "SALARY_PAYMENTS must never submit to /api/expenses");
    assert.ok(container.textContent?.includes("authoritative Payroll or Advances tab"));

    await act(async () => { root.unmount(); });
    container.remove();
  });

  it("3. Rejects invalid/excessive-precision amounts and requires meaningful description for OTHER", async () => {
    window.localStorage.setItem("npr_preferred_language", "en");
    let postCalls = 0;
    globalThis.fetch = createBaseFetch({
      onPostExpense: () => {
        postCalls++;
        return jsonResponse(201, { success: true, data: {} });
      },
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(renderWithProviders(<PayrollPage />));
    });
    await openExpensesTab(container);

    const catSelect = container.querySelector<HTMLSelectElement>("select[aria-label='Expense Category']")!;
    const descInput = container.querySelector<HTMLInputElement>("input[placeholder*='description']")!;
    const amtInput = container.querySelector<HTMLInputElement>("input[placeholder='Amount (LKR)']")!;
    const form = container.querySelector("form")!;

    // Excessive precision (3 decimals)
    await act(async () => {
      setInputValue(catSelect, "FUEL");
      setInputValue(descInput, "Diesel");
      setInputValue(amtInput, "100.123");
    });
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush();
    assert.equal(postCalls, 0);

    // OTHER with meaningless/short description
    await act(async () => {
      setInputValue(catSelect, "OTHER");
      setInputValue(descInput, "...");
      setInputValue(amtInput, "100.00");
    });
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush();
    assert.equal(postCalls, 0);

    await act(async () => { root.unmount(); });
    container.remove();
  });

  it("4. Prevents double-click duplicate submissions and preserves idempotencyKey across API error retries", async () => {
    window.localStorage.setItem("npr_preferred_language", "en");
    const keys: string[] = [];
    let shouldFail = true;

    globalThis.fetch = createBaseFetch({
      onPostExpense: async (body) => {
        keys.push(String(body.idempotencyKey));
        await new Promise((r) => setTimeout(r, 50));
        if (shouldFail) {
          return jsonResponse(500, { success: false, error: { message: "Temporary failure" } });
        }
        return jsonResponse(201, {
          success: true,
          data: {
            replayed: false,
            expense: {
              id: 50,
              expenseNumber: "NPR-EXP-000050",
              expenseDate: body.expenseDate,
              category: body.category,
              description: body.description,
              amount: body.amount,
              recordedByRole: "CASHIER",
              createdAt: new Date().toISOString(),
            },
          },
        });
      },
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(renderWithProviders(<PayrollPage />));
    });
    await openExpensesTab(container);

    const descInput = container.querySelector<HTMLInputElement>("input[placeholder*='description']")!;
    const amtInput = container.querySelector<HTMLInputElement>("input[placeholder='Amount (LKR)']")!;
    const form = container.querySelector("form")!;

    await act(async () => {
      setInputValue(descInput, "Generator oil");
      setInputValue(amtInput, "2500.00");
    });

    // Rapid double submit
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await new Promise((r) => setTimeout(r, 80));
    await flush();

    assert.equal(keys.length, 1, "Double submit must trigger only 1 POST");
    assert.ok(container.textContent?.includes("Temporary failure"));

    // Retry after error preserves same idempotencyKey
    shouldFail = false;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await new Promise((r) => setTimeout(r, 80));
    await flush();

    assert.equal(keys.length, 2);
    assert.equal(keys[1], keys[0], "Retry must reuse same idempotencyKey");
    assert.ok(container.textContent?.includes("NPR-EXP-000050"));

    await act(async () => { root.unmount(); });
    container.remove();
  });

  it("5. Filters expense history by search, category, and date range and updates Filtered Total", async () => {
    window.localStorage.setItem("npr_preferred_language", "en");
    globalThis.fetch = createBaseFetch();

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(renderWithProviders(<PayrollPage />));
    });
    await openExpensesTab(container);

    assert.ok(container.textContent?.includes("12,000.00"));

    const filterCat = container.querySelector<HTMLSelectElement>("select[aria-label='Filter Expense Category']")!;
    await act(async () => {
      setInputValue(filterCat, "TEA");
    });
    await flush();

    assert.ok(container.textContent?.includes("2,000.00"));
    assert.equal(container.textContent?.includes("NPR-EXP-000001"), false);
    assert.ok(container.textContent?.includes("NPR-EXP-000002"));

    const dateFrom = container.querySelector<HTMLInputElement>("input[aria-label='From Date']")!;
    await act(async () => {
      setInputValue(dateFrom, "2026-12-08");
    });
    await flush();
    assert.ok(container.textContent?.includes("No expense records match"));

    await act(async () => { root.unmount(); });
    container.remove();
  });

  it("6. Renders Sinhala labels cleanly and enforces Owner vs Cashier tab boundaries", async () => {
    window.localStorage.setItem("npr_preferred_language", "si");
    globalThis.fetch = createBaseFetch({ role: "CASHIER" });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(renderWithProviders(<PayrollPage />));
    });
    await openExpensesTab(container);

    assert.ok(container.textContent?.includes("වියදම් කළමනාකරණය"));
    assert.ok(container.textContent?.includes("ඉන්ධන වියදම්"));
    // Cashier must NOT see Owner-only Payment Receipts & Adjustments tab
    assert.equal(container.textContent?.includes("Payment Receipts & Adjustments"), false);

    await act(async () => { root.unmount(); });
    container.remove();
  });
});
