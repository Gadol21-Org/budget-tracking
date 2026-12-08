// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../sync", () => ({
  ensureHistory: () => {},
  neededFrom: () => "0000-00-00",
  load: vi.fn(async () => {
    const { render } = await import("../render");
    render();
  }),
  loadHistory: async () => {},
  fetchInbox: vi.fn(async () => []),
  IN_FLIGHT: new Set<string>(),
}));
vi.mock("../api", async (orig) => ({
  ...(await orig<typeof import("../api")>()),
  api: {
    importPaamonim: vi.fn(async () => ({ transactions_added: 12, transactions_skipped: 30, categories_added: 1 })),
    exportSheets: vi.fn(async () => ({ transactions: 5, tabs: 1 })),
    setLogUserName: vi.fn(async () => {}),
    rejectSuggestion: vi.fn(async () => {}),
    deleteEmailRule: vi.fn(async () => {}),
    discardSuggestion: vi.fn(async () => {}),
    sumit: vi.fn(async () => ({ configured: false, last_poll_at: null, last_error: null, next_poll_at: null, calls_this_month: 0, monthly_limit: 0, products: [], notices: [], held: [], push_public_key: null })),
  },
}));

let app: typeof import("../render");
let state: typeof import("../state").state;

beforeAll(async () => {
  document.body.innerHTML = '<div id="app"></div>';
  app = await import("../render");
  state = (await import("../state")).state;
});

afterEach(() => {
  cleanup();
});

describe("a data refresh on a screen", () => {
  it("keeps the result of a Settings action (it used to vanish when the data reloaded)", async () => {
    state.view = "dataTransfer";
    app.render();
    fireEvent.click(await screen.findByRole("button", { name: "ייבוא מפעמונים" }));
    await waitFor(() => expect(screen.getByText(/יובאו 12 תנועות חדשות/)).toBeTruthy());
    // The reload after the action renders again; the message must still be there.
    app.render();
    expect(screen.getByText(/יובאו 12 תנועות חדשות/)).toBeTruthy();
  });

  it("keeps a half-typed name on the user names screen", async () => {
    state.logUsers = [{ email: "dana@example.com", name: "דנה" }];
    state.view = "people";
    app.render();
    const input = (await screen.findByLabelText("שם תצוגה עבור dana@example.com")) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "דנה כהן" } });
    app.render();
    expect((screen.getByLabelText("שם תצוגה עבור dana@example.com") as HTMLInputElement).value).toBe("דנה כהן");
  });

  it("starts the screen afresh when what it shows changes", async () => {
    state.logUsers = [{ email: "dana@example.com", name: "דנה" }];
    state.view = "people";
    app.render();
    fireEvent.change(await screen.findByLabelText("שם תצוגה עבור dana@example.com"), { target: { value: "אחר" } });
    state.view = "settings";
    app.render();
    state.view = "people";
    app.render();
    expect((screen.getByLabelText("שם תצוגה עבור dana@example.com") as HTMLInputElement).value).toBe("דנה");
  });
});

describe("the app shell", () => {
  it("marks the open tab, and Settings stays marked on its sub-screens", () => {
    state.view = "currencies";
    app.render();
    const nav = within(document.querySelector("nav")!);
    expect(nav.getByRole("button", { name: /הגדרות/ }).getAttribute("aria-current")).toBe("page");
    expect(nav.getByRole("button", { name: /סיכום/ }).getAttribute("aria-current")).toBeNull();
  });

  it("shows the offline banner only while offline", () => {
    state.view = "settings";
    state.offline = true;
    app.render();
    expect(screen.getByText(/אין חיבור או שהשרת אינו זמין/)).toBeTruthy();
    state.offline = false;
    app.render();
    expect(screen.queryByText(/אין חיבור או שהשרת אינו זמין/)).toBeNull();
  });

  it("shows the sign-in banner with a reauth button when the auth session expired", () => {
    state.view = "settings";
    state.offline = false;
    state.authRequired = true;
    app.render();
    expect(screen.getByText(/פג תוקף ההתחברות/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "התחברות מחדש" })).toBeTruthy();
    expect(screen.queryByText(/אין חיבור או שהשרת אינו זמין/)).toBeNull();
    state.authRequired = false;
    app.render();
    expect(screen.queryByText(/פג תוקף ההתחברות/)).toBeNull();
  });
});

