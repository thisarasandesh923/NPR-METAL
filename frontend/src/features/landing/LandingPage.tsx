import { useEffect, useState, useRef, type ComponentProps, type FormEvent } from "react";
import { ApiError } from "../../api/client.ts";
import { Icon } from "../../components/ui/Icon.tsx";
import { InstallAppButton } from "../../components/ui/InstallAppButton.tsx";
import { useAuth } from "../../context/AuthContext.tsx";
import {
  ChristmasGreetingBadge,
  ChristmasLightsBar,
  ChristmasLogoBadge,
  ChristmasModeToggle,
} from "../seasonal/ChristmasEffects.tsx";
import type { UserRole } from "../../types/auth.ts";

interface MaterialCardItem {
  name: string;
  description: string;
  image: string;
  alt: string;
}

interface FeatureCardItem {
  title: string;
  description: string;
  icon: ComponentProps<typeof Icon>["name"];
  highlights: string[];
}

const MATERIALS_CATALOG: MaterialCardItem[] = [
  {
    name: '3/4" Crushed Metal',
    description:
      "Crushed stone aggregate commonly used in concrete and general construction.",
    image: "/landing/material-34.jpg",
    alt: '3/4" Crushed Metal stone aggregate',
  },
  {
    name: "Quarry Dust",
    description:
      "Fine crushed material commonly used for construction mixing and block manufacturing.",
    image: "/landing/material-dust.jpg",
    alt: "Fine grey Quarry Dust aggregate",
  },
  {
    name: '6×9" Rubble',
    description:
      "Large stone aggregate commonly used for foundations and heavy civil construction.",
    image: "/landing/material-6x9.jpg",
    alt: '6×9" Rubble quarry stone aggregate',
  },
  {
    name: "Aggregate Base Coarse",
    description:
      "Graded aggregate commonly used for road foundations and compacted base layers.",
    image: "/landing/material-abc.jpg",
    alt: "Aggregate Base Coarse graded stone mixture",
  },
  {
    name: "Metal Grey",
    description:
      "Crushed aggregate used for suitable construction applications.",
    image: "/landing/material-metal-grey.jpg",
    alt: "Metal Grey crushed stone aggregate",
  },
];

const SYSTEM_FEATURES: FeatureCardItem[] = [
  {
    title: "Billing, Invoicing & Printing",
    description:
      "Streamlined aggregate invoice creation with clean A5 invoice and 80mm receipt printing.",
    icon: "invoice",
    highlights: ["Billing and Invoicing", "Invoice and Receipt Printing"],
  },
  {
    title: "Cash Collections & Customer Accounts",
    description:
      "Organized cash collection tracking paired with clear customer account statements.",
    icon: "cash",
    highlights: ["Cash Collections", "Customer Accounts and Statements"],
  },
  {
    title: "Material & Vehicle Pricing",
    description:
      "Structured material catalog and vehicle-category pricing management for daily dispatch.",
    icon: "check",
    highlights: ["Material and Vehicle Pricing"],
  },
  {
    title: "Production & Machinery Tracking",
    description:
      "Daily crushing output logs alongside machinery running hours and diesel usage monitoring.",
    icon: "sales",
    highlights: [
      "Daily Production Management",
      "Machinery and Diesel Tracking",
    ],
  },
  {
    title: "Workforce, Payroll & Expenses",
    description:
      "Worker attendance, salary advances, payroll preparation, and operational expense tracking.",
    icon: "customers",
    highlights: [
      "Worker Attendance",
      "Payroll and Advances",
      "Operational Expenses",
    ],
  },
  {
    title: "Approvals, Reporting & Installable PWA",
    description:
      "Owner approval workflows, financial reports, audit records, and desktop/mobile PWA support.",
    icon: "dashboard",
    highlights: [
      "Owner Approvals",
      "Financial Reports",
      "Audit Records",
      "PWA Installation",
    ],
  },
];

const NAV_LINKS = [
  { label: "Home", href: "#home" },
  { label: "Materials", href: "#materials" },
  { label: "Features", href: "#features" },
  { label: "About", href: "#about" },
  { label: "Contact", href: "#contact" },
];

