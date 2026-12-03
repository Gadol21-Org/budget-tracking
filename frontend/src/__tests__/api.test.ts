import { afterEach, describe, expect, it, vi } from "vitest";
import swCode from "../../public/sw.js?raw";
import { api, AuthRequiredError, currencySymbol, formatMinor, isAuthFailure, parseAgorot, parseMinor, reauthUrl, type Currency } from "../api";
import { isNetworkError } from "../offline";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("amounts", () => {
  it("parses shekels into exact agorot, accepting a comma", () => {
    expect(parseAgorot("12.5")).toBe(1250);
    expect(parseAgorot("0,07")).toBe(7);
    expect(parseAgorot("19.99")).toBe(1999);
    expect(() => parseAgorot("abc")).toThrow();
  });

  it("parses into each currency's minor unit (the yen has none)", () => {
    expect(parseMinor("12.50", "USD")).toBe(1250);
    expect(parseMinor("3000", "JPY")).toBe(3000);
  });

  it("formats minor units with the symbol", () => {
    expect(formatMinor(1250, "USD")).toBe("$12.50");
    expect(formatMinor(300000, "JPY")).toBe("¥300,000");
  });

  it("falls back to the code for an unknown currency", () => {
    expect(currencySymbol("ILS")).toBe("₪");
    expect(currencySymbol("XYZ" as Currency)).toBe("XYZ");
  });
});

describe("gateway failures", () => {
  const res = (status: number, type = "application/json") => new Response("x", { status, headers: { "content-type": type } });
  it("treats proxy errors and HTML pages as server unavailable", async () => {
    const { isGatewayFailure } = await import("../api");
    expect([502, 503, 504, 521, 530].every((s) => isGatewayFailure(res(s)))).toBe(true);
    expect(isGatewayFailure(res(200, "text/html"))).toBe(true);
  });
  it("leaves real app errors and good responses alone", async () => {
    const { isGatewayFailure } = await import("../api");
    expect(isGatewayFailure(res(500))).toBe(false);
    expect(isGatewayFailure(res(400))).toBe(false);
    expect(isGatewayFailure(res(200))).toBe(false);
  });
});

describe("auth proxy failures", () => {
  it("treats opaque redirects, 3xx responses, and 401 as expired auth", () => {
    const opaqueRedirect = { type: "opaqueredirect", status: 0, ok: false, headers: new Headers() } as Response;
    expect(isAuthFailure(opaqueRedirect)).toBe(true);
    expect(isAuthFailure(new Response(null, { status: 302 }))).toBe(true);
    expect(isAuthFailure(new Response(null, { status: 401 }))).toBe(true);
    expect(isAuthFailure(new Response("{}", { status: 200 }))).toBe(false);
    expect(isAuthFailure(new Response("err", { status: 500 }))).toBe(false);
    expect(isAuthFailure(new Response("bad gateway", { status: 502 }))).toBe(false);
  });

  it("keeps AuthRequiredError classified as a network error so offline queue stays safe", () => {
    expect(isNetworkError(new AuthRequiredError())).toBe(true);
  });

  it("sends redirect: manual and throws AuthRequiredError on an opaque redirect", async () => {
    const fetchMock = vi.fn(async () => ({ type: "opaqueredirect", status: 0, ok: false, headers: new Headers() }) as Response);
    vi.stubGlobal("fetch", fetchMock);
    await expect(api.categories()).rejects.toBeInstanceOf(AuthRequiredError);
    expect(fetchMock).toHaveBeenCalledWith("/api/categories", expect.objectContaining({ cache: "no-store", redirect: "manual" }));
  });

  it("builds a reauth URL that preserves path, query params, and hash", () => {
    expect(reauthUrl("https://budget.example.com/")).toBe("https://budget.example.com/?reauth=1");
    expect(reauthUrl("https://budget.example.com/?action=add-expense#top")).toBe("https://budget.example.com/?action=add-expense&reauth=1#top");
  });
});

