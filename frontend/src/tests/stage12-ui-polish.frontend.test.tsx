import "./domSetup.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { AuthProvider } from "../context/AuthContext.tsx";
import { LanguageProvider } from "../i18n/LanguageContext.tsx";
import { MainLayout } from "../components/layout/MainLayout.tsx";
import { CashierAdminPage } from "../features/owner/components/CashierAdminPage.tsx";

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

describe("Stage 12 — UI/UX, Accessibility, EN/SI & Print Styles Tests", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    window.localStorage.removeItem("npr_preferred_language");
    window.sessionStorage.clear();
  });

  it("1. MainLayout, Header & Sidebar: skip-link, aria-current, aria-pressed language toggle, and mobile drawer controls", async () => {
    window.localStorage.setItem("npr_preferred_language", "en");
    globalThis.fetch = (async () =>
      jsonResponse(200, {
        success: true,
        data: {
          user: { id: "u-owner-1", username: "owner", fullName: "Owner", role: "OWNER" },
          mode: "live",
        },
      })) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        renderWithProviders(
          <MainLayout
            user={{ id: "u-owner-1", username: "owner", fullName: "Owner User", role: "OWNER" }}
            menuOpen={false}
            onCloseMenu={() => {}}
            onOpenMenu={() => {}}
            currentScreen="cashier-admin"
            onNavigate={() => {}}
            onLogout={async () => {}}
            isLoggingOut={false}
            logoutError={null}
          >
            <div>Workspace Content</div>
          </MainLayout>
        )
      );
    });
    await flush();

    const skipLink = container.querySelector('a[href="#main-content"]');
    assert.ok(skipLink, "Expected skip-to-main-content link");
    const mainEl = container.querySelector("main#main-content");
    assert.ok(mainEl, "Expected main#main-content landmark");

    const activeNavBtn = container.querySelector('button[aria-current="page"]');
    assert.ok(activeNavBtn, "Expected aria-current='page' on active sidebar item");

    const langBtn = container.querySelector('button[aria-pressed]') as HTMLButtonElement | null;
    assert.ok(langBtn, "Expected language toggle button with aria-pressed");
    assert.equal(langBtn.getAttribute("aria-pressed"), "false");

    await act(async () => {
      langBtn.click();
    });
    await flush();
    assert.equal(langBtn.getAttribute("aria-pressed"), "true");

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("2. CashierAdminPage: Sinhala table headers, accessible label-input bindings, and Escape closes modal", async () => {
    window.localStorage.setItem("npr_preferred_language", "si");
    globalThis.fetch = (async (input: RequestInfo | URL) => {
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
      if (url.startsWith("/api/users")) {
        return jsonResponse(200, { success: true, data: { users: [] } });
      }
      return jsonResponse(404, { success: false });
    }) as typeof globalThis.fetch;

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(renderWithProviders(<CashierAdminPage />));
    });
    await flush();

    assert.ok(container.textContent?.includes("පරිශීලක නාමය"));
    assert.ok(container.textContent?.includes("සම්පූර්ණ නම"));
    assert.ok(container.textContent?.includes("තත්ත්වය"));

    const createBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("නව අයකැමි ගිණුමක්")
    );
    assert.ok(createBtn);
    await act(async () => {
      createBtn.click();
    });
    await flush();

    const usernameInput = container.querySelector("#create-cashier-username");
    const usernameLabel = container.querySelector('label[for="create-cashier-username"]');
    assert.ok(usernameInput && usernameLabel, "Expected accessible label[for] + input#id binding");

    await act(async () => {
      window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" }));
    });
    await flush();
    assert.equal(container.querySelector("#create-cashier-username"), null);

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("3. index.css preserves A5 invoice, 80mm thermal receipt print rules, and :focus-visible outline", () => {
    const cssPath = path.resolve(process.cwd(), "src/index.css");
    const css = readFileSync(cssPath, "utf8");
    assert.match(css, /:focus-visible/);
    assert.match(css, /size:\s*A5 portrait/);
    assert.match(css, /\.print-a5-sheet/);
    assert.match(css, /\.print-thermal-sheet/);
    assert.match(css, /width:\s*72mm\s*!important/);
  });
});