export function LandingPage() {
  const { login, sessionNotice, clearSessionNotice } = useAuth();
  const [activeRole, setActiveRole] = useState<UserRole>("OWNER");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isRateLimited, setIsRateLimited] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const authCardRef = useRef<HTMLDivElement>(null);
  const usernameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll(".landing-reveal"));
    if (nodes.length === 0) return;

    if (typeof IntersectionObserver === "undefined") {
      nodes.forEach((el) => el.classList.add("landing-reveal-visible"));
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add("landing-reveal-visible");
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -24px 0px" }
    );

    nodes.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  const selectPortal = (role: UserRole) => {
    setActiveRole(role);
    setErrorMessage(null);
    setMobileNavOpen(false);
    clearSessionNotice();
    authCardRef.current?.scrollIntoView?.({ behavior: "smooth" });
    setTimeout(() => {
      usernameInputRef.current?.focus();
    }, 100);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    clearSessionNotice();
    setErrorMessage(null);
    setIsRateLimited(false);

    const trimmedUsername = username.trim();
    if (trimmedUsername.length < 3 || trimmedUsername.length > 50) {
      setErrorMessage(
        activeRole === "CASHIER"
          ? "කරුණාකර වලංගු පරිශීලක නාමයක් ඇතුළත් කරන්න (අක්ෂර 3-50)."
          : "Please enter a valid username (3 to 50 characters)."
      );
      return;
    }

    if (password.length === 0) {
      setErrorMessage(
        activeRole === "CASHIER"
          ? "කරුණාකර මුරපදය ඇතුළත් කරන්න."
          : "Please enter your password."
      );
      return;
    }

    setIsSubmitting(true);
    try {
      await login({
        username: trimmedUsername,
        password,
        portal: activeRole,
      });
      setPassword("");
    } catch (err) {
      setPassword("");
      if (err instanceof ApiError) {
        setIsRateLimited(err.status === 429);
        setErrorMessage(err.message);
      } else {
        setErrorMessage(
          activeRole === "CASHIER"
            ? "පිවිසීමේ දෝෂයක් සිදු විය. කරුණාකර නැවත උත්සාහ කරන්න."
            : "An unexpected sign-in error occurred. Please try again."
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const currentYear = new Date().getFullYear();

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#f4f7fb] text-[#092547]">
      {/* 1. Sticky Industrial Navigation Header */}
      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/90 shadow-xs backdrop-blur-md">
        <ChristmasLightsBar />
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <a
            href="#home"
            className="flex min-w-0 items-center gap-3 focus:outline-none"
          >
            <ChristmasLogoBadge>
              <img
                src="/icon-192.png"
                alt="NPR Metal Crusher"
                className="h-11 w-11 shrink-0 rounded-xl border border-slate-200 object-cover shadow-sm"
              />
            </ChristmasLogoBadge>
            <div className="min-w-0">
              <p className="truncate text-base font-black tracking-tight text-[#092547] sm:text-xl">
                NPR <span className="text-[#f58220]">METAL</span> CRUSHER
              </p>
              <p className="truncate text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">
                Seenimodara, Sri Lanka · Proprietor: Nalaka Ranasinghe
              </p>
            </div>
          </a>

          {/* Desktop Navigation Links */}
          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-6 lg:flex"
          >
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="landing-nav-link text-sm font-bold text-[#092547] transition hover:text-[#f58220]"
              >
                {link.label}
              </a>
            ))}
          </nav>

          {/* Header Actions & Mobile Menu Toggle */}
          <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
            <ChristmasModeToggle compact />
            <div className="hidden sm:block">
              <InstallAppButton variant="landing" />
            </div>

            <button
              type="button"
              id="header-owner-login-btn"
              onClick={() => selectPortal("OWNER")}
              className={`hidden items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition sm:inline-flex sm:px-3.5 sm:py-2.5 ${
                activeRole === "OWNER"
                  ? "bg-[#092547] text-white shadow-sm"
                  : "border border-slate-200 bg-white text-[#092547] hover:border-[#092547]/30 hover:bg-slate-50"
              }`}
            >
              <Icon name="lock" className="h-3.5 w-3.5 text-[#f58220]" />
              <span>Owner Login</span>
            </button>

            <button
              type="button"
              id="header-cashier-login-btn"
              onClick={() => selectPortal("CASHIER")}
              className={`hidden items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition sm:inline-flex sm:px-3.5 sm:py-2.5 ${
                activeRole === "CASHIER"
                  ? "bg-[#f58220] text-white shadow-[0_4px_16px_rgba(245,130,32,0.28)]"
                  : "border border-slate-200 bg-white text-[#092547] hover:border-[#f58220]/40 hover:bg-orange-50/40"
              }`}
            >
              <Icon name="invoice" className="h-3.5 w-3.5" />
              <span>කැෂියර් පිවිසුම</span>
            </button>

            <button
              type="button"
              aria-label="Toggle navigation menu"
              aria-expanded={mobileNavOpen}
              onClick={() => setMobileNavOpen((prev) => !prev)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#092547] transition hover:bg-slate-50 lg:hidden"
            >
              <svg
                className="h-5 w-5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              >
                {mobileNavOpen ? (
                  <>
                    <path d="M6 6l12 12" />
                    <path d="M18 6l-12 12" />
                  </>
                ) : (
                  <>
                    <path d="M4 7h16" />
                    <path d="M4 12h16" />
                    <path d="M4 17h16" />
                  </>
                )}
              </svg>
            </button>
          </div>
        </div>

        {/* Mobile Navigation Drawer */}
        {mobileNavOpen && (
          <div className="border-t border-slate-200 bg-white px-4 py-4 lg:hidden">
            <nav
              aria-label="Mobile navigation"
              className="flex flex-col gap-2"
            >
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMobileNavOpen(false)}
                  className="rounded-xl px-3 py-2.5 text-sm font-bold text-[#092547] transition hover:bg-slate-100 hover:text-[#f58220]"
                >
                  {link.label}
                </a>
              ))}
            </nav>
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
              <InstallAppButton variant="landing" />
              <button
                type="button"
                onClick={() => selectPortal("OWNER")}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#092547] px-3.5 py-2 text-xs font-bold text-white"
              >
                <Icon name="lock" className="h-3.5 w-3.5 text-[#f58220]" />
                <span>Owner Login</span>
              </button>
              <button
                type="button"
                onClick={() => selectPortal("CASHIER")}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#f58220] px-3.5 py-2 text-xs font-bold text-white"
              >
                <Icon name="invoice" className="h-3.5 w-3.5" />
                <span>කැෂියර් පිවිසුම</span>
              </button>
            </div>
          </div>
        )}
      </header>

      {/* 2. Hero Section with Industrial Crusher Plant Background & Dual Portal Auth */}
      <section
        id="home"
        className="relative overflow-hidden bg-[#092547] px-4 py-12 text-white sm:px-6 sm:py-16 lg:px-8 lg:py-20"
      >
        <img
          src="/landing/hero-crusher.jpg"
          alt=""
          aria-hidden="true"
          className="landing-hero-bg pointer-events-none absolute inset-0 h-full w-full object-cover object-[28%_center] opacity-85 sm:object-center"
        />
        <div
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#092547]/82 via-[#124F8C]/55 to-[#092547]/38"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#092547]/65 to-transparent"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -top-24 right-1/3 h-80 w-80 rounded-full bg-[#f58220]/15 blur-3xl"
          aria-hidden="true"
        />

        <div className="relative mx-auto max-w-7xl">
          <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-12 lg:gap-10">
            {/* Left 7 Columns: Industrial Hero Branding & Dual Portal Entry Cards */}
            <div className="lg:col-span-7">
              <ChristmasGreetingBadge variant="hero" />
              <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-orange-400/35 bg-orange-500/15 px-3.5 py-1 text-xs font-bold tracking-wide text-orange-200 backdrop-blur-xs">
                <span className="h-2 w-2 animate-pulse rounded-full bg-[#f58220]" />
                <span>CONSTRUCTION AGGREGATES &amp; WORKSHOP OPERATIONS</span>
              </div>

              <h1 className="text-3xl font-black tracking-tight text-white drop-shadow-[0_2px_10px_rgba(6,24,46,0.7)] sm:text-5xl sm:leading-tight">
                NPR Metal Crusher
                <span className="mt-1 block text-2xl font-bold tracking-normal text-slate-100 sm:text-3xl">
                  Billing &amp; Workshop Management System
                </span>
              </h1>

              <p className="mt-4 max-w-2xl text-sm leading-relaxed text-slate-100 drop-shadow-[0_1px_6px_rgba(6,24,46,0.75)] sm:text-base">
                An integrated industrial management solution designed to
                streamline aggregate billing, cash collections, production
                tracking, machinery operations, workforce management, and
                financial reporting.
              </p>

              {/* Two Distinct Entry Points */}
              <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div
                  onClick={() => selectPortal("OWNER")}
                  className={`group relative cursor-pointer rounded-2xl border p-5 backdrop-blur-md transition duration-200 sm:p-6 ${
                    activeRole === "OWNER"
                      ? "border-[#f58220] bg-white/15 shadow-[0_0_32px_rgba(245,130,32,0.2)] ring-2 ring-[#f58220]/50"
                      : "border-white/15 bg-white/10 hover:-translate-y-0.5 hover:border-white/35 hover:bg-white/15"
                  }`}
                >
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#092547] text-[#f58220] shadow-sm ring-1 ring-white/15">
                      <Icon name="lock" className="h-5 w-5" />
                    </div>
                    <span className="rounded-full bg-blue-400/20 px-2.5 py-0.5 text-[11px] font-bold text-blue-100">
                      Executive Management
                    </span>
                  </div>

                  <h2 className="text-lg font-bold text-white">Owner Login</h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-200">
                    Financial reports, live cash flow, material pricing, worker
                    payroll, and owner approvals.
                  </p>

                  <div className="mt-4 flex items-center gap-2 text-xs font-bold text-[#f58220] group-hover:text-orange-300">
                    <span>Sign In as Owner</span>
                    <Icon
                      name="arrow"
                      className="h-3.5 w-3.5 transition group-hover:translate-x-1"
                    />
                  </div>
                </div>

                <div
                  onClick={() => selectPortal("CASHIER")}
                  className={`group relative cursor-pointer rounded-2xl border p-5 backdrop-blur-md transition duration-200 sm:p-6 ${
                    activeRole === "CASHIER"
                      ? "border-[#f58220] bg-white/15 shadow-[0_0_32px_rgba(245,130,32,0.2)] ring-2 ring-[#f58220]/50"
                      : "border-white/15 bg-white/10 hover:-translate-y-0.5 hover:border-white/35 hover:bg-white/15"
                  }`}
                >
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#f58220] text-white shadow-sm">
                      <Icon name="invoice" className="h-5 w-5" />
                    </div>
                    <span className="rounded-full bg-orange-400/25 px-2.5 py-0.5 text-[11px] font-bold text-orange-100">
                      මුදල් අයකැමි කවුළුව
                    </span>
                  </div>

                  <h2 className="text-lg font-bold text-white">
                    කැෂියර් පිවිසුම
                  </h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-200">
                    දෛනික බිල්පත් නිකුත් කිරීම, මුදල් එකතු කිරීම, A5 සහ 80mm
                    මුද්‍රණය සහ මෙහෙයුම් සටහන්.
                  </p>

                  <div className="mt-4 flex items-center gap-2 text-xs font-bold text-[#f58220] group-hover:text-orange-300">
                    <span>කැෂියර් පිවිසුම වෙත</span>
                    <Icon
                      name="arrow"
                      className="h-3.5 w-3.5 transition group-hover:translate-x-1"
                    />
                  </div>
                </div>
              </div>

              {/* Operational Highlights */}
              <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-white/15 bg-white/10 p-3 backdrop-blur-xs">
                  <p className="text-[11px] font-semibold text-slate-300">
                    Invoicing
                  </p>
                  <p className="mt-0.5 text-sm font-extrabold text-white">
                    A5 &amp; 80mm Print
                  </p>
                </div>
                <div className="rounded-xl border border-white/15 bg-white/10 p-3 backdrop-blur-xs">
                  <p className="text-[11px] font-semibold text-slate-300">
                    Collections
                  </p>
                  <p className="mt-0.5 text-sm font-extrabold text-white">
                    Cash &amp; Balances
                  </p>
                </div>
                <div className="rounded-xl border border-white/15 bg-white/10 p-3 backdrop-blur-xs">
                  <p className="text-[11px] font-semibold text-slate-300">
                    Operations
                  </p>
                  <p className="mt-0.5 text-sm font-extrabold text-white">
                    Plant &amp; Diesel
                  </p>
                </div>
                <div className="rounded-xl border border-white/15 bg-white/10 p-3 backdrop-blur-xs">
                  <p className="text-[11px] font-semibold text-slate-300">
                    Platform
                  </p>
                  <p className="mt-0.5 text-sm font-extrabold text-white">
                    Installable PWA
                  </p>
                </div>
              </div>
            </div>

            {/* Right 5 Columns: Preserved Staff Authentication Card */}
            <div className="lg:col-span-5" ref={authCardRef} id="auth-card">
              <div className="rounded-3xl border border-white/20 bg-white p-6 text-[#092547] shadow-[0_24px_60px_rgba(6,24,46,0.55)] sm:p-8">
                {/* Role Switcher Tabs */}
                <div className="mb-6 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1">
                  <button
                    type="button"
                    id="tab-owner-login"
                    onClick={() => {
                      setActiveRole("OWNER");
                      setErrorMessage(null);
                    }}
                    className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-extrabold transition ${
                      activeRole === "OWNER"
                        ? "bg-[#092547] text-white shadow-sm"
                        : "text-slate-600 hover:text-[#092547]"
                    }`}
                  >
                    <Icon name="lock" className="h-3.5 w-3.5" />
                    <span>Owner Login</span>
                  </button>

                  <button
                    type="button"
                    id="tab-cashier-login"
                    onClick={() => {
                      setActiveRole("CASHIER");
                      setErrorMessage(null);
                    }}
                    className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-extrabold transition ${
                      activeRole === "CASHIER"
                        ? "bg-[#f58220] text-white shadow-sm"
                        : "text-slate-600 hover:text-[#092547]"
                    }`}
                  >
                    <Icon name="invoice" className="h-3.5 w-3.5" />
                    <span>කැෂියර් පිවිසුම</span>
                  </button>
                </div>

                {/* Form Header */}
                <div className="mb-5">
                  <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-[#edf3fa] px-2.5 py-0.5 text-xs font-bold text-[#124f8c]">
                    <Icon name="lock" className="h-3 w-3" />
                    <span>Staff Authentication</span>
                  </div>

                  <h2 className="text-xl font-black tracking-tight text-[#092547] sm:text-2xl">
                    Sign In to Billing System
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {activeRole === "CASHIER"
                      ? "දෛනික බිල්පත් සහ මෙහෙයුම් කටයුතු සඳහා පිවිසෙන්න."
                      : "Enter your assigned owner credentials to access management."}
                  </p>
                </div>

                {/* Alerts */}
                {sessionNotice && !errorMessage && (
                  <div
                    role="status"
                    className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900"
                  >
                    {sessionNotice}
                  </div>
                )}

                {errorMessage && (
                  <div
                    role="alert"
                    className={`mb-4 rounded-xl border px-4 py-3 text-xs font-semibold ${
                      isRateLimited
                        ? "border-amber-300 bg-amber-50 text-amber-900"
                        : "border-rose-200 bg-rose-50 text-rose-700"
                    }`}
                  >
                    {errorMessage}
                  </div>
                )}

                {/* Login Form */}
                <form onSubmit={handleSubmit} noValidate className="space-y-4">
                  <div>
                    <label
                      htmlFor="login-username"
                      className="mb-1.5 block text-xs font-bold uppercase tracking-[0.06em] text-slate-600"
                    >
                      {activeRole === "CASHIER"
                        ? "පරිශීලක නාමය (Username)"
                        : "Username"}
                    </label>
                    <input
                      id="login-username"
                      ref={usernameInputRef}
                      name="username"
                      type="text"
                      autoComplete="username"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      required
                      disabled={isSubmitting}
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder={
                        activeRole === "CASHIER"
                          ? "කැෂියර් පරිශීලක නාමය"
                          : "Enter owner username"
                      }
                      className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-[#092547] outline-none transition placeholder:text-slate-400 focus:border-[#124f8c] focus:ring-4 focus:ring-blue-100 disabled:bg-slate-50 disabled:text-slate-400"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="login-password"
                      className="mb-1.5 block text-xs font-bold uppercase tracking-[0.06em] text-slate-600"
                    >
                      {activeRole === "CASHIER"
                        ? "මුරපදය (Password)"
                        : "Password"}
                    </label>
                    <input
                      id="login-password"
                      name="password"
                      type="password"
                      autoComplete="current-password"
                      required
                      disabled={isSubmitting}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        activeRole === "CASHIER"
                          ? "මුරපදය ඇතුළත් කරන්න"
                          : "Enter password"
                      }
                      className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-medium text-[#092547] outline-none transition placeholder:text-slate-400 focus:border-[#124f8c] focus:ring-4 focus:ring-blue-100 disabled:bg-slate-50 disabled:text-slate-400"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className={`mt-2 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-bold text-white transition active:scale-[0.99] focus:outline-none focus:ring-4 disabled:cursor-not-allowed disabled:opacity-65 ${
                      activeRole === "CASHIER"
                        ? "bg-[#f58220] shadow-[0_8px_22px_rgba(245,130,32,0.28)] hover:bg-[#e77418] focus:ring-orange-200"
                        : "bg-[#092547] shadow-[0_8px_22px_rgba(9,37,71,0.28)] hover:bg-[#0f3461] focus:ring-blue-200"
                    }`}
                  >
                    {isSubmitting ? (
                      <span className="flex items-center gap-2">
                        <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                        <span>
                          {activeRole === "CASHIER"
                            ? "පිවිසෙමින්..."
                            : "Signing in..."}
                        </span>
                      </span>
                    ) : (
                      <span>
                        {activeRole === "CASHIER"
                          ? "කැෂියර් පිවිසුම (Sign In)"
                          : "Sign In as Owner"}
                      </span>
                    )}
                  </button>
                </form>

                <p className="mt-5 border-t border-slate-100 pt-3 text-center text-xs text-slate-400">
                  Authorized workshop staff only · Role-based access control
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Materials Section */}
      <section
        id="materials"
        className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8 lg:py-16"
      >
        <div className="landing-reveal mb-10 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <span className="inline-block text-xs font-extrabold uppercase tracking-[0.16em] text-[#f58220]">
              Aggregate Products
            </span>
            <h2 className="mt-1 text-2xl font-black tracking-tight text-[#092547] sm:text-3xl">
              Our Materials
            </h2>
          </div>
          <p className="max-w-md text-sm text-slate-600">
            Quality crushed stone aggregates supplied for concrete work,
            foundations, and road construction.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {MATERIALS_CATALOG.map((item, index) => (
            <article
              key={item.name}
              style={{ transitionDelay: `${index * 60}ms` }}
              className="landing-reveal landing-material-card group overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-sm hover:border-[#f58220]"
            >
              <div className="relative h-52 overflow-hidden bg-gradient-to-br from-slate-100 to-slate-200">
                <img
                  src={item.image}
                  alt={item.alt}
                  loading="lazy"
                  style={{ animationDelay: `${index * 0.6}s` }}
                  className="landing-material-float h-full w-full object-cover transition duration-500 group-hover:scale-105"
                />
                <div
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-[#092547]/25 to-transparent"
                  aria-hidden="true"
                />
              </div>
              <div className="p-5">
                <div className="mb-2 h-1 w-10 rounded-full bg-[#f58220] transition-all duration-300 group-hover:w-16" />
                <h3 className="text-lg font-extrabold text-[#092547]">
                  {item.name}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  {item.description}
                </p>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* 4. System Features Section */}
      <section
        id="features"
        className="relative border-y border-slate-200/80 bg-white px-4 py-14 sm:px-6 lg:px-8 lg:py-16"
      >
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage:
              "radial-gradient(#092547 1px, transparent 1px)",
            backgroundSize: "22px 22px",
          }}
          aria-hidden="true"
        />
        <div className="relative mx-auto max-w-7xl">
          <div className="landing-reveal mb-10 max-w-2xl">
            <span className="text-xs font-extrabold uppercase tracking-[0.16em] text-[#f58220]">
              Workshop Platform
            </span>
            <h2 className="mt-1 text-2xl font-black tracking-tight text-[#092547] sm:text-3xl">
              Powerful Features for Efficient Operations
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              Every daily workflow organized into clear, role-appropriate tools
              for counter billing and owner oversight.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {SYSTEM_FEATURES.map((feature, index) => (
              <div
                key={feature.title}
                style={{ transitionDelay: `${index * 60}ms` }}
                className="landing-reveal group rounded-2xl border border-slate-200/90 bg-gradient-to-b from-white to-[#f8fafc] p-6 shadow-xs transition duration-200 hover:-translate-y-1 hover:border-[#f58220]/60 hover:shadow-md"
              >
                <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-[#092547] text-[#f58220] shadow-xs transition duration-200 group-hover:scale-105 group-hover:bg-[#f58220] group-hover:text-white">
                  <Icon name={feature.icon} className="h-5 w-5" />
                </div>
                <h3 className="text-base font-extrabold text-[#092547]">
                  {feature.title}
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-slate-600">
                  {feature.description}
                </p>
                <ul className="mt-4 flex flex-wrap gap-1.5">
                  {feature.highlights.map((tag) => (
                    <li
                      key={tag}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#092547]"
                    >
                      {tag}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 5. About Us & Proprietor Profile Section */}
      <section
        id="about"
        className="relative overflow-hidden bg-gradient-to-b from-[#092547] to-[#06182E] px-4 py-14 text-white sm:px-6 lg:px-8 lg:py-16"
      >
        <div
          className="pointer-events-none absolute -left-24 top-12 h-72 w-72 rounded-full bg-[#124f8c]/25 blur-3xl"
          aria-hidden="true"
        />
        <div className="relative mx-auto grid max-w-7xl grid-cols-1 items-center gap-10 lg:grid-cols-12">
          <div className="landing-reveal lg:col-span-6">
            <span className="text-xs font-extrabold uppercase tracking-[0.16em] text-[#f58220]">
              About Us
            </span>
            <h2 className="mt-2 text-2xl font-black tracking-tight text-white sm:text-3xl">
              Building Stronger Foundations Through Experience and Technology
            </h2>
            <p className="mt-4 text-sm leading-relaxed text-slate-200 sm:text-base">
              The NPR Metal Crusher Billing &amp; Workshop Management System is
              an integrated digital solution developed to support daily crusher
              operations. It brings billing, customer accounts, cash
              collections, production management, machinery tracking, workforce
              management, and financial reporting into one organized platform.
            </p>
            <p className="mt-3 text-sm leading-relaxed text-slate-300">
              The system is designed to improve operational efficiency, record
              accuracy, and business management.
            </p>
          </div>

          <div className="landing-reveal lg:col-span-6">
            <div className="rounded-3xl border border-white/15 bg-white/10 p-6 backdrop-blur-md sm:p-8">
              <span className="text-xs font-extrabold uppercase tracking-[0.14em] text-[#f58220]">
                Our Proprietor
              </span>
              <div className="mt-4 flex flex-col items-start gap-5 sm:flex-row sm:items-center">
                <img
                  src="/landing/nalaka.jpeg"
                  alt="Mr. Nalaka Ranasinghe, Proprietor of NPR Metal Crusher"
                  loading="lazy"
                  className="h-28 w-28 shrink-0 rounded-2xl border-2 border-[#f58220]/70 object-cover shadow-lg"
                />
                <div>
                  <h3 className="text-xl font-black text-white">
                    Mr. Nalaka Ranasinghe
                  </h3>
                  <p className="text-xs font-bold uppercase tracking-wider text-orange-200">
                    Proprietor — NPR Metal Crusher
                  </p>
                  <div className="mt-3 flex flex-wrap gap-3 text-xs text-slate-200">
                    <a
                      href="tel:+94776159861"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1 font-semibold transition hover:bg-[#f58220] hover:text-white"
                    >
                      <span>Telephone: +94 77 615 9861</span>
                    </a>
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1 font-semibold">
                      Location: Seenimodara, Sri Lanka
                    </span>
                  </div>
                </div>
              </div>
              <p className="mt-5 text-sm leading-relaxed text-slate-200">
                Mr. Nalaka Ranasinghe is an experienced professional with
                extensive knowledge of the metal crushing industry. As a former
                teacher and skilled industry professional, he brings valuable
                experience, dedication, and practical expertise to the
                management of NPR Metal Crusher.
              </p>
              <p className="mt-2.5 text-sm leading-relaxed text-slate-300">
                His leadership focuses on responsible business operations,
                quality service, and continuous improvement.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 6. Business Contact Section */}
      <section
        id="contact"
        className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8"
      >
        <div className="landing-reveal relative overflow-hidden rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-10">
          <div
            className="pointer-events-none absolute right-0 top-0 h-40 w-40 rounded-bl-full bg-[#f58220]/10"
            aria-hidden="true"
          />
          <div className="relative flex flex-col items-start justify-between gap-6 lg:flex-row lg:items-center">
            <div>
              <span className="text-xs font-extrabold uppercase tracking-[0.16em] text-[#f58220]">
                Business Enquiries
              </span>
              <h2 className="mt-1 text-2xl font-black text-[#092547] sm:text-3xl">
                Contact NPR Metal Crusher
              </h2>
              <div className="mt-4 grid grid-cols-1 gap-3 text-sm text-slate-700 sm:grid-cols-3 sm:gap-6">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Proprietor
                  </p>
                  <p className="mt-0.5 font-bold text-[#092547]">
                    Mr. Nalaka Ranasinghe
                  </p>
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Telephone
                  </p>
                  <p className="mt-0.5 font-bold text-[#092547]">
                    +94 77 615 9861
                  </p>
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Location
                  </p>
                  <p className="mt-0.5 font-bold text-[#092547]">
                    Seenimodara, Sri Lanka
                  </p>
                </div>
              </div>
            </div>

            <a
              href="tel:+94776159861"
              className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#f58220] px-6 py-3 text-sm font-extrabold text-white shadow-[0_10px_25px_rgba(245,130,32,0.3)] transition hover:-translate-y-0.5 hover:bg-[#e07214] focus:outline-none focus:ring-4 focus:ring-orange-200"
            >
              <span>Call Us · +94 77 615 9861</span>
              <Icon name="arrow" className="h-4 w-4" />
            </a>
          </div>
        </div>
      </section>

      {/* 7. Visually Separate Developer Profile Section */}
      <section
        id="developer"
        className="border-t border-slate-200/80 bg-[#edf2f7] px-4 py-12 sm:px-6 lg:px-8"
      >
        <div className="landing-reveal mx-auto max-w-4xl rounded-3xl border border-slate-200 bg-white p-6 shadow-xs transition hover:shadow-md sm:p-8">
          <div className="flex flex-col items-start gap-6 sm:flex-row sm:items-center">
            <img
              src="/landing/thisaradev.jpg"
              alt="Thisara Sandesh, Software Developer"
              loading="lazy"
              className="h-24 w-24 shrink-0 rounded-2xl border-2 border-[#092547]/20 object-cover shadow-sm"
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-[#092547] px-2.5 py-0.5 font-mono text-[11px] font-bold text-orange-300">
                  &lt;/&gt; Designed &amp; Developed By
                </span>
              </div>
              <h2 className="mt-2 text-xl font-black text-[#092547]">
                Thisara Sandesh
              </h2>
              <p className="text-xs font-bold uppercase tracking-wider text-[#124f8c]">
                Computer Engineering Undergraduate
              </p>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                Passionate about developing practical software solutions that
                help real-world businesses improve operational efficiency
                through modern technology.
              </p>
              <div className="mt-4 flex flex-wrap gap-3 text-xs font-bold">
                <a
                  href="tel:0778790440"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-[#092547] transition hover:border-[#f58220] hover:text-[#f58220]"
                >
                  <span>Phone: 0778790440</span>
                </a>
                <a
                  href="mailto:thisarasandesh99@gmail.com"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-[#092547] transition hover:border-[#f58220] hover:text-[#f58220]"
                >
                  <span>Email: thisarasandesh99@gmail.com</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 8. Footer */}
      <footer className="border-t border-white/10 bg-[#06182E] px-4 py-10 text-white sm:px-6 lg:px-8">
        <div className="mx-auto grid max-w-7xl grid-cols-1 gap-8 md:grid-cols-12">
          <div className="md:col-span-5">
            <div className="flex items-center gap-3">
              <img
                src="/icon-192.png"
                alt="NPR Metal Crusher"
                loading="lazy"
                className="h-10 w-10 rounded-xl border border-white/15 object-cover"
              />
              <div>
                <p className="text-base font-black tracking-tight">
                  NPR <span className="text-[#f58220]">METAL</span> CRUSHER
                </p>
                <p className="text-xs text-slate-300">
                  Seenimodara, Sri Lanka
                </p>
              </div>
            </div>
            <p className="mt-3 text-xs text-slate-300">
              Proprietor: Mr. Nalaka Ranasinghe ·{" "}
              <a
                href="tel:+94776159861"
                className="font-bold text-orange-300 hover:underline"
              >
                +94 77 615 9861
              </a>
            </p>
          </div>

          <div className="md:col-span-4">
            <p className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
              Quick Navigation
            </p>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs font-bold text-slate-200">
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  className="transition hover:text-[#f58220]"
                >
                  {link.label}
                </a>
              ))}
            </div>
          </div>

          <div className="md:col-span-3">
            <p className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
              Staff Portals
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => selectPortal("OWNER")}
                className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-bold text-white transition hover:border-[#f58220] hover:bg-[#f58220]"
              >
                Owner Login
              </button>
              <button
                type="button"
                onClick={() => selectPortal("CASHIER")}
                className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-bold text-white transition hover:border-[#f58220] hover:bg-[#f58220]"
              >
                Cashier Login
              </button>
            </div>
          </div>
        </div>

        <div className="mx-auto mt-8 flex max-w-7xl flex-col items-center justify-between gap-3 border-t border-white/10 pt-6 text-xs text-slate-400 sm:flex-row">
          <p>
            &copy; {currentYear} NPR Metal Crusher. All rights reserved.
          </p>
          <p>
            Designed &amp; Developed by{" "}
            <a
              href="#developer"
              className="font-bold text-slate-200 hover:text-[#f58220]"
            >
              Thisara Sandesh
            </a>
          </p>
        </div>
      </footer>
    </div>
  );
}

export default LandingPage;
