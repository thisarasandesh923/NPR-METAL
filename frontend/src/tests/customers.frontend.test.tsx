import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { testDom } from "./domSetup.ts";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  canAccessScreen,
  getNavItemsForRole,
  resolveAuthorizedScreen,
} from "../features/auth/authNavigation.ts";
import { AuthProvider } from "../context/AuthContext.tsx";
import { LanguageProvider } from "../i18n/LanguageContext.tsx";
import { CustomersPage } from "../features/customers/CustomersPage.tsx";
import { CustomerDetailModal } from "../features/customers/components/CustomerDetailModal.tsx";
import { CustomerModal } from "../features/customers/components/CustomerModal.tsx";
import { CustomerDetailsSection } from "../features/invoices/components/CustomerDetailsSection.tsx";
import { InvoicePrintA5 } from "../features/invoices/components/InvoicePrintA5.tsx";
import { InvoicePrintThermal80 } from "../features/invoices/components/InvoicePrintThermal80.tsx";
import { calculateInvoiceTotals } from "../utils/invoiceCalculator.ts";
import {
  createCustomerRequest,
  fetchCustomerDetail,
  fetchCustomerDirectory,
  searchCustomers,
  updateCustomerRequest,
} from "../api/billing.ts";
import { ApiError } from "../api/client.ts";
import type {
  CustomerDirectoryResponse,
  CustomerDetail,
  CustomerRecord,
  InvoiceDetail,
} from "../types/billing.ts";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function flush(ms = 30): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function setInputValue(
  input: HTMLInputElement | HTMLSelectElement,
  value: string
): Promise<void> {
  await act(async () => {
    const prototype = Object.getPrototypeOf(input);
    const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
    if (setter) {
      setter.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
    input.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
}

function renderWithProviders(element: React.ReactElement) {
  return (
    <AuthProvider>
      <LanguageProvider>{element}</LanguageProvider>
    </AuthProvider>
  );
}

describe("Customer Management & Balance Tracking — Frontend Tests", () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    testDom.reconfigure({ url: "http://localhost:5173" });
    localStorage.setItem("npr_preferred_language", "en");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
    }
    if (container && container.parentNode) {
      container.parentNode.removeChild(container);
    }
    container = null;
    root = null;
    globalThis.fetch = originalFetch;
  });

  it("1. Navigation & RBAC: Customers tab is accessible in sidebar for both OWNER and CASHIER", () => {
    assert.equal(canAccessScreen("OWNER", "customers"), true);
    assert.equal(canAccessScreen("CASHIER", "customers"), true);

    assert.equal(resolveAuthorizedScreen("OWNER", "customers"), "customers");
    assert.equal(resolveAuthorizedScreen("CASHIER", "customers"), "customers");

    const ownerNav = getNavItemsForRole("OWNER");
    const cashierNav = getNavItemsForRole("CASHIER");

    const ownerCustItem = ownerNav.find((item) => item.screen === "customers");
    const cashierCustItem = cashierNav.find((item) => item.screen === "customers");

    assert.ok(ownerCustItem, "Owner navigation must contain Customers tab");
    assert.equal(ownerCustItem.icon, "customers");

    assert.ok(cashierCustItem, "Cashier navigation must contain Customers tab");
    assert.equal(cashierCustItem.icon, "customers");
  });

  it("2. CustomersPage: displays global summary KPIs and searchable customer list with balance badges", async () => {
    const mockDirectoryResponse: CustomerDirectoryResponse = {
      customers: [
        {
          id: 1,
          name: "Sunil Perera",
          phone: "0771112233",
          location: "Seenimodara",
          notes: "Regular client",
          createdAt: "2026-11-20T10:00:00.000Z",
          activeInvoiceCount: 3,
          cancelledInvoiceCount: 0,
          totalBilled: "150000.00",
          totalPaid: "100000.00",
          outstandingBalance: "50000.00",
          totalRefundDue: "0.00",
          lastInvoiceAt: "2026-11-25T14:30:00.000Z",
        },
        {
          id: 2,
          name: "Kamal Gunawardena",
          phone: "0712223344",
          location: "Dickwella",
          notes: null,
          createdAt: "2026-11-21T10:00:00.000Z",
          activeInvoiceCount: 1,
          cancelledInvoiceCount: 0,
          totalBilled: "40000.00",
          totalPaid: "40000.00",
          outstandingBalance: "0.00",
          totalRefundDue: "0.00",
          lastInvoiceAt: "2026-11-24T12:00:00.000Z",
        },
      ],
      total: 2,
      page: 1,
      limit: 25,
      totalPages: 1,
      summary: {
        totalCustomers: 2,
        totalReceivables: "50000.00",
        customersWithBalanceCount: 1,
      },
    };

    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: {
              id: "u-owner",
              username: "owner",
              fullName: "Owner User",
              role: "OWNER",
            },
          },
        });
      }
      if (url.includes("/api/customers/directory")) {
        return jsonResponse(200, {
          success: true,
          data: mockDirectoryResponse,
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    };

    await act(async () => {
      root!.render(
        renderWithProviders(
          <CustomersPage isOwner={true} onSelectInvoice={() => {}} />
        )
      );
    });

    await act(async () => {
      await flush(300);
    });

    // Verify Global KPI cards
    assert.ok(container!.textContent?.includes("Total Customers"));
    assert.ok(container!.textContent?.includes("Total Outstanding Receivables"));
    assert.ok(container!.textContent?.includes("Rs. 50,000.00"));

    // Verify Customer rows
    assert.ok(container!.textContent?.includes("Sunil Perera"));
    assert.ok(container!.textContent?.includes("0771112233"));
    assert.ok(container!.textContent?.includes("Kamal Gunawardena"));

    // Verify Owner actions are present
    assert.ok(container!.textContent?.includes("Register Customer"));
    assert.ok(container!.textContent?.includes("Edit"));
  });

  it("3. CustomersPage (Cashier): can search and view balances but cannot see Owner Register/Edit buttons", async () => {
    const mockDirectoryResponse: CustomerDirectoryResponse = {
      customers: [
        {
          id: 1,
          name: "Sunil Perera",
          phone: "0771112233",
          location: "Seenimodara",
          notes: null,
          createdAt: "2026-11-20T10:00:00.000Z",
          activeInvoiceCount: 1,
          cancelledInvoiceCount: 0,
          totalBilled: "50000.00",
          totalPaid: "20000.00",
          outstandingBalance: "30000.00",
          totalRefundDue: "0.00",
          lastInvoiceAt: "2026-11-25T14:30:00.000Z",
        },
      ],
      total: 1,
      page: 1,
      limit: 25,
      totalPages: 1,
      summary: {
        totalCustomers: 1,
        totalReceivables: "30000.00",
        customersWithBalanceCount: 1,
      },
    };

    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: {
              id: "u-cashier",
              username: "cashier",
              fullName: "Cashier User",
              role: "CASHIER",
            },
          },
        });
      }
      if (url.includes("/api/customers/directory")) {
        return jsonResponse(200, {
          success: true,
          data: mockDirectoryResponse,
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    };

    await act(async () => {
      root!.render(
        renderWithProviders(
          <CustomersPage isOwner={false} onSelectInvoice={() => {}} />
        )
      );
    });

    await act(async () => {
      await flush(300);
    });

    // Cashier sees customer name, details, and balance
    assert.ok(container!.textContent?.includes("Sunil Perera"));
    assert.ok(container!.textContent?.includes("View Details"));
    assert.ok(container!.textContent?.includes("Rs. 30,000.00"));

    // Cashier does NOT see Owner-only actions
    assert.equal(container!.textContent?.includes("Register Customer"), false);
    const buttons = Array.from(container!.querySelectorAll("button"));
    const editBtn = buttons.find((b) => b.textContent?.trim() === "Edit");
    assert.equal(editBtn, undefined, "Cashier must not see Edit button");
  });

  it("4. CustomerDetailModal: renders profile, lifetime metrics, and linked invoice history with navigation", async () => {
    let navigatedInvoiceId: number | null = null;

    const mockDetail: CustomerDetail = {
      customer: {
        id: 1,
        name: "Sunil Perera",
        phone: "0771112233",
        location: "Seenimodara",
        notes: "Major aggregate purchaser",
        createdAt: "2026-11-20T10:00:00.000Z",
        activeInvoiceCount: 2,
        cancelledInvoiceCount: 0,
        totalBilled: "90000.00",
        totalPaid: "60000.00",
        outstandingBalance: "30000.00",
        totalRefundDue: "0.00",
        lastInvoiceAt: "2026-11-25T14:30:00.000Z",
      },
      invoices: [
        {
          id: 101,
          invoiceNumber: "INV-20261125-001",
          issuedAt: "2026-11-25T14:30:00.000Z",
          businessDate: "2026-11-25",
          vehicleCategory: "TIPPER",
          unitSnapshot: "ft³",
          hasTransport: true,
          transportFee: "5000.00",
          subtotal: "45000.00",
          grandTotal: "50000.00",
          effectiveGrandTotal: "50000.00",
          paidAmount: "20000.00",
          balanceDue: "30000.00",
          paymentStatus: "PARTIALLY_PAID",
          invoiceStatus: "ISSUED",
        },
      ],
    };

    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: {
              id: "u-owner",
              username: "owner",
              fullName: "Owner User",
              role: "OWNER",
            },
          },
        });
      }
      if (url.includes("/api/customers/1")) {
        return jsonResponse(200, {
          success: true,
          data: mockDetail,
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    };

    await act(async () => {
      root!.render(
        renderWithProviders(
          <CustomerDetailModal
            customerId={1}
            isOwner={true}
            onClose={() => {}}
            onEdit={() => {}}
            onSelectInvoice={(invId: number) => {
              navigatedInvoiceId = invId;
            }}
          />
        )
      );
    });

    await act(async () => {
      await flush(100);
    });

    assert.ok(container!.textContent?.includes("Sunil Perera"));
    assert.ok(container!.textContent?.includes("Total Invoiced"));
    assert.ok(container!.textContent?.includes("Rs. 90,000.00"));
    assert.ok(container!.textContent?.includes("Rs. 30,000.00"));
    assert.ok(container!.textContent?.includes("INV-20261125-001"));
    assert.ok(container!.textContent?.includes("TIPPER (ft³)"));
    assert.ok(container!.textContent?.includes("PARTIALLY_PAID"));

    // Click on invoice link -> triggers navigation
    const invBtn = Array.from(container!.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("INV-20261125-001")
    );
    assert.ok(invBtn);
    await act(async () => {
      invBtn.click();
      await flush(20);
    });
    assert.equal(navigatedInvoiceId, 101);
  });

  it("5. CustomerModal: warns when entered phone number already belongs to another customer", async () => {
    const existingCustomers = [
      {
        id: 1,
        name: "Existing Client",
        phone: "0771234567",
        location: "Matara",
        notes: null,
        createdAt: "2026-11-20T10:00:00.000Z",
        activeInvoiceCount: 0,
        cancelledInvoiceCount: 0,
        totalBilled: "0.00",
        totalPaid: "0.00",
        outstandingBalance: "0.00",
        totalRefundDue: "0.00",
        lastInvoiceAt: null,
      },
    ];

    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: {
              id: "u-owner",
              username: "owner",
              fullName: "Owner User",
              role: "OWNER",
            },
          },
        });
      }
      if (url.startsWith("/api/customers")) {
        return jsonResponse(200, {
          success: true,
          data: { customers: existingCustomers },
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    };

    await act(async () => {
      root!.render(
        renderWithProviders(
          <CustomerModal
            existingCustomers={existingCustomers}
            onClose={() => {}}
            onSuccess={() => {}}
          />
        )
      );
    });

    await act(async () => {
      await flush(50);
    });

    const phoneInput = container!.querySelector("input[type='tel']") as HTMLInputElement;
    assert.ok(phoneInput, "Phone input must exist");

    await setInputValue(phoneInput, "0771234567");

    await act(async () => {
      await flush(200);
    });

    assert.ok(
      container!.textContent?.includes("is already used by"),
      "Duplicate phone warning must appear"
    );
  });

  it("6. New Invoice CustomerDetailsSection: displays previous outstanding balance as INFORMATION ONLY and never adds to grand total", async () => {
    const mockCustomer = {
      id: 5,
      name: "Debt Carrying Customer",
      phone: "0779876543",
      location: "Mirissa",
      notes: null,
      createdAt: "2026-11-20T10:00:00.000Z",
      outstandingBalance: "45000.00",
    };

    const mockDetail: CustomerDetail = {
      customer: {
        ...mockCustomer,
        activeInvoiceCount: 2,
        cancelledInvoiceCount: 0,
        totalBilled: "85000.00",
        totalPaid: "40000.00",
        outstandingBalance: "45000.00",
        totalRefundDue: "0.00",
        lastInvoiceAt: "2026-11-25T14:30:00.000Z",
      },
      invoices: [],
    };

    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: {
            user: {
              id: "u-cashier",
              username: "cashier",
              fullName: "Cashier User",
              role: "CASHIER",
            },
          },
        });
      }
      if (url.includes("/api/customers/5")) {
        return jsonResponse(200, {
          success: true,
          data: mockDetail,
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    };

    await act(async () => {
      root!.render(
        renderWithProviders(
          <CustomerDetailsSection
            selectedCustomer={mockCustomer}
            customerDraft={{ name: "", phone: "", location: "" }}
            onSelectCustomer={() => {}}
            onChangeDraft={() => {}}
          />
        )
      );
    });

    await act(async () => {
      await flush(100);
    });

    // Must display previous balance in an informational card
    assert.ok(container!.textContent?.includes("Previous Outstanding Balance: Rs. 45,000.00"));
    assert.ok(
      container!.textContent?.includes(
        "Information only. This past balance is NOT included in the current invoice total."
      )
    );

    // Critical financial invariant: verify invoiceCalculator NEVER incorporates previous balance
    const newInvoiceTotals = calculateInvoiceTotals(
      [{ id: 1, material: "3/4 Metal", quantity: 2, price: 12000 }],
      false,
      0,
      24000
    );
    assert.equal(newInvoiceTotals.subtotal, 24000);
    assert.equal(newInvoiceTotals.grandTotal, 24000); // Must be strictly 24,000.00, NOT 69,000.00
    assert.equal(newInvoiceTotals.paidAmount, 24000);
    assert.equal(newInvoiceTotals.balance, 0);
  });

  it("7. API Client Envelope Compatibility: unboxes { success: true, data } and rejects malformed responses", async () => {
    // 1. fetchCustomerDirectory
    globalThis.fetch = async () =>
      jsonResponse(200, {
        success: true,
        data: {
          customers: [],
          total: 0,
          page: 1,
          limit: 25,
          totalPages: 1,
          summary: { totalCustomers: 0, totalReceivables: "0.00", customersWithBalanceCount: 0 },
        },
      });
    const dir = await fetchCustomerDirectory();
    assert.equal(dir.total, 0);
    assert.equal(dir.summary.totalReceivables, "0.00");

    // 2. searchCustomers
    globalThis.fetch = async () =>
      jsonResponse(200, {
        success: true,
        data: {
          customers: [{ id: 1, name: "Search Client", phone: "0771234567", location: "Matara" }],
        },
      });
    const customers = await searchCustomers("Search");
    assert.equal(customers.length, 1);
    assert.equal(customers[0].name, "Search Client");

    // 3. createCustomerRequest
    globalThis.fetch = async () =>
      jsonResponse(201, {
        success: true,
        data: {
          customer: { id: 10, name: "New Client", phone: "0779998877", location: "Galle" },
        },
      });
    const created = await createCustomerRequest({
      name: "New Client",
      phone: "0779998877",
      location: "Galle",
    });
    assert.equal(created.id, 10);
    assert.equal(created.name, "New Client");

    // 4. updateCustomerRequest
    globalThis.fetch = async () =>
      jsonResponse(200, {
        success: true,
        data: {
          customer: { id: 10, name: "Updated Client", phone: "0779998877", location: "Galle" },
        },
      });
    const updated = await updateCustomerRequest(10, {
      name: "Updated Client",
      phone: "0779998877",
      location: "Galle",
    });
    assert.equal(updated.name, "Updated Client");

    // 5. Malformed envelope (missing success: true) throws ApiError
    globalThis.fetch = async () =>
      jsonResponse(200, {
        data: { customer: { id: 1 } },
      });
    await assert.rejects(
      async () => fetchCustomerDetail(1),
      (err: unknown) => err instanceof ApiError && err.code === "INVALID_RESPONSE"
    );
  });

  it("8. Customer selection race condition: slower previous request does not overwrite newer selected customer balance", async () => {
    let resolveCustomer1: ((value: Response) => void) | null = null;

    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url === "/api/auth/me") {
        return jsonResponse(200, {
          success: true,
          data: { user: { id: "u-1", role: "CASHIER" } },
        });
      }
      if (url.includes("/api/customers/1")) {
        // Return a delayed promise for Customer 1 (balance = 80,000.00)
        return new Promise<Response>((resolve) => {
          resolveCustomer1 = resolve;
        });
      }
      if (url.includes("/api/customers/2")) {
        // Return immediately for Customer 2 (balance = 15,000.00)
        return jsonResponse(200, {
          success: true,
          data: {
            customer: {
              id: 2,
              name: "Customer Two",
              phone: "0772223333",
              location: "Galle",
              notes: null,
              createdAt: "2026-11-20T10:00:00.000Z",
              activeInvoiceCount: 1,
              cancelledInvoiceCount: 0,
              totalBilled: "15000.00",
              totalPaid: "0.00",
              outstandingBalance: "15000.00",
              totalRefundDue: "0.00",
              lastInvoiceAt: null,
            },
            invoices: [],
          },
        });
      }
      return jsonResponse(404, { success: false, error: { message: "Not found" } });
    };

    const customer1: CustomerRecord = {
      id: 1,
      name: "Customer One",
      phone: "0771112222",
      location: "Matara",
      notes: null,
      createdAt: "2026-11-20T10:00:00.000Z",
      outstandingBalance: "80000.00",
    };

    const customer2: CustomerRecord = {
      id: 2,
      name: "Customer Two",
      phone: "0772223333",
      location: "Galle",
      notes: null,
      createdAt: "2026-11-20T10:00:00.000Z",
      outstandingBalance: "15000.00",
    };

    // Step 1: Render with Customer 1 selected
    await act(async () => {
      root!.render(
        renderWithProviders(
          <CustomerDetailsSection
            selectedCustomer={customer1}
            customerDraft={{ name: "", phone: "", location: "" }}
            onSelectCustomer={() => {}}
            onChangeDraft={() => {}}
          />
        )
      );
    });

    // Step 2: Quickly switch to Customer 2 before Customer 1's fetch resolves
    await act(async () => {
      root!.render(
        renderWithProviders(
          <CustomerDetailsSection
            selectedCustomer={customer2}
            customerDraft={{ name: "", phone: "", location: "" }}
            onSelectCustomer={() => {}}
            onChangeDraft={() => {}}
          />
        )
      );
    });

    await act(async () => {
      await flush(100);
    });

    // Customer 2's balance is rendered
    assert.ok(container!.textContent?.includes("Rs. 15,000.00"));

    // Step 3: Now Customer 1's slow response finally arrives
    if (resolveCustomer1) {
      (resolveCustomer1 as (res: Response) => void)(
        jsonResponse(200, {
          success: true,
          data: {
            customer: {
              id: 1,
              name: "Customer One",
              phone: "0771112222",
              location: "Matara",
              notes: null,
              createdAt: "2026-11-20T10:00:00.000Z",
              activeInvoiceCount: 1,
              cancelledInvoiceCount: 0,
              totalBilled: "80000.00",
              totalPaid: "0.00",
              outstandingBalance: "80000.00",
              totalRefundDue: "0.00",
              lastInvoiceAt: null,
            },
            invoices: [],
          },
        })
      );
    }

    await act(async () => {
      await flush(100);
    });

    // Must STILL show Customer 2's Rs. 15,000.00, NOT overwritten by Customer 1's stale Rs. 80,000.00
    assert.ok(container!.textContent?.includes("Rs. 15,000.00"));
    assert.equal(
      container!.textContent?.includes("Rs. 80,000.00"),
      false,
      "Stale Customer 1 response must not overwrite newer Customer 2 balance"
    );
  });

  it("9. Financial Safety: Previous outstanding balance is NEVER printed on A5 or 80mm receipts", () => {
    const mockInvoice: InvoiceDetail = {
      id: 88,
      invoiceNumber: "NPR-INV-000088",
      customerId: 1,
      customerName: "Debt Carrying Customer",
      customerPhone: "0771112233",
      customerLocation: "Seenimodara",
      hasTransport: true,
      transportFee: "3000.00",
      subtotal: "20000.00",
      grandTotal: "23000.00",
      effectiveGrandTotal: "23000.00",
      paidAmount: "23000.00",
      balanceDue: "0.00",
      paymentStatus: "PAID",
      invoiceStatus: "ISSUED",
      issuedByUserId: "c-1",
      issuedByName: "Cashier",
      issuedAt: "2026-11-25T10:00:00.000Z",
      businessDate: "2026-11-25",
      vehicleCategory: "TIPPER",
      unitSnapshot: "ft³",
      items: [
        {
          id: 1,
          materialId: 1,
          materialName: '3/4"',
          quantity: "200.000",
          unitPrice: "100.00",
          lineTotal: "20000.00",
        },
      ],
      payments: [
        {
          id: 1,
          receiptNumber: "NPR-REC-000001",
          invoiceId: 88,
          cashierUserId: "c-1",
          cashierName: "Cashier",
          amount: "23000.00",
          paymentMethod: "CASH",
          notes: null,
          cashTendered: "25000.00",
          changeReturned: "2000.00",
          createdAt: "2026-11-25T10:05:00.000Z",
        },
      ],
    };

    // A5 Print
    act(() => {
      root!.render(<InvoicePrintA5 invoice={mockInvoice} />);
    });
    assert.equal(
      container!.textContent?.includes("Previous Outstanding"),
      false,
      "A5 print must NEVER include Previous Outstanding"
    );
    assert.equal(
      container!.textContent?.includes("50,000"),
      false,
      "A5 print must NEVER include customer's prior unpaid balance"
    );
    assert.ok(container!.textContent?.includes("Rs. 23,000.00")); // current invoice total

    // 80mm Thermal Receipt Print
    act(() => {
      root!.render(<InvoicePrintThermal80 invoice={mockInvoice} />);
    });
    assert.equal(
      container!.textContent?.includes("Previous Outstanding"),
      false,
      "80mm thermal receipt must NEVER include Previous Outstanding"
    );
    assert.equal(
      container!.textContent?.includes("50,000"),
      false,
      "80mm thermal receipt must NEVER include customer's prior unpaid balance"
    );
    assert.ok(container!.textContent?.includes("Rs. 23,000.00")); // current invoice total
  });
});
