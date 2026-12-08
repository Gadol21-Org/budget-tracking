import { describe, expect, it } from "vitest";
import { type Fx, type Transaction } from "../api";
import {
  activeFilterChips,
  amountFilterError,
  emptyTxFilter,
  filterTransactions,
  hasActiveFilters,
  parseShekelsToAgorot,
  type TxFilter,
} from "../txFilter";

const tx = (id: number, date: string, amount_agorot: number, extra: Partial<Transaction> = {}): Transaction => ({
  id,
  date,
  amount_agorot,
  category_id: null,
  payment_method_id: null,
  note: `tx-${id}`,
  sync_state: "synced",
  ...extra,
});

const period = { kind: "month" as const, month: "2026-11" };

describe("parseShekelsToAgorot", () => {
  it("parses whole numbers, decimals, trailing dots, and commas into exact agorot", () => {
    expect(parseShekelsToAgorot("50")).toBe(5000);
    expect(parseShekelsToAgorot("50.")).toBe(5000);
    expect(parseShekelsToAgorot("49.9")).toBe(4990);
    expect(parseShekelsToAgorot("49.90")).toBe(4990);
    expect(parseShekelsToAgorot("49,90")).toBe(4990);
    expect(parseShekelsToAgorot(" .5 ")).toBe(50);
    expect(parseShekelsToAgorot("0")).toBe(0);
  });

  it("rejects empty, negative, non-numeric, and over-precise inputs", () => {
    expect(parseShekelsToAgorot("")).toBeNull();
    expect(parseShekelsToAgorot("   ")).toBeNull();
    expect(parseShekelsToAgorot(".")).toBeNull();
    expect(parseShekelsToAgorot("-50")).toBeNull();
    expect(parseShekelsToAgorot("abc")).toBeNull();
    expect(parseShekelsToAgorot("12.345")).toBeNull();
    expect(parseShekelsToAgorot("1e2")).toBeNull();
  });
});

describe("filterTransactions", () => {
  const fxMap = new Map<number, Fx>([
    // $20 transaction converted to ₪74.20
    [4, { transaction_id: 4, currency: "USD", orig_minor: -2000, rate: 3.71, rate_date: "2026-11-04", estimated: false }],
    // Queued offline foreign transaction with placeholder 0 agorot (rate 0)
    [-1, { transaction_id: -1, currency: "USD", orig_minor: -1000, rate: 0, rate_date: "2026-11-05", estimated: true }],
  ]);

  const rows: Transaction[] = [
    tx(1, "2026-11-01", -5000), // ₪50.00 expense
    tx(2, "2026-11-02", 5000), // ₪50.00 income
    tx(3, "2026-11-03", -5050), // ₪50.50 expense
    tx(4, "2026-11-04", -7420), // $20 -> ₪74.20 expense
    tx(-1, "2026-11-05", 0, { sync_state: "queued" }), // queued FX awaiting rate
    tx(5, "2026-11-25", -5000, { upcoming: true }), // upcoming recurring ₪50.00
    tx(6, "2025-04-12", -5000), // older year ₪50.00
    tx(7, "2026-11-06", -12000), // ₪120.00 expense
  ];

  const ctx = { period, fxOf: (t: Transaction) => fxMap.get(t.id) };

  it("matches exact absolute ILS amount strictly to the agora (including income & upcoming)", () => {
    const f: TxFilter = { scope: "period", amount: { mode: "exact", exact: "50" } };
    const matched = filterTransactions(rows, f, ctx).map((t) => t.id);
    expect(matched).toEqual([1, 2, 5]);
  });

  it("matches foreign transactions by their converted shekel value only, never orig_minor or rate=0 placeholders", () => {
    const byUsd: TxFilter = { scope: "period", amount: { mode: "exact", exact: "20" } };
    expect(filterTransactions(rows, byUsd, ctx)).toEqual([]);

    const byIls: TxFilter = { scope: "period", amount: { mode: "exact", exact: "74.2" } };
    expect(filterTransactions(rows, byIls, ctx).map((t) => t.id)).toEqual([4]);

    const byZero: TxFilter = { scope: "period", amount: { mode: "exact", exact: "0" } };
    expect(filterTransactions(rows, byZero, ctx)).toEqual([]);
  });

  it("expands across all dates when scope is 'all'", () => {
    const f: TxFilter = { scope: "all", amount: { mode: "exact", exact: "50" } };
    expect(filterTransactions(rows, f, ctx).map((t) => t.id)).toEqual([1, 2, 5, 6]);
  });

  it("supports inclusive min/max, min-only, max-only, and rejects inverted ranges", () => {
    const both: TxFilter = { scope: "period", amount: { mode: "range", min: "50.5", max: "80" } };
    expect(filterTransactions(rows, both, ctx).map((t) => t.id)).toEqual([3, 4]);

    const minOnly: TxFilter = { scope: "period", amount: { mode: "range", min: "74.20", max: "" } };
    expect(filterTransactions(rows, minOnly, ctx).map((t) => t.id)).toEqual([4, 7]);

    const maxOnly: TxFilter = { scope: "period", amount: { mode: "range", min: "", max: "50" } };
    expect(filterTransactions(rows, maxOnly, ctx).map((t) => t.id)).toEqual([1, 2, 5]);

    const inverted: TxFilter = { scope: "period", amount: { mode: "range", min: "100", max: "50" } };
    expect(filterTransactions(rows, inverted, ctx)).toEqual([]);
    expect(amountFilterError(inverted.amount)).toContain("גדול מהמקסימלי");
  });
});

describe("chips and state helpers", () => {
  it("builds removable chips for active criteria and clears them cleanly", () => {
    expect(hasActiveFilters(emptyTxFilter())).toBe(false);
    expect(activeFilterChips(emptyTxFilter())).toEqual([]);

    const exactAll: TxFilter = { scope: "all", amount: { mode: "exact", exact: "49.9" } };
    expect(hasActiveFilters(exactAll)).toBe(true);
    const chips = activeFilterChips(exactAll);
    expect(chips.map((c) => c.label)).toEqual(["כל הזמן", "סכום: ₪49.90"]);

    const withoutScope = chips[0].clear(exactAll);
    expect(withoutScope.scope).toBe("period");
    expect(withoutScope.amount).toEqual(exactAll.amount);

    const withoutAmount = chips[1].clear(exactAll);
    expect(withoutAmount.scope).toBe("all");
    expect(withoutAmount.amount).toEqual({ mode: "exact", exact: "" });
  });

  it("formats range chips for both bounds, min-only, and max-only", () => {
    expect(activeFilterChips({ scope: "period", amount: { mode: "range", min: "50", max: "200.5" } })[0].label).toBe("סכום: ₪50–₪200.50");
    expect(activeFilterChips({ scope: "period", amount: { mode: "range", min: "50", max: "" } })[0].label).toBe("סכום: מ-₪50");
    expect(activeFilterChips({ scope: "period", amount: { mode: "range", min: "", max: "200" } })[0].label).toBe("סכום: עד ₪200");
  });
});
