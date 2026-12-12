import type { Pool } from "pg";
import { NotFoundError } from "../../errors/appError.js";
import { insertAuthAuditLog } from "../auth/auth.repository.js";
import {
  findCustomerBalanceById,
  findCustomerById,
  findCustomerInvoices,
  insertCustomer,
  searchCustomerDirectory,
  searchCustomers,
  updateCustomer,
  type CustomerRowWithBalance,
} from "./customers.repository.js";
import type {
  CreateCustomerInput,
  CustomerBalanceRow,
  CustomerDetailDto,
  CustomerDirectoryFilter,
  CustomerDirectoryItemDto,
  CustomerDirectoryResult,
  CustomerDto,
  CustomerInvoiceRow,
  CustomerInvoiceSummaryDto,
  CustomerRow,
  UpdateCustomerInput,
} from "./customers.types.js";
import {
  fetchCustomerStatement,
  type CustomerStatementResult,
} from "./customer-statement.repository.js";
import type { ReportingPeriodInput } from "../reports/reporting-period.js";

function mapCustomerRow(row: CustomerRowWithBalance | CustomerRow): CustomerDto {
  return {
    id: Number(row.id),
    name: row.name,
    phone: row.phone,
    location: row.location,
    notes: row.notes,
    createdAt: row.created_at.toISOString(),
    ...("outstanding_balance" in row && row.outstanding_balance !== undefined
      ? { outstandingBalance: row.outstanding_balance }
      : {}),
  };
}

function mapCustomerBalanceRow(row: CustomerBalanceRow): CustomerDirectoryItemDto {
  return {
    id: Number(row.id),
    name: row.name,
    phone: row.phone,
    location: row.location,
    notes: row.notes,
    createdAt: row.created_at.toISOString(),
    activeInvoiceCount: Number(row.active_invoice_count),
    cancelledInvoiceCount: Number(row.cancelled_invoice_count),
    totalBilled: row.total_billed,
    totalPaid: row.total_paid,
    outstandingBalance: row.outstanding_balance,
    totalRefundDue: row.total_refund_due,
    lastInvoiceAt: row.last_invoice_at ? row.last_invoice_at.toISOString() : null,
  };
}

function mapCustomerInvoiceRow(row: CustomerInvoiceRow): CustomerInvoiceSummaryDto {
  const businessDate =
    typeof row.business_date === "string"
      ? row.business_date.slice(0, 10)
      : row.business_date.toISOString().slice(0, 10);

  return {
    id: Number(row.invoice_id),
    invoiceNumber: row.invoice_number,
    issuedAt: row.issued_at.toISOString(),
    businessDate,
    vehicleCategory: row.vehicle_category,
    unitSnapshot: row.unit_snapshot,
    hasTransport: row.has_transport,
    transportFee: row.transport_fee,
    subtotal: row.subtotal,
    grandTotal: row.original_grand_total,
    effectiveGrandTotal: row.effective_grand_total,
    paidAmount: row.effective_paid,
    balanceDue: row.balance_due,
    paymentStatus: row.payment_status,
    invoiceStatus: row.invoice_status,
  };
}

export class CustomersService {
  constructor(private readonly pool: Pool) {}

  async listOrSearch(query: string): Promise<CustomerDto[]> {
    const rows = await searchCustomers(this.pool, query, 25);
    return rows.map(mapCustomerRow);
  }

  async getDirectory(filter: CustomerDirectoryFilter): Promise<CustomerDirectoryResult> {
    const page = Math.max(1, filter.page);
    const limit = Math.max(1, Math.min(100, filter.limit));
    const { rows, total, summary } = await searchCustomerDirectory(this.pool, {
      ...filter,
      page,
      limit,
    });
    const totalPages = Math.max(1, Math.ceil(total / limit));

    return {
      customers: rows.map(mapCustomerBalanceRow),
      total,
      page,
      limit,
      totalPages,
      summary,
    };
  }

  async getCustomerDetail(customerId: number): Promise<CustomerDetailDto> {
    const balanceRow = await findCustomerBalanceById(this.pool, customerId);
    if (!balanceRow) {
      throw new NotFoundError("Customer not found.");
    }

    const invoiceRows = await findCustomerInvoices(this.pool, customerId);

    return {
      customer: mapCustomerBalanceRow(balanceRow),
      invoices: invoiceRows.map(mapCustomerInvoiceRow),
    };
  }

  async create(
    input: CreateCustomerInput,
    actor: { userId: string; ipAddress: string }
  ): Promise<CustomerDto> {
    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;

      const created = await insertCustomer(client, input);
      await insertAuthAuditLog(client, {
        userId: actor.userId,
        action: "CREATE_CUSTOMER",
        entityType: "CUSTOMER",
        entityId: String(created.id),
        details: {
          customerName: created.name,
          phone: created.phone,
          location: created.location,
        },
        ipAddress: actor.ipAddress,
      });

      await client.query("COMMIT");
      inTx = false;
      return mapCustomerRow(created);
    } catch (err) {
      if (inTx) {
        await client.query("ROLLBACK").catch(() => {});
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async update(
    customerId: number,
    input: UpdateCustomerInput,
    actor: { userId: string; ipAddress: string }
  ): Promise<CustomerDto> {
    const client = await this.pool.connect();
    let inTx = false;
    try {
      await client.query("BEGIN");
      inTx = true;

      const existing = await findCustomerById(client, customerId);
      if (!existing) {
        throw new NotFoundError("Customer not found.");
      }

      const updated = await updateCustomer(client, customerId, input);
      if (!updated) {
        throw new NotFoundError("Customer not found.");
      }

      await insertAuthAuditLog(client, {
        userId: actor.userId,
        action: "UPDATE_CUSTOMER",
        entityType: "CUSTOMER",
        entityId: String(customerId),
        details: {
          previousName: existing.name,
          newName: updated.name,
          previousPhone: existing.phone,
          newPhone: updated.phone,
          previousLocation: existing.location,
          newLocation: updated.location,
        },
        ipAddress: actor.ipAddress,
      });

      await client.query("COMMIT");
      inTx = false;
      return mapCustomerRow(updated);
    } catch (err) {
      if (inTx) {
        await client.query("ROLLBACK").catch(() => {});
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async getCustomerStatement(
    customerId: number,
    query: ReportingPeriodInput & { page?: number; pageSize?: number }
  ): Promise<CustomerStatementResult> {
    const statement = await fetchCustomerStatement(this.pool, customerId, query);
    if (!statement) {
      throw new NotFoundError("Customer not found.");
    }
    return statement;
  }
}
