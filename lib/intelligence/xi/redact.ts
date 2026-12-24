/**
 * Withholding of price levels inside narrative text (XI.08–XI.10). When trade-plan levels are restricted
 * (ACTIONABLE_RECOMMENDATIONS off) or verification blocks the data, the structured levels are nulled and any engine
 * text that restates them is redacted here, as `present()` withholds a level-bearing `explanation`.
 * A "level" is a number with three or more digits or with decimals (2381.28, ₹1,246, 25,800); dates
 * (2026-12-18), small counts ("5 sessions", "20-day") and percentages stay readable.
 */
export const LEVEL_WITHHELD = "[level withheld]";

export function redactLevels(text: string): string {
  return text.replace(/(?<![\w.-])₹?\d[\d,]*(?:\.\d+)?(?![\w%-]|\.\d)/g, (m) => {
    const digits = m.replace(/[^\d.]/g, "");
    return digits.includes(".") || digits.replace(".", "").length >= 3 ? LEVEL_WITHHELD : m;
  });
}

export const redactAll = (xs: readonly string[]): string[] => xs.map(redactLevels);
