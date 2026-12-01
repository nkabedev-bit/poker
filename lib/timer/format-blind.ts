const formatter = new Intl.NumberFormat("ru-RU");

export function formatBlindAmount(value: number | null | undefined) {
  if (value == null) return "—";
  if (value >= 1000 && value % 1000 === 0) return `${formatter.format(value / 1000)}к`;
  return formatter.format(value);
}
