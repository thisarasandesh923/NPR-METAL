export interface PendingPaymentRecoveryRecord {
  userId: string;
  invoiceId: number;
  idempotencyKey: string;
  amount: string;
  cashTendered: string;
  notes: string;
  state: "in_flight" | "uncertain";
  updatedAt: string;
}

const PREFIX = "npr_pending_payment:";

function buildKey(userId: string, invoiceId: number): string {
  return `${PREFIX}${userId}:${invoiceId}`;
}

export function loadPendingPayment(
  userId: string,
  invoiceId: number
): PendingPaymentRecoveryRecord | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    const raw = sessionStorage.getItem(buildKey(userId, invoiceId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingPaymentRecoveryRecord;
    if (
      !parsed ||
      parsed.userId !== userId ||
      parsed.invoiceId !== invoiceId ||
      typeof parsed.idempotencyKey !== "string" ||
      parsed.idempotencyKey.length < 16
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function savePendingPayment(record: PendingPaymentRecoveryRecord): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.setItem(
      buildKey(record.userId, record.invoiceId),
      JSON.stringify(record)
    );
  } catch {
    // Ignore storage errors
  }
}

export function clearPendingPayment(userId: string, invoiceId: number): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.removeItem(buildKey(userId, invoiceId));
  } catch {
    // Ignore storage errors
  }
}
