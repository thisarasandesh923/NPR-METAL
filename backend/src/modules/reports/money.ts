/**
 * Exact integer-cents arithmetic for NUMERIC(12, 2) / BigInt LKR values.
 * Never converts monetary amounts through IEEE-754 floating-point numbers.
 */

export function decimalToCents(value: string | number | bigint | null | undefined): bigint {
  if (value === null || value === undefined) {
    return 0n;
  }
  if (typeof value === "bigint") {
    return value * 100n;
  }
  const str = String(value).trim();
  if (!str) {
    return 0n;
  }

  const negative = str.startsWith("-");
  const unsigned = negative || str.startsWith("+") ? str.slice(1) : str;
  if (!/^\d+(\.\d+)?$/.test(unsigned)) {
    throw new Error(`Invalid monetary decimal value: "${str}"`);
  }

  const [wholePart, fracPartRaw = ""] = unsigned.split(".");
  const fracPart = (fracPartRaw + "00").slice(0, 2);
  const cents = BigInt(wholePart) * 100n + BigInt(fracPart);
  return negative ? -cents : cents;
}

export function centsToDecimal(cents: bigint): string {
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const whole = abs / 100n;
  const frac = String(abs % 100n).padStart(2, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${frac}`;
}

export function sumDecimals(values: Array<string | number | bigint | null | undefined>): string {
  let total = 0n;
  for (const val of values) {
    total += decimalToCents(val);
  }
  return centsToDecimal(total);
}

export function subtractDecimals(
  a: string | number | bigint | null | undefined,
  b: string | number | bigint | null | undefined
): string {
  return centsToDecimal(decimalToCents(a) - decimalToCents(b));
}

export function addDecimals(
  a: string | number | bigint | null | undefined,
  b: string | number | bigint | null | undefined
): string {
  return centsToDecimal(decimalToCents(a) + decimalToCents(b));
}
