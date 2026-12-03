import "./style.css";
import "./themes/ios.css";
import "./gestures";
import "./widgets";
import { startAnalytics } from "./analytics";
import { AuthRequiredError, reauthenticate } from "./api";
import { el } from "./ui";
import { render, showStatus } from "./render";
import { load, showCached } from "./sync";
import { go, screenState } from "./nav";
import { state } from "./state";
import { openTransactionDialog } from "./dialogs/transaction";
import { openEmailInbox } from "./views/emailInbox";

startAnalytics();

// Strip the one-time reauth parameter once the app has loaded after signing back in.
const startupParams = new URLSearchParams(location.search);
if (startupParams.has("reauth")) {
  startupParams.delete("reauth");
  const qs = startupParams.toString();
  history.replaceState(screenState({ n: 0 }), "", location.pathname + (qs ? `?${qs}` : "") + location.hash);
}

showStatus("טוען…");

// Show the last-seen data at once; the fresh data is fetched behind it and replaces it when it arrives.
showCached()
  .catch(() => false)
  .then(() => load())
  .then(openShortcutAction)
  .catch((e) => {
    if (e instanceof AuthRequiredError) {
      showStatus("פג תוקף ההתחברות. יש להתחבר מחדש כדי לטעון את הנתונים.", false, { label: "התחברות מחדש", onClick: reauthenticate });
    } else {
      showStatus(`לא ניתן לטעון נתונים: ${e}`, true);
    }
  });

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
  // The service worker stores a newer app page in the background (used from the next launch): offer a relaunch, never reload on its own.
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data?.type === "shell-updated") void checkForUpdate();
    if (e.data?.type === "auth-required" && !state.authRequired) {
      state.authRequired = true;
      state.offline = false;
      if (state.loadedFrom !== undefined) render();
    }
    // A tap on an email notification while the app is open.
    if (e.data?.type === "open-email-inbox") void openEmailInbox().catch(() => {});
    // A tap on an annual renewal reminder while the app is open.
    if (e.data?.type === "open-subscriptions") go("subscriptions");
  });
  setTimeout(() => void checkForUpdate(), 3000);
}

const assetsOf = (html: string) => [...html.matchAll(/\/assets\/[^"'\s]+/g)].map((m) => m[0]).sort().join();

/** Is the stored app page a different version (other hashed files) from the one running? Then show the banner. */
async function checkForUpdate() {
  if (document.querySelector(".update-banner")) return;
  try {
    const stored = await (await caches.match("/"))?.text();
    const running = [...document.querySelectorAll<HTMLElement>("script[src], link[href]")].map((n) => (n as HTMLScriptElement).src || (n as HTMLLinkElement).href);
    const mine = assetsOf(running.map((u) => `"${new URL(u).pathname}"`).join(" "));
    if (!stored || !mine || assetsOf(stored) === mine) return;
    document.body.append(
      el("div", { className: "update-banner", role: "status" }, el("span", { textContent: "גרסה חדשה זמינה" }), el("button", { textContent: "הפעלה מחדש", onclick: () => location.reload() })),
    );
  } catch {
    /* no cache support: no banner */
  }
}

/** App-icon shortcuts (see manifest.webmanifest) start the app at /?action=add-expense or /?action=add-income; push taps at /?action=email-inbox or /?action=subscriptions. */
function openShortcutAction() {
  const action = new URLSearchParams(location.search).get("action");
  if (action === "email-inbox") {
    history.replaceState(screenState({ n: 0 }), "", location.pathname);
    return openEmailInbox().catch(() => {});
  }
  if (action === "subscriptions") {
    history.replaceState(screenState({ n: 0 }), "", location.pathname);
    go("subscriptions");
    return;
  }
  if (action !== "add-expense" && action !== "add-income") return;
  history.replaceState(screenState({ n: 0 }), "", location.pathname);
  openTransactionDialog(undefined, action === "add-income");
}