describe("service worker auth handling", () => {
  function loadSw(options: {
    cached?: Response;
    cacheEntries?: Record<string, Response>;
    networkResponse?: Response;
    fetchImpl?: (input: unknown) => Promise<Response>;
  }) {
    const listeners = new Map<string, (e: unknown) => void>();
    const posted: unknown[] = [];
    const puts: [string, Response][] = [];
    const store = new Map<string, Response>(Object.entries(options.cacheEntries ?? {}));
    if (options.cached) store.set("/", options.cached);
    const keyOf = (k: unknown) => (typeof k === "string" ? k : new URL((k as { url: string }).url).pathname);
    const cache = {
      match: vi.fn(async (k: unknown) => store.get(keyOf(k))),
      put: vi.fn(async (k: unknown, v: Response) => {
        const key = keyOf(k);
        store.set(key, v);
        puts.push([key, v]);
      }),
      add: vi.fn(async () => {}),
      addAll: vi.fn(async () => {}),
    };
    const swSelf = {
      addEventListener: (type: string, fn: (e: unknown) => void) => listeners.set(type, fn),
      skipWaiting: vi.fn(),
      clients: {
        claim: vi.fn(),
        matchAll: vi.fn(async () => [{ postMessage: (m: unknown) => posted.push(m) }]),
      },
      registration: { showNotification: vi.fn() },
    };
    const run = new Function("self", "location", "caches", "fetch", swCode);
    run(
      swSelf,
      { origin: "https://budget.example.com" },
      { open: vi.fn(async () => cache), keys: vi.fn(async () => []), delete: vi.fn(async () => true) },
      vi.fn(options.fetchImpl ?? (async () => options.networkResponse!)),
    );
    return {
      installListener: listeners.get("install")!,
      fetchListener: listeners.get("fetch")!,
      skipWaiting: swSelf.skipWaiting,
      posted,
      puts,
      store,
    };
  }

  it("does not intercept Cloudflare Access /cdn-cgi/ paths or ?reauth navigations", () => {
    const { fetchListener } = loadSw({});
    for (const url of ["https://budget.example.com/cdn-cgi/access/authorized?nonce=1", "https://budget.example.com/?reauth=1"]) {
      const respondWith = vi.fn();
      fetchListener({ request: { url, method: "GET", mode: "navigate" }, respondWith, waitUntil: vi.fn() });
      expect(respondWith).not.toHaveBeenCalled();
    }
  });

  it("notifies open clients and avoids caching when a background navigation hits an auth redirect", async () => {
    const cached = new Response("<html>cached</html>", { status: 200 });
    const opaqueRedirect = { type: "opaqueredirect", status: 0, ok: false, redirected: false } as Response;
    const { fetchListener, posted, puts } = loadSw({ cached, networkResponse: opaqueRedirect });
    const waited: Promise<unknown>[] = [];
    let responded: Promise<Response> | undefined;
    fetchListener({
      request: { url: "https://budget.example.com/", method: "GET", mode: "navigate" },
      respondWith: (p: Promise<Response>) => {
        responded = p;
      },
      waitUntil: (p: Promise<unknown>) => waited.push(p),
    });
    expect(await responded).toBe(cached);
    await Promise.all(waited);
    expect(posted).toEqual([{ type: "auth-required" }]);
    expect(puts).toHaveLength(0);
  });

  it("pre-caches hashed assets referenced by '/' during install and aborts if an asset cannot be cached", async () => {
    const html = `<html><script type="module" src="/assets/index-abc.js"></script><link rel="stylesheet" href="/assets/index-def.css"></html>`;
    const okResponses: Record<string, Response> = {
      "/": new Response(html, { status: 200, headers: { "content-type": "text/html" } }),
      "/assets/index-abc.js": new Response("console.log(1)", { status: 200, headers: { "content-type": "application/javascript" } }),
      "/assets/index-def.css": new Response("body{}", { status: 200, headers: { "content-type": "text/css" } }),
    };
    const okSw = loadSw({ fetchImpl: async (u) => okResponses[String(u)]! });
    let installDone: Promise<unknown> | undefined;
    okSw.installListener({ waitUntil: (p: Promise<unknown>) => (installDone = p) });
    await installDone;
    expect(okSw.store.has("/")).toBe(true);
    expect(okSw.store.has("/assets/index-abc.js")).toBe(true);
    expect(okSw.store.has("/assets/index-def.css")).toBe(true);
    expect(okSw.skipWaiting).toHaveBeenCalledTimes(1);

    // If an asset fetch fails (e.g. expired auth session), install rejects and leaves the previous SW active.
    const failingSw = loadSw({
      fetchImpl: async (u) => {
        if (String(u) === "/") return new Response(html, { status: 200, headers: { "content-type": "text/html" } });
        throw new TypeError("Failed to fetch");
      },
    });
    let failDone: Promise<unknown> | undefined;
    failingSw.installListener({ waitUntil: (p: Promise<unknown>) => (failDone = p) });
    await expect(failDone).rejects.toThrow();
    expect(failingSw.store.has("/")).toBe(false);
    expect(failingSw.skipWaiting).not.toHaveBeenCalled();
  });

  it("bypasses an incomplete cached shell so navigation can follow an auth redirect instead of deadlocking", async () => {
    const shell = new Response(`<html><script src="/assets/index-missing.js"></script></html>`, {
      status: 200,
      headers: { "content-type": "text/html" },
    });
    const opaqueRedirect = { type: "opaqueredirect", status: 0, ok: false, redirected: false } as Response;
    const { fetchListener } = loadSw({ cached: shell, networkResponse: opaqueRedirect });
    const waited: Promise<unknown>[] = [];
    let responded: Promise<Response> | undefined;
    fetchListener({
      request: { url: "https://budget.example.com/", method: "GET", mode: "navigate" },
      respondWith: (p: Promise<Response>) => {
        responded = p;
      },
      waitUntil: (p: Promise<unknown>) => waited.push(p),
    });
    expect(await responded).toBe(opaqueRedirect);
    await Promise.all(waited);
  });

  it("does not overwrite '/' during revalidation if caching its hashed assets fails", async () => {
    const oldShell = new Response(`<html><script src="/assets/index-old.js"></script></html>`, { status: 200 });
    const oldJs = new Response("old", { status: 200, headers: { "content-type": "application/javascript" } });
    const newShell = new Response(`<html><script src="/assets/index-new.js"></script></html>`, { status: 200 });
    const { fetchListener, puts, store } = loadSw({
      cacheEntries: { "/": oldShell, "/assets/index-old.js": oldJs },
      fetchImpl: async (input) => {
        if (typeof input === "string" && input === "/assets/index-new.js") throw new TypeError("Failed to fetch");
        return newShell;
      },
    });
    const waited: Promise<unknown>[] = [];
    let responded: Promise<Response> | undefined;
    fetchListener({
      request: { url: "https://budget.example.com/", method: "GET", mode: "navigate" },
      respondWith: (p: Promise<Response>) => {
        responded = p;
      },
      waitUntil: (p: Promise<unknown>) => waited.push(p),
    });
    expect(await responded).toBe(oldShell);
    await Promise.all(waited);
    expect(puts).toHaveLength(0);
    expect(store.get("/")).toBe(oldShell);
  });

  it("never falls back to cached '/' when a hashed asset request fails", async () => {
    const shell = new Response("<html><div class='titlebar'>מעקב תקציב</div></html>", {
      status: 200,
      headers: { "content-type": "text/html" },
    });
    const { fetchListener } = loadSw({
      cached: shell,
      fetchImpl: async () => {
        throw new TypeError("CORS redirect failure");
      },
    });
    let responded: Promise<Response> | undefined;
    fetchListener({
      request: { url: "https://budget.example.com/assets/index-abc.js", method: "GET", mode: "cors" },
      respondWith: (p: Promise<Response>) => {
        responded = p;
      },
      waitUntil: vi.fn(),
    });
    const res = await responded;
    expect(res).not.toBe(shell);
    expect(res?.type).toBe("error");
  });
});
