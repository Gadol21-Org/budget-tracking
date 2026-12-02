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
  function loadSw(options: { cached?: Response; networkResponse?: Response }) {
    const listeners = new Map<string, (e: unknown) => void>();
    const posted: unknown[] = [];
    const puts: unknown[] = [];
    const cache = {
      match: vi.fn(async () => options.cached),
      put: vi.fn(async (k: unknown, v: unknown) => puts.push([k, v])),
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
      vi.fn(async () => options.networkResponse),
    );
    return { fetchListener: listeners.get("fetch")!, posted, puts };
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
});
