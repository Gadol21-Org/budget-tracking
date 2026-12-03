// Network first, falling back to cache, so the app shell (including hashed assets)
// still opens offline once it has been loaded. API calls are never cached. A server error from the
// proxy (502/503/504, Cloudflare 52x) counts as "no server": the cached copy is used instead of the error page.
const CACHE = "budget-shell-v11";

const assetUrls = (html) => [...new Set(html.match(/\/assets\/[^"'\s]+/g) ?? [])];
const isHtml = (res) => (res.headers?.get("content-type") ?? "").includes("text/html");

async function cacheAsset(cache, url) {
  if (await cache.match(url)) return;
  const res = await fetch(url);
  if (!res.ok || res.redirected || isHtml(res)) throw new TypeError(`Cannot cache ${url}`);
  await cache.put(url, res);
}

// Cache the HTML shell only after all of its hashed assets are cached, so '/' never points at missing files.
async function cacheShell(cache, res) {
  const copy = res.clone();
  const html = await res.clone().text();
  await Promise.all(assetUrls(html).map((u) => cacheAsset(cache, u)));
  await cache.put("/", copy);
}

async function hasAllAssets(cache, res) {
  const urls = assetUrls(await res.clone().text());
  if (!urls.length) return true;
  const hits = await Promise.all(urls.map((u) => cache.match(u)));
  return hits.every(Boolean);
}

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then(async (cache) => {
        const res = await fetch("/");
        if (!res.ok || res.redirected) throw new TypeError("Cannot cache app shell");
        await Promise.all([
          cacheShell(cache, res),
          cache.addAll(["/manifest.webmanifest", "/icon-v2.svg", "/icon-192-v2.png"]),
        ]);
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Stale-while-revalidate: the cached copy is served at once and refreshed in the background, so launching never waits
// for the network. A new version is downloaded behind the scenes and takes effect on the next launch.
// Hashed assets never change, so they are simply served from the cache once stored.
// Auth proxy paths (/cdn-cgi/*) and explicit ?reauth navigations bypass the cache so Cloudflare Access can re-authenticate.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (
    e.request.method !== "GET" ||
    url.origin !== location.origin ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/cdn-cgi/") ||
    url.searchParams.has("reauth")
  )
    return;
  const isNav = e.request.mode === "navigate";
  const hashed = url.pathname.startsWith("/assets/");
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const key = isNav ? "/" : e.request;
      const cached = await cache.match(key);
      if (cached && hashed) return cached;
      // Only serve a cached HTML shell stale-while-revalidate when all of its hashed assets are also cached;
      // otherwise let the navigation hit the network (e.g. so Cloudflare Access can redirect straight to login).
      const usableCached = cached && (!isNav || (await hasAllAssets(cache, cached))) ? cached : undefined;
      const network = fetch(e.request)
        .then((res) => {
          if (isNav && (res.type === "opaqueredirect" || res.status === 401)) {
            e.waitUntil(
              self.clients.matchAll().then((cs) => {
                for (const c of cs) c.postMessage({ type: "auth-required" });
              }),
            );
            return res;
          }
          if (res.status >= 500) throw new TypeError("server unavailable");
          if (res.ok && !res.redirected) {
            if (isNav) {
              // Store the page only after its hashed files are cached, then tell open pages a newer shell is ready.
              const stored = cacheShell(cache, res).then(async () => {
                for (const c of await self.clients.matchAll()) c.postMessage({ type: "shell-updated" });
              });
              e.waitUntil(stored.catch(() => {}));
            } else if (!hashed || !isHtml(res)) {
              e.waitUntil(cache.put(key, res.clone()).catch(() => {}));
            }
          }
          return res;
        })
        .catch(() => undefined);
      if (usableCached) {
        e.waitUntil(network);
        return usableCached;
      }
      return (await network) ?? (isNav ? cached ?? (await cache.match("/")) : undefined) ?? Response.error();
    }),
  );
});

// A push carries its text (title, body, tag and the page to open when tapped), encrypted for this device by the server.
// A device the server has no keys for yet only gets an empty wake-up: it shows a plain notice until it is subscribed again.
self.addEventListener("push", (e) => {
  let msg = null;
  try {
    msg = e.data ? e.data.json() : null;
  } catch {
    /* an empty or unreadable push */
  }
  e.waitUntil(
    self.registration.showNotification(msg?.title || "יש חדש באפליקציה", {
      body: msg?.body || "",
      tag: msg?.tag || "budget-new",
      dir: "rtl",
      lang: "he",
      icon: "/icon-192-v2.png",
      data: { url: msg?.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  // Open the page the push named: tell a running app to go there, or start the app on it.
  const url = e.notification.data?.url || "/";
  e.waitUntil(
    self.clients.matchAll({ type: "window" }).then((cs) => {
      if (!cs.length) return self.clients.openWindow(url);
      if (url.includes("action=email-inbox")) cs[0].postMessage({ type: "open-email-inbox" });
      if (url.includes("action=subscriptions")) cs[0].postMessage({ type: "open-subscriptions" });
      return cs[0].focus();
    }),
  );
});
