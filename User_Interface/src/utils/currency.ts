export type SupportedCurrency = "USD" | "CAD";

export function formatCurrency(
  value: number,
  currency: SupportedCurrency,
): string {
  const locale = currency === "CAD" ? "en-CA" : "en-US";

  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatConvertedCurrency(
  valueInUsd: number,
  currency: SupportedCurrency,
  rate: number,
): string {
  return formatCurrency(
    currency === "CAD" ? valueInUsd * rate : valueInUsd,
    currency,
  );
}
