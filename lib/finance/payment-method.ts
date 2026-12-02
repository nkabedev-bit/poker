export const PAYMENT_METHOD_LABELS = {
  transfer: "Перевод",
  card: "Карта",
  cash: "Наличные",
} as const;

export type PaymentMethod = keyof typeof PAYMENT_METHOD_LABELS;

export function readPaymentMethod(value: unknown): PaymentMethod | null {
  return value === "transfer" || value === "card" || value === "cash" ? value : null;
}

export function getPaymentMethodLabel(value: unknown): string {
  const method = readPaymentMethod(value);
  return method ? PAYMENT_METHOD_LABELS[method] : "";
}