describe("the email inbox", () => {
  const suggestion = {
    id: 7,
    message_id: "g7",
    status: "pending" as const,
    received: "2026-03-02",
    sender: "Shop <shop@example.com>",
    subject: "Your receipt",
    excerpt: "Total 12.50",
    date: "2026-03-01",
    amount_minor: -1250,
    currency: "ILS",
    category_id: null,
    note: "Corner shop",
    confidence: "high" as const,
    transaction_id: null,
    error: "",
    has_html: true,
  };

  it("shows what was found, and nothing is added until it is accepted", async () => {
    state.suggestions = [suggestion];
    state.view = "emailInbox";
    app.render();
    expect(await screen.findByText("Corner shop")).toBeTruthy();
    expect(screen.getByText(/בלי קטגוריה/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "בדיקה והוספה" })).toBeTruthy();
  });

  it("rejects a suggestion through the API", async () => {
    const { api } = await import("../api");
    state.suggestions = [suggestion];
    state.view = "emailInbox";
    app.render();
    fireEvent.click(await screen.findByRole("button", { name: "דחייה" }));
    await waitFor(() => expect(api.rejectSuggestion).toHaveBeenCalledWith(7));
  });

  it("lets a message the AI has not read yet be retried or removed", async () => {
    state.suggestions = [{ ...suggestion, id: 9, status: "queued", error: "the AI service answered 503" }];
    state.view = "emailInbox";
    app.render();
    expect(await screen.findByText("ההודעה עדיין לא נקראה")).toBeTruthy();
    expect(screen.getByRole("button", { name: "קריאה עכשיו" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "הסרה" })).toBeTruthy();
  });

  it("is a row in settings, and its page offers reading the waiting mail and the notifications like the Sumit page", async () => {
    state.email = { configured: true, ai_configured: true, last_received: null, last_error: null, pending: 2, queued: 3, push_public_key: "k" } as never;
    state.view = "settings";
    app.render();
    expect(await screen.findByText("2 ממתינות")).toBeTruthy();
    state.sumit.offerPush = true;
    state.suggestions = [];
    state.view = "emailInbox";
    app.render();
    expect(await screen.findByRole("button", { name: "קריאת 3 הודעות ממתינות" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "הפעלת התראות במכשיר" })).toBeTruthy();
    state.sumit.offerPush = false;
    state.email = null;
  });

  it("offers manual entry for a message that could not be read", async () => {
    state.suggestions = [{ ...suggestion, id: 8, status: "error", error: "no answer" }];
    state.view = "emailInbox";
    app.render();
    expect(await screen.findByText("לא הצלחתי לקרוא את ההודעה")).toBeTruthy();
    expect(screen.getByRole("button", { name: "הוספה ידנית" })).toBeTruthy();
  });

  it("shows each AI call with its price and the total", async () => {
    state.aiCost = {
      total_micro_usd: 2400,
      items: [
        { at: new Date().toISOString(), sender: "a@b", subject: "Your receipt", input_tokens: 1000, output_tokens: 150, cost_micro_usd: 160, result: "1 suggestions" },
        { at: new Date().toISOString(), sender: "a@b", subject: "Newsletter", input_tokens: 5000, output_tokens: 20, cost_micro_usd: 2240, result: "ignored" },
      ],
    };
    state.view = "aiCost";
    app.render();
    expect(await screen.findByText("$0.002400")).toBeTruthy();
    expect(screen.getByText("Your receipt")).toBeTruthy();
    expect(screen.getByText("$0.000160")).toBeTruthy();
    expect(screen.getByText(/לא נמצאה תנועה/)).toBeTruthy();
  });

  it("shows a transaction that was added by itself, and the standing rules", async () => {
    const { api } = await import("../api");
    state.suggestions = [{ ...suggestion, id: 12, status: "auto", category_id: null, transaction_id: 3 }];
    state.emailRules = [{ subject: "Gym receipt", category_id: 1, business_id: null }];
    state.view = "emailInbox";
    app.render();
    expect(await screen.findByText(/נוספה מדוא״ל לתנועות/)).toBeTruthy();
    expect(screen.getByText("Gym receipt")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "הסרה" })[0]);
    await waitFor(() => expect(api.deleteEmailRule).toHaveBeenCalledWith("Gym receipt"));
  });

  it("offers a rule for an automatically added mail whose subject has none", async () => {
    state.suggestions = [{ ...suggestion, id: 13, status: "auto", subject: "Fwd: Cloud bill", transaction_id: 4 }];
    state.emailRules = [];
    state.view = "emailInbox";
    app.render();
    expect(await screen.findByRole("button", { name: "כלל קבוע לנושא" })).toBeTruthy();
    state.emailRules = [{ subject: "Cloud bill", category_id: 1, business_id: null }];
    app.render();
    await waitFor(() => expect(screen.queryByRole("button", { name: "כלל קבוע לנושא" })).toBeNull());
  });

  it("marks a transaction that came from an email in the list", async () => {
    const t = { id: 41, date: new Date().toISOString().slice(0, 10), amount_agorot: -5000, category_id: null, payment_method_id: null, note: "from mail", sync_state: "synced", recurring_series_id: null } as never;
    Element.prototype.scrollIntoView = () => {};
    state.txs = [t];
    state.emailTx = new Set([41]);
    state.view = "list";
    app.render();
    expect(await screen.findByText("נקלט מאימייל")).toBeTruthy();
    state.emailTx = new Set();
    app.render();
    await waitFor(() => expect(screen.queryByText("נקלט מאימייל")).toBeNull());
  });

  it("says when an attachment was left unread", async () => {
    state.suggestions = [{ ...suggestion, id: 11, status: "error", error: "attachment not read by the AI: scan.jpg" }];
    state.view = "emailInbox";
    app.render();
    expect(await screen.findByText(/קובץ מצורף שה-AI לא קורא \(scan\.jpg\)/)).toBeTruthy();
  });
});

