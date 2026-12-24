export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const sum = <T,>(xs: T[], f: (x: T) => number) => round2(xs.reduce((a, x) => a + f(x), 0));
/** Whole pounds with a true minus sign. */
export function money(n: number, currency = "GBP", dp = 0) {
  const v = Math.abs(n) < 0.5 && dp === 0 ? 0 : n;
  const s = new Intl.NumberFormat("en-GB", { style: "currency", currency, minimumFractionDigits: dp, maximumFractionDigits: dp }).format(Math.abs(v));
  return v < 0 ? `\u2212${s}` : s;
}
export const pct = (n: number, dp = 0) => `${n < 0 ? "\u2212" : ""}${Math.abs(n * 100).toFixed(dp)}%`;
export const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
