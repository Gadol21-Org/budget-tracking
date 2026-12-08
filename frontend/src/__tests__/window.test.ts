// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { WINDOW_MONTHS, windowStart } from "../period";

describe("windowStart", () => {
  it("opens on the first day of the month WINDOW_MONTHS - 1 months back (the current month and the two before it)", () => {
    expect(WINDOW_MONTHS).toBe(3);
    expect(windowStart("2026-11-02")).toBe("2026-09-01");
    expect(windowStart("2026-01-31")).toBe("2025-11-01");
  });
});

describe("neededFrom", () => {
  it("returns empty string to load all history when list search is in all-time scope", async () => {
    document.body.innerHTML = '<div id="app"></div>';
    const { state } = await import("../state");
    const { neededFrom } = await import("../sync");
    const { emptyTxFilter } = await import("../txFilter");
    state.view = "list";
    state.period = { kind: "month", month: "2026-11" };
    state.txFilter = emptyTxFilter();
    expect(neededFrom()).toBe("2026-11-01");
    state.txFilter = { ...emptyTxFilter(), scope: "all" };
    expect(neededFrom()).toBe("");
  });
});