describe("the business section", () => {
  it("opens on the overview, with a tray that has an exit item and the actions page", async () => {
    state.view = "businessOverview";
    app.render();
    expect(await screen.findByRole("button", { name: "יציאה מהעסק" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "פעולות" }));
    expect(state.view).toBe("actions");
    expect(screen.getByText("ניהול מוצרים")).toBeTruthy();
  });
});

describe("the transactions list divider", () => {
  it("sits between days after today and today-or-earlier, even when the later days are not pending", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-10T10:00:00Z"));
    const mk = (id: number, date: string, upcoming?: boolean) => ({ id, date, amount_agorot: -1000, category_id: null, payment_method_id: null, note: `n${id}`, sync_state: "synced", upcoming });
    state.txs = [mk(1, "2026-11-17"), mk(2, "2026-11-12"), mk(3, "2026-11-10"), mk(4, "2026-11-05"), mk(5, "2026-11-11", true)];
    state.period = { kind: "month", month: "2026-11" };
    state.filter = undefined;
    state.view = "list";
    Element.prototype.scrollIntoView = () => {};
    app.render();
    const divider = document.querySelector(".upcoming-divider")!;
    expect(divider).toBeTruthy();
    const anchor = document.getElementById("now-anchor")!;
    expect(anchor.contains(divider)).toBe(true);
    expect(anchor.textContent).toContain("n3");
    expect(anchor.textContent).not.toContain("n2");
    vi.useRealTimers();
  });
});

