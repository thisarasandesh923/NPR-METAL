import { testDom } from "./domSetup.ts";
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../App.tsx";
import {
  CHRISTMAS_MODE_STORAGE_KEY,
  getInitialChristmasMode,
  isChristmasSeasonDate,
  saveChristmasModePreference,
} from "../features/seasonal/christmasSeason.ts";
import type { AuthUser } from "../types/auth.ts";

function jsonResponse(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 15));
}

describe("Christmas Seasonal UI — Date Window, Persistence & Overlay Safety", () => {
  let container: HTMLElement;
  let root: Root | null = null;
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    testDom.window.localStorage.clear();
    testDom.window.sessionStorage.clear();
    testDom.window.document.body.innerHTML = "<div id='root'></div>";
    container = testDom.window.document.getElementById("root")!;
    originalFetch = globalThis.fetch;
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    globalThis.fetch = originalFetch;
  });

  it("enables Christmas window strictly from Dec 22 through Dec 31 in Asia/Colombo", () => {
    // 2026-12-21T18:29:00Z = 2026-12-21 23:59 Colombo -> false
    assert.equal(isChristmasSeasonDate(new Date("2026-12-21T18:29:00Z")), false);
    // 2026-12-21T18:35:00Z = 2026-12-22 00:05 Colombo -> true
    assert.equal(isChristmasSeasonDate(new Date("2026-12-21T18:35:00Z")), true);
    // Dec 25 -> true
    assert.equal(isChristmasSeasonDate(new Date("2026-12-25T06:00:00Z")), true);
    // 2026-12-31T18:20:00Z = 2026-12-31 23:50 Colombo -> true
    assert.equal(isChristmasSeasonDate(new Date("2026-12-31T18:20:00Z")), true);
    // 2026-12-31T18:35:00Z = 2027-01-01 00:05 Colombo -> false
    assert.equal(isChristmasSeasonDate(new Date("2026-12-31T18:35:00Z")), false);
  });

  it("respects localStorage opt-out and opt-in overrides", () => {
    const inSeason = new Date("2026-12-24T10:00:00Z");
    const offSeason = new Date("2026-11-15T10:00:00Z");

    assert.equal(getInitialChristmasMode(testDom.window.localStorage, inSeason), true);
    assert.equal(getInitialChristmasMode(testDom.window.localStorage, offSeason), false);

    saveChristmasModePreference(false, testDom.window.localStorage);
    assert.equal(
      testDom.window.localStorage.getItem(CHRISTMAS_MODE_STORAGE_KEY),
      "off"
    );
    assert.equal(getInitialChristmasMode(testDom.window.localStorage, inSeason), false);

    saveChristmasModePreference(true, testDom.window.localStorage);
    assert.equal(getInitialChristmasMode(testDom.window.localStorage, offSeason), true);
  });

  it("renders non-blocking print-safe seasonal UI on landing page and toggles cleanly", async () => {
    globalThis.fetch = (async (url: string) => {
      if (url === "/api/auth/me") {
        return jsonResponse(401, { success: false, error: { message: "Unauthenticated" } });
      }
      return jsonResponse(404, { success: false });
    }) as typeof fetch;

    await act(async () => {
      root = createRoot(container);
      root.render(React.createElement(App));
      await flushMicrotasks();
      await flushMicrotasks();
    });

    const snowfall = container.querySelector('[data-testid="christmas-snowfall"]');
    const lights = container.querySelector('[data-testid="christmas-lights"]');
    const santaHat = container.querySelector('[data-testid="christmas-santa-hat"]');
    const greeting = container.querySelector('[data-testid="christmas-greeting-hero"]');
    const toggle = container.querySelector(
      '[data-testid="christmas-mode-toggle"]'
    ) as HTMLButtonElement | null;

    assert.ok(snowfall, "Snowfall should render when Christmas mode is active");
    assert.ok(lights, "Header lights should render when Christmas mode is active");
    assert.ok(santaHat, "Santa hat overlay should render on logo");
    assert.ok(greeting, "Greeting badge should render");
    assert.ok(toggle, "Christmas mode toggle should render");

    assert.match(greeting.textContent ?? "", /Merry Christmas/);
    assert.match(greeting.textContent ?? "", /සුභ නත්තලක්/);
    assert.ok(snowfall.className.includes("pointer-events-none"));
    assert.ok(snowfall.className.includes("no-print"));
    assert.ok(lights.className.includes("pointer-events-none"));
    assert.ok(lights.className.includes("no-print"));
    assert.ok(santaHat.getAttribute("class")?.includes("pointer-events-none"));
    assert.ok(santaHat.getAttribute("class")?.includes("no-print"));

    const flakes = Array.from(snowfall.querySelectorAll(".christmas-snowflake"));
    assert.ok(
      flakes.length >= 60 && flakes.length <= 80,
      `Expected 60-80 desktop snowflakes, got ${flakes.length}`
    );
    const mobileFlakes = flakes.filter(
      (f) => !f.className.includes("christmas-flake-desktop-only")
    );
    assert.ok(
      mobileFlakes.length >= 25 && mobileFlakes.length <= 35,
      `Expected 25-35 mobile snowflakes, got ${mobileFlakes.length}`
    );
    for (const f of flakes) {
      const text = f.textContent ?? "";
      assert.ok(
        text.includes("❄") || text.includes("❅") || text.includes("❆"),
        `Expected six-point snowflake glyph, got ${text}`
      );
      const size = Number.parseFloat((f as HTMLElement).style.fontSize);
      assert.ok(size >= 8 && size <= 18, `Expected 8-18px desktop size, got ${size}`);
    }

    // Toggle OFF and verify persistence + removal
    await act(async () => {
      toggle.click();
      await flushMicrotasks();
    });

    assert.equal(
      testDom.window.localStorage.getItem(CHRISTMAS_MODE_STORAGE_KEY),
      "off"
    );
    assert.equal(container.querySelector('[data-testid="christmas-snowfall"]'), null);
    assert.equal(container.querySelector('[data-testid="christmas-lights"]'), null);
    assert.equal(container.querySelector('[data-testid="christmas-santa-hat"]'), null);
    assert.equal(toggle.getAttribute("aria-checked"), "false");
  });

  it("renders Christmas UI in authenticated header and sidebar without affecting app shell", async () => {
    const ownerUser: AuthUser = {
      id: "owner-1",
      username: "owner1",
      fullName: "Nalaka Owner",
      role: "OWNER",
    };

    globalThis.fetch = (async (url: string) => {
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: ownerUser,
            features: {
              stage17BusinessDatesEnabled: true,
              stage17NonCashEnabled: true,
              colomboToday: "2026-12-22",
            },
          },
        });
      }
      return jsonResponse(200, { success: true, data: {} });
    }) as typeof fetch;

    await act(async () => {
      root = createRoot(container);
      root.render(React.createElement(App));
      await flushMicrotasks();
      await flushMicrotasks();
    });

    assert.ok(container.querySelector('[data-testid="christmas-snowfall"]'));
    assert.ok(container.querySelector('[data-testid="christmas-lights"]'));
    assert.ok(container.querySelector('[data-testid="christmas-santa-hat"]'));
    assert.ok(container.querySelector('[data-testid="christmas-greeting-header"]'));
    assert.ok(container.querySelector('[data-testid="christmas-mode-toggle"]'));
  });
});
