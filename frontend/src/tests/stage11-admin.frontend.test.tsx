import "./domSetup.ts";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { AuthProvider } from "../context/AuthContext.tsx";
import { LanguageProvider } from "../i18n/LanguageContext.tsx";
import { CashierAdminPage } from "../features/owner/components/CashierAdminPage.tsx";
import { canAccessScreen, getNavItemsForRole } from "../features/auth/authNavigation.ts";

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

describe("Stage 11 — Owner Cashier Administration Frontend Tests", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    window.localStorage.removeItem("npr_preferred_language");
    window.sessionStorage.clear();
  });

  it("1. Navigation RBAC: Owner sees cashier-admin screen; Cashier is denied", () => {
    assert.equal(canAccessScreen("OWNER", "cashier-admin"), true);
    assert.equal(canAccessScreen("CASHIER", "cashier-admin"), false);
    assert.ok(getNavItemsForRole("OWNER").some((item) => item.screen === "cashier-admin"));
    assert.ok(!getNavItemsForRole("CASHIER").some((item) => item.screen === "cashier-admin"));
  });

  it("2. Owner creates cashier with password validation, views activity, and Cashier sees Access Denied", async () => {
    window.localStorage.setItem("npr_preferred_language", "en");
    let createCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "u-owner-1", username: "owner", fullName: "Owner User", role: "OWNER" },
            mode: "live",
          },
        });
      }
      if (url === "/api/users" && init?.method === "POST") {
        createCalls += 1;
        return jsonResponse(201, {
          success: true,
          data: {
            user: {
              id: "u-cash-new",
              username: "kasun_cash",
              fullName: "Kasun Silva",
              role: "CASHIER",
              isActive: true,
              createdAt: "2026-12-12T08:00:00Z",
              updatedAt: "2026-12-12T08:00:00Z",
              activeSessionCount: 0,
              lastLoginAt: null,
            },
          },
        });
      }
      if (url.startsWith("/api/users")) {
        return jsonResponse(200, {
          success: true,
          data: {
            users: [
              {
                id: "u-cash-1",
                username: "nimal_cash",
                fullName: "Nimal Perera",
                role: "CASHIER",
                isActive: true,
                createdAt: "2026-12-01T08:00:00Z",
                updatedAt: "2026-12-01T08:00:00Z",
                activeSessionCount: 1,
                lastLoginAt: "2026-12-12T07:00:00Z",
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
      root.render(renderWithProviders(<CashierAdminPage />));
    });
    await flush();

    assert.ok(container.textContent?.includes("nimal_cash"));

    const createBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Create Cashier")
    );
    assert.ok(createBtn);
    await act(async () => {
      createBtn.click();
    });
    await flush();

    const inputs = Array.from(container.querySelectorAll("form input")) as HTMLInputElement[];
    assert.equal(inputs.length, 4);

    // Weak password rejected client-side without hitting API
    await act(async () => {
      setControlValue(inputs[0], "kasun_cash");
      setControlValue(inputs[1], "Kasun Silva");
      setControlValue(inputs[2], "weak");
      setControlValue(inputs[3], "weak");
    });

    const submitBtn = Array.from(container.querySelectorAll("form button[type='submit']")).at(0) as HTMLButtonElement;
    await act(async () => {
      submitBtn.click();
    });
    await flush();
    assert.equal(createCalls, 0);
    assert.ok(container.textContent?.includes("between 8 and 128 characters"));

    // Strong password succeeds
    await act(async () => {
      setControlValue(inputs[2], "StrongCashier!2026");
      setControlValue(inputs[3], "StrongCashier!2026");
    });
    await act(async () => {
      submitBtn.click();
    });
    await flush();
    assert.equal(createCalls, 1);
    assert.ok(container.textContent?.includes('Cashier account "kasun_cash" created successfully.'));

    await act(async () => {
      root.unmount();
    });

    // Cashier role renders Access Denied in Sinhala ("si")
    window.localStorage.setItem("npr_preferred_language", "si");
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: { id: "u-cash-1", username: "nimal_cash", fullName: "Nimal", role: "CASHIER" },
            mode: "live",
          },
        });
      }
      return jsonResponse(403, { success: false, error: { message: "Forbidden" } });
    }) as typeof globalThis.fetch;

    const cRoot = createRoot(container);
    await act(async () => {
      cRoot.render(renderWithProviders(<CashierAdminPage />));
    });
    await flush();

    assert.ok(container.textContent?.includes("ප්‍රවේශය ප්‍රතික්ෂේප විය"));

    await act(async () => {
      cRoot.unmount();
    });
    container.remove();
  });
});