describe("transactions search and filter", () => {
  const mk = (id: number, date: string, amount_agorot: number, note: string) => ({
    id,
    date,
    amount_agorot,
    category_id: null,
    payment_method_id: null,
    note,
    sync_state: "synced",
  });

  it("filters live by exact price and range, keeps input focused while typing, collapses to removable chips, and expands to all time", async () => {
    const { emptyTxFilter } = await import("../txFilter");
    const { showCategory } = await import("../nav");
    Element.prototype.scrollIntoView = () => {};
    state.txs = [
      mk(1, "2026-11-05", -4990, "Coffee pack"),
      mk(2, "2026-11-06", -12000, "Dinner"),
      mk(3, "2026-11-07", 4990, "Refund"),
      mk(4, "2025-03-10", -4990, "Old coffee pack"),
    ];
    state.period = { kind: "month", month: "2026-11" };
    state.filter = undefined;
    state.txFilter = emptyTxFilter();
    state.txFilterOpen = false;
    state.products = { products: [{ id: 1, name: "P1", is_general: false }], tx: new Map(), cat: new Map(), required: new Set() };
    state.view = "list";
    app.render();

    // Old product segmented bar is gone.
    expect(screen.queryByRole("button", { name: "רק מוצר" })).toBeNull();
    expect(screen.getByText("Coffee pack")).toBeTruthy();
    expect(screen.getByText("Dinner")).toBeTruthy();

    // Open filter panel and type an exact price live.
    fireEvent.click(screen.getByRole("button", { name: /חיפוש וסינון/ }));
    const exactInput = screen.getByLabelText("סכום מדויק בשקלים") as HTMLInputElement;
    exactInput.focus();
    fireEvent.change(exactInput, { target: { value: "49.9" } });
    // Focus stays on the same input node across live renders.
    expect(document.activeElement).toBe(screen.getByLabelText("סכום מדויק בשקלים"));
    expect(screen.getByText("Coffee pack")).toBeTruthy();
    expect(screen.getByText("Refund")).toBeTruthy();
    expect(screen.queryByText("Dinner")).toBeNull();
    expect(screen.queryByText("Old coffee pack")).toBeNull();

    // Switch to all-time: hides MonthBar, shows older year match and year in day header.
    fireEvent.click(screen.getByRole("button", { name: "כל הזמן" }));
    expect(screen.queryByTitle("בחירת תקופה")).toBeNull();
    expect(screen.getByText("Old coffee pack")).toBeTruthy();
    expect(screen.getByText(/2025/)).toBeTruthy();

    // Submit collapses the panel into removable active chips.
    fireEvent.click(screen.getByRole("button", { name: "הצג תוצאות" }));
    expect(screen.queryByLabelText("סכום מדויק בשקלים")).toBeNull();
    expect(screen.getByRole("button", { name: "הסר סינון כל הזמן" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "הסר סינון סכום: ₪49.90" })).toBeTruthy();

    // Switching tabs keeps active filters.
    state.view = "settings";
    app.render();
    state.view = "list";
    app.render();
    expect(screen.getByRole("button", { name: "הסר סינון סכום: ₪49.90" })).toBeTruthy();

    // Removing the all-time chip restores the period bar.
    fireEvent.click(screen.getByRole("button", { name: "הסר סינון כל הזמן" }));
    expect(screen.getByTitle("בחירת תקופה")).toBeTruthy();
    expect(screen.queryByText("Old coffee pack")).toBeNull();

    // Drilling into a category from Summary resets active search filters.
    showCategory(null);
    expect(screen.queryByRole("button", { name: /הסר סינון/ })).toBeNull();
    expect(screen.getByText("Dinner")).toBeTruthy();
  });

  it("offers one-tap all-time search in the empty state when period-scoped search has no matches", async () => {
    const { emptyTxFilter } = await import("../txFilter");
    Element.prototype.scrollIntoView = () => {};
    state.txs = [mk(4, "2025-03-10", -7700, "Last year match")];
    state.period = { kind: "month", month: "2026-11" };
    state.filter = undefined;
    state.txFilter = { ...emptyTxFilter(), amount: { mode: "exact", exact: "77" } };
    state.txFilterOpen = false;
    state.view = "list";
    app.render();

    expect(screen.getByText("אין תנועות תואמות לסינון")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "חפש בכל הזמן" }));
    expect(screen.getByText("Last year match")).toBeTruthy();
  });

  it("supports switching to price range mode and displays validation for inverted bounds", async () => {
    const { emptyTxFilter } = await import("../txFilter");
    Element.prototype.scrollIntoView = () => {};
    state.txs = [
      mk(1, "2026-11-05", -3000, "Small"),
      mk(2, "2026-11-06", -8000, "Medium"),
      mk(3, "2026-11-07", -20000, "Large"),
    ];
    state.period = { kind: "month", month: "2026-11" };
    state.filter = undefined;
    state.txFilter = emptyTxFilter();
    state.txFilterOpen = true;
    state.view = "list";
    app.render();

    fireEvent.click(screen.getByRole("button", { name: "טווח" }));
    fireEvent.change(screen.getByLabelText("סכום מינימלי בשקלים"), { target: { value: "50" } });
    fireEvent.change(screen.getByLabelText("סכום מקסימלי בשקלים"), { target: { value: "100" } });
    expect(screen.queryByText("Small")).toBeNull();
    expect(screen.getByText("Medium")).toBeTruthy();
    expect(screen.queryByText("Large")).toBeNull();

    fireEvent.change(screen.getByLabelText("סכום מקסימלי בשקלים"), { target: { value: "20" } });
    expect(screen.getByRole("alert").textContent).toContain("גדול מהמקסימלי");
    expect(screen.queryByText("Medium")).toBeNull();
  });
});
