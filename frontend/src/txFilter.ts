import { type Fx, type Transaction } from "./api";
import { contains, type Period } from "./period";

/** Price filter in shekels, stored as raw input strings so typing decimals never fights the cursor. */
export type AmountFilter =
  | { mode: "exact"; exact: string }
  | { mode: "range"; min: string; max: string };

/**
 * Criteria applied to the Transactions list.
 * To add a future filter criterion (e.g. note text, category, kind, currency, source),
 * add an optional field here and register a corresponding entry in `CRITERIA`.
 */
export interface TxFilter {
  scope: "period" | "all";
  amount: AmountFilter;
}

export interface FilterContext {
  period: Period;
  /** Looks up foreign-currency details so queued lines awaiting a rate (rate === 0) don't match ₪0. */
  fxOf?: (t: Transaction) => Fx | undefined;
}

export interface FilterChip {
  id: string;
  label: string;
  clear: (f: TxFilter) => TxFilter;
}

export interface FilterCriterion {
  id: string;
  /** True when this criterion narrows or changes the default view (drives summary bar & "clear all"). */
  isActive: (f: TxFilter) => boolean;
  matches: (t: Transaction, f: TxFilter, ctx: FilterContext) => boolean;
  chip: (f: TxFilter) => FilterChip | null;
}

export function emptyAmountFilter(): AmountFilter {
  return { mode: "exact", exact: "" };
}

export function emptyTxFilter(): TxFilter {
  return { scope: "period", amount: emptyAmountFilter() };
}

const AMOUNT_RE = /^(?:\d+(?:[.,]\d{0,2})?|[.,]\d{1,2})$/;

/** Parse a non-negative shekel input ("50", "49.9", "49,90") into exact agorot, or null if empty/invalid. */
export function parseShekelsToAgorot(raw: string): number | null {
  const s = raw.trim();
  if (!s || !AMOUNT_RE.test(s)) return null;
  const n = Number(s.replace(",", "."));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

/** Compact shekel label for filter chips: "₪50" for whole shekels, "₪49.90" when agorot are present. */
export function formatChipShekels(agorot: number): string {
  const whole = agorot % 100 === 0;
  return `₪${(agorot / 100).toLocaleString("en-US", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  })}`;
}

/** Validation message for the price filter inputs, or null when valid / empty. */
export function amountFilterError(a: AmountFilter): string | null {
  if (a.mode === "exact") {
    return a.exact.trim() !== "" && parseShekelsToAgorot(a.exact) === null ? "יש להזין סכום תקין (למשל 49.90)" : null;
  }
  const minRaw = a.min.trim();
  const maxRaw = a.max.trim();
  const min = parseShekelsToAgorot(minRaw);
  const max = parseShekelsToAgorot(maxRaw);
  if ((minRaw !== "" && min === null) || (maxRaw !== "" && max === null)) {
    return "יש להזין סכום תקין (למשל 49.90)";
  }
  if (min !== null && max !== null && min > max) {
    return "הסכום המינימלי גדול מהמקסימלי";
  }
  return null;
}

const scopeCriterion: FilterCriterion = {
  id: "scope",
  isActive: (f) => f.scope === "all",
  matches: (t, f, ctx) => f.scope === "all" || contains(ctx.period, t.date),
  chip: (f) =>
    f.scope === "all"
      ? { id: "scope", label: "כל הזמן", clear: (cur) => ({ ...cur, scope: "period" }) }
      : null,
};

const amountCriterion: FilterCriterion = {
  id: "amount",
  isActive: (f) =>
    f.amount.mode === "exact"
      ? f.amount.exact.trim() !== ""
      : f.amount.min.trim() !== "" || f.amount.max.trim() !== "",
  matches: (t, f, ctx) => {
    const a = f.amount;
    if (a.mode === "exact") {
      if (a.exact.trim() === "") return true;
      const target = parseShekelsToAgorot(a.exact);
      if (target === null) return false;
      if (ctx.fxOf?.(t)?.rate === 0) return false;
      return Math.abs(t.amount_agorot) === target;
    }
    const minRaw = a.min.trim();
    const maxRaw = a.max.trim();
    if (minRaw === "" && maxRaw === "") return true;
    const min = minRaw === "" ? null : parseShekelsToAgorot(minRaw);
    const max = maxRaw === "" ? null : parseShekelsToAgorot(maxRaw);
    if ((minRaw !== "" && min === null) || (maxRaw !== "" && max === null)) return false;
    if (min !== null && max !== null && min > max) return false;
    if (ctx.fxOf?.(t)?.rate === 0) return false;
    const abs = Math.abs(t.amount_agorot);
    if (min !== null && abs < min) return false;
    if (max !== null && abs > max) return false;
    return true;
  },
  chip: (f) => {
    const a = f.amount;
    const clear = (cur: TxFilter): TxFilter => ({ ...cur, amount: emptyAmountFilter() });
    if (a.mode === "exact") {
      const target = parseShekelsToAgorot(a.exact);
      if (target === null) return null;
      return { id: "amount", label: `סכום: ${formatChipShekels(target)}`, clear };
    }
    const min = parseShekelsToAgorot(a.min);
    const max = parseShekelsToAgorot(a.max);
    if (min !== null && max !== null && min <= max) {
      return { id: "amount", label: `סכום: ${formatChipShekels(min)}–${formatChipShekels(max)}`, clear };
    }
    if (min !== null && a.max.trim() === "") {
      return { id: "amount", label: `סכום: מ-${formatChipShekels(min)}`, clear };
    }
    if (max !== null && a.min.trim() === "") {
      return { id: "amount", label: `סכום: עד ${formatChipShekels(max)}`, clear };
    }
    return null;
  },
};

/** Ordered registry of criteria; all active criteria combine with AND. */
export const CRITERIA: readonly FilterCriterion[] = [scopeCriterion, amountCriterion];

/** Whether any non-default criterion is active. */
export function hasActiveFilters(f: TxFilter): boolean {
  return CRITERIA.some((c) => c.isActive(f));
}

/** Whether any narrowing criterion (other than time scope) is active. */
export function hasNarrowingFilters(f: TxFilter): boolean {
  return CRITERIA.some((c) => c.id !== "scope" && c.isActive(f));
}

/** Active removable chips for all criteria currently in effect. */
export function activeFilterChips(f: TxFilter): FilterChip[] {
  const chips: FilterChip[] = [];
  for (const c of CRITERIA) {
    const chip = c.chip(f);
    if (chip) chips.push(chip);
  }
  return chips;
}

/** Apply all registered criteria to a list of transactions (AND semantics). */
export function filterTransactions(txs: Transaction[], f: TxFilter, ctx: FilterContext): Transaction[] {
  return txs.filter((t) => CRITERIA.every((c) => c.matches(t, f, ctx)));
}
