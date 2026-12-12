import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "./domSetup.ts";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AuthProvider } from "../context/AuthContext.tsx";
import { LanguageProvider } from "../i18n/LanguageContext.tsx";
import { InstallAppButton } from "../components/ui/InstallAppButton.tsx";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_ROOT = path.resolve(__dirname, "..", "..");

function flush(ms = 20): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function renderWithProviders(
  root: Root,
  lang: "en" | "si",
  variant: "header" | "landing"
): Promise<void> {
  window.localStorage.setItem("npr_preferred_language", lang);
  return act(async () => {
    root.render(
      React.createElement(
        AuthProvider,
        null,
        React.createElement(
          LanguageProvider,
          null,
          React.createElement(InstallAppButton, { variant })
        )
      )
    );
    await flush();
  });
}

describe("Stage 14C: PWA branding, manifest & InstallAppButton", () => {
  let container: HTMLDivElement;
  let root: Root;
  const origMatchMedia = window.matchMedia;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ success: false }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
      await flush();
    });
    container.remove();
    window.matchMedia = origMatchMedia;
    globalThis.fetch = origFetch;
  });

  it("1. Renders English Install App button and shows browser fallback instructions without auto-prompting", async () => {
    await renderWithProviders(root, "en", "landing");

    const btn = container.querySelector("button");
    assert.ok(btn, "Install App button should render");
    assert.match(btn.textContent ?? "", /Install App/);

    await act(async () => {
      btn.click();
      await flush();
    });

    const dialog = container.querySelector('[role="dialog"]');
    assert.ok(dialog, "Fallback install instructions dialog should open");
    assert.match(dialog.textContent ?? "", /Windows Chrome \/ Edge/);
    assert.match(dialog.textContent ?? "", /Android Chrome/);
    assert.match(dialog.textContent ?? "", /iPhone \/ iPad Safari/);
  });

  it("2. Renders Sinhala Install App labels when Sinhala language is active", async () => {
    await renderWithProviders(root, "si", "header");

    const btn = container.querySelector("button");
    assert.ok(btn);
    assert.match(btn.textContent ?? "", /යෙදුම ස්ථාපනය/);

    await act(async () => {
      btn.click();
      await flush();
    });
    const dialog = container.querySelector('[role="dialog"]');
    assert.ok(dialog);
    assert.match(dialog.textContent ?? "", /NPR Metal Crusher යෙදුම ස්ථාපනය කරන්න/);
  });

  it("3. Triggers beforeinstallprompt only on user click and hides after accepted install", async () => {
    let promptCalled = 0;
    await renderWithProviders(root, "en", "landing");

    const evt = new Event("beforeinstallprompt") as Event & {
      platforms: string[];
      userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
      prompt: () => Promise<void>;
    };
    evt.platforms = ["web"];
    evt.prompt = async () => {
      promptCalled += 1;
    };
    evt.userChoice = Promise.resolve({ outcome: "accepted", platform: "web" });

    await act(async () => {
      window.dispatchEvent(evt);
      await flush();
    });
    assert.equal(promptCalled, 0, "Must never auto-trigger install prompt");

    const btn = container.querySelector("button");
    assert.ok(btn);
    await act(async () => {
      btn.click();
      await flush();
    });

    assert.equal(promptCalled, 1, "User click should trigger deferred prompt");
    assert.equal(
      container.querySelector("button"),
      null,
      "Install button should hide after accepted install"
    );
  });

  it("4. Hides Install App button when already running in standalone display mode", async () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes("standalone"),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;

    await renderWithProviders(root, "en", "landing");

    assert.equal(container.querySelector("button"), null);
  });

  it("5. Web manifest and index.html declare required NPR PWA metadata without a service worker", () => {
    const manifestRaw = readFileSync(
      path.join(FRONTEND_ROOT, "public", "manifest.webmanifest"),
      "utf8"
    );
    const manifest = JSON.parse(manifestRaw) as {
      id: string;
      name: string;
      short_name: string;
      display: string;
      theme_color: string;
      background_color: string;
      start_url: string;
      scope: string;
      icons: Array<{ src: string; sizes: string; purpose?: string }>;
    };

    assert.equal(manifest.name, "NPR Metal Crusher Workshop System");
    assert.equal(manifest.short_name, "NPR Metal Crusher");
    assert.equal(manifest.display, "standalone");
    assert.equal(manifest.theme_color, "#092547");
    assert.equal(manifest.background_color, "#ffffff");
    assert.equal(manifest.start_url, "/");
    assert.equal(manifest.scope, "/");
    assert.ok(manifest.icons.some((i) => i.sizes === "192x192" && i.src === "/icon-192.png"));
    assert.ok(manifest.icons.some((i) => i.sizes === "512x512" && i.src === "/icon-512.png"));
    assert.ok(
      manifest.icons.some(
        (i) => i.sizes === "512x512" && i.purpose === "maskable" && i.src === "/icon-512-maskable.png"
      )
    );

    const html = readFileSync(path.join(FRONTEND_ROOT, "index.html"), "utf8");
    assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/);
    assert.match(html, /rel="icon" href="\/favicon\.ico"/);
    assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="\/apple-touch-icon\.png"/);
    assert.match(html, /name="theme-color" content="#092547"/);
  });
});
