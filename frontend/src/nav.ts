import { type InsightsNav } from "./insights/model";
import { type BusinessView } from "./business";
import { type Screen, type View, state } from "./state";
import { emptyTxFilter } from "./txFilter";
import { render } from "./render";
import { load } from "./sync";

export function screenState(extra: Partial<Screen> = {}): Screen {
  return { view: state.view, filter: state.filter, biz: { ...state.businessView }, ins: { dash: state.insights.dash, side: state.insights.side, cat: state.insights.cat, sub: state.insights.sub }, n: history.state?.n ?? 0, ...extra };
}

history.replaceState(screenState({ n: 0 }), "");

/** Go to a screen as a new history entry. */
export function go(view: View, filter?: { id: number | null }) {
  if (view === state.view && filter?.id === state.filter?.id && (filter === undefined) === (state.filter === undefined)) return;
  state.view = view;
  state.filter = filter;
  history.pushState(screenState({ n: (history.state?.n ?? 0) + 1 }), "");
  render();
}

/** The in-app back buttons: the same as the phone's back, or a fresh step when there is nothing to go back to. */
export function goBack(view: View) {
  if ((history.state?.n ?? 0) > 0 && !history.state?.dlg) history.back();
  else {
    state.view = view;
    state.filter = undefined;
    render();
  }
}

/** A modal takes a history entry while open: back closes it, and closing it any other way drops the entry. */
export function trackDialog(dlg: HTMLDialogElement) {
  history.pushState(screenState({ dlg: true }), "");
  dlg.addEventListener("close", () => {
    if (!dlg.dataset.viaBack && history.state?.dlg) history.back();
  });
}

window.addEventListener("popstate", (e) => {
  const open = [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")];
  const top = open[open.length - 1];
  if (top) {
    top.dataset.viaBack = "1";
    top.close();
    return;
  }
  const st = e.state as Screen | null;
  if (st?.dlg) return;
  state.view = st?.view ?? "month";
  state.filter = st?.filter;
  restoreInsights(st?.ins);
  state.businessView = st?.biz ?? { tab: "overview", scope: "all" };
  render();
});

export function restoreInsights(ins?: InsightsNav) {
  state.insights.dash = ins?.dash ?? "overview";
  state.insights.side = ins?.side;
  state.insights.cat = ins?.cat;
  state.insights.sub = ins?.sub;
}

/** Move inside the insights tab. A drill-down step is a history entry (back goes up a level); switching dashboards replaces it. */
export function navigateInsights(patch: Partial<InsightsNav>, mode: "push" | "replace") {
  Object.assign(state.insights, { cat: undefined, sub: undefined }, patch);
  const st = screenState(mode === "push" ? { n: (history.state?.n ?? 0) + 1 } : {});
  if (mode === "push") history.pushState(st, "");
  else history.replaceState(st, "");
  window.scrollTo(0, 0);
  render();
}

/** Move inside the business section. Opening a product is a history entry (back returns to the whole business); switching tabs replaces it. */
export function navigateBusiness(patch: Partial<BusinessView>, mode: "push" | "replace") {
  state.businessView = { ...state.businessView, ...patch };
  const st = screenState(mode === "push" ? { n: (history.state?.n ?? 0) + 1 } : {});
  if (mode === "push") history.pushState(st, "");
  else history.replaceState(st, "");
  render();
}

export function showCategory(id: number | null) {
  state.txFilter = emptyTxFilter();
  state.txFilterOpen = false;
  go("list", { id });
}

/** The summary's income / expense card: which side its category breakdown shows. */
export function showSide(kind: "expense" | "income") {
  state.kind = kind;
  render();
}

/** The business dashboards, always opening on the whole business (a single one is picked from there). */
export function openBusinessDashboard() {
  state.businessView = { tab: "overview", scope: "all" };
  go("businessOverview");
}

export function manageCtx() {
  return { products: state.products, cats: state.cats, txs: state.txs, reload: load, back: () => goBack("businessOverview") };
}

