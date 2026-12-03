// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Category, RecurringSegment, Transaction } from "../api";

vi.mock("../sync", () => ({
  ensureHistory: () => {},
  neededFrom: () => "0000-00-00",
  load: vi.fn(async () => {}),
  loadHistory: async () => {},
  fetchInbox: vi.fn(async () => []),
  IN_FLIGHT: new Set<string>(),
}));

const cats: Category[] = [
  { id: 1, name: "מחשוב", is_income: false, parent_id: null, from_paamonim: true, linked_to: null },
  { id: 2, name: "מנויים", is_income: false, parent_id: 1, from_paamonim: true, linked_to: null },
  { id: 3, name: "הכנסות", is_income: true, parent_id: null, from_paamonim: true, linked_to: null },
  { id: 4, name: "משכורת", is_income: true, parent_id: 3, from_paamonim: true, linked_to: null },
];

const recurring: RecurringSegment[] = [
  { id: 10, series_id: 10, start_month: "2026-01", end_month: null, day: 5, frequency: "monthly", amount_agorot: -5_000, category_id: 2, payment_method_id: null, note: "Spotify" },
  { id: 20, series_id: 20, start_month: "2026-12", end_month: null, day: 10, frequency: "annual", amount_agorot: -120_000, category_id: 2, payment_method_id: null, note: "iCloud+" },
  { id: 30, series_id: 30, start_month: "2026-01", end_month: null, day: 1, frequency: "monthly", amount_agorot: 1_500_000, category_id: 4, payment_method_id: null, note: "שכר" },
];

const txs: Transaction[] = [
  // Two upcoming occurrences for series 10: hub should pick earliest (2026-12-05).
  { id: 0, date: "2026-12-05", amount_agorot: -5_000, category_id: 2, payment_method_id: null, note: "Spotify", sync_state: "synced", recurring_series_id: 10, recurring_segment_id: 10, upcoming: true },
  { id: 0, date: "2027-01-05", amount_agorot: -5_000, category_id: 2, payment_method_id: null, note: "Spotify", sync_state: "synced", recurring_series_id: 10, recurring_segment_id: 10, upcoming: true },
  // Annual expense renewing in 8 days.
  { id: 0, date: "2026-12-10", amount_agorot: -120_000, category_id: 2, payment_method_id: null, note: "iCloud+", sync_state: "synced", recurring_series_id: 20, recurring_segment_id: 20, upcoming: true },
  // Recurring income.
  { id: 0, date: "2027-01-01", amount_agorot: 1_500_000, category_id: 4, payment_method_id: null, note: "שכר", sync_state: "synced", recurring_series_id: 30, recurring_segment_id: 30, upcoming: true },
  // Settled past transaction (not upcoming): ignored by activeSubscriptions.
  { id: 99, date: "2026-11-05", amount_agorot: -5_000, category_id: 2, payment_method_id: null, note: "Spotify", sync_state: "synced", recurring_series_id: 10 },
];

let app: typeof import("../render");
let state: typeof import("../state").state;
let subs: typeof import("../views/subscriptions");

beforeAll(async () => {
  document.body.innerHTML = '<div id="app"></div>';
  app = await import("../render");
  state = (await import("../state")).state;
  subs = await import("../views/subscriptions");
});

afterEach(() => {
  cleanup();
});

describe("subscription hub model", () => {
  it("picks the earliest upcoming occurrence per series and computes monthly/annual totals", () => {
    const active = subs.activeSubscriptions(txs, recurring, cats, "2026-12-02");
    expect(active).toHaveLength(3);

    const expenses = active.filter((a) => !a.isIncome);
    const summary = subs.summarizeSubscriptions(expenses);
    // ₪50/mo + (₪1,200/yr ÷ 12 = ₪100/mo) = ₪150/mo; annual = ₪600 + ₪1,200 = ₪1,800
    expect(summary).toEqual({
      monthlyEquivAgorot: 15_000,
      annualTotalAgorot: 180_000,
      monthlyCount: 1,
      annualCount: 1,
    });

    const icloud = expenses.find((e) => e.seriesId === 20)!;
    expect(icloud.frequency).toBe("annual");
    expect(icloud.daysUntil).toBe(8);
  });
});

describe("Subscription Hub screen", () => {
  it("renders expenses first with annual/monthly sections and switches to recurring income", () => {
    state.cats = cats;
    state.recurring = recurring;
    state.txs = txs;
    state.subKind = "expense";
    state.view = "subscriptions";
    app.render();

    expect(screen.getByText("תשלומים חוזרים")).toBeTruthy();
    expect(screen.getByText("Spotify")).toBeTruthy();
    expect(screen.getByText("iCloud+")).toBeTruthy();
    expect(screen.queryByText("שכר")).toBeNull();

    // Switch to Income tab.
    fireEvent.click(screen.getByRole("button", { name: "הכנסות" }));
    expect(screen.getByText("שכר")).toBeTruthy();
    expect(screen.queryByText("Spotify")).toBeNull();
  });

  it("shows the Subscription Hub entry in Settings with active count", () => {
    state.cats = cats;
    state.recurring = recurring;
    state.txs = txs;
    state.view = "settings";
    app.render();

    expect(screen.getByText("מנויים ותשלומים חוזרים")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
  });
});
