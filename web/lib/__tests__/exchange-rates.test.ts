import { describe, expect, it, vi } from "vitest";
import {
  CachedFallbackRateProvider,
  JsDelivrCurrencyRateProvider,
  OpenErApiRateProvider,
  createDefaultRateProvider,
  type FetchLike,
  type StorageLike,
} from "../exchange-rates";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function createMemoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (key) => (store.has(key) ? store.get(key)! : null),
    setItem: (key, value) => void store.set(key, value),
    removeItem: (key) => void store.delete(key),
  };
}

describe("exchange-rates providers", () => {
  it("fetches fresh rate from primary provider without sending API keys", async () => {
    const fetchMock = vi.fn<FetchLike>(async (input, init) => {
      const url = String(input);
      expect(url).toBe("https://open.er-api.com/v6/latest/USD");
      expect(url).not.toMatch(/key|token|secret/i);
      expect(JSON.stringify(init?.headers ?? {})).not.toMatch(/authorization|x-api-key/i);
      return jsonResponse({ result: "success", rates: { NGN: 1625.5 } });
    });

    const provider = createDefaultRateProvider({
      fetchImpl: fetchMock,
      storage: null,
      now: () => 1_700_000_000_000,
    });

    const quote = await provider.getRate("USDC", "NGN");
    expect(quote).toEqual({
      base: "USDC",
      quote: "NGN",
      rate: 1625.5,
      source: "open-er-api",
      fetchedAt: 1_700_000_000_000,
      stale: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to secondary provider when the first source fails", async () => {
    const fetchMock = vi.fn<FetchLike>(async (input) => {
      const url = String(input);
      if (url.includes("open.er-api.com")) {
        return jsonResponse({ error: "outage" }, 503);
      }
      if (url.includes("cdn.jsdelivr.net")) {
        return jsonResponse({ usd: { ngn: 1590.25 } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const provider = new CachedFallbackRateProvider(
      [
        new OpenErApiRateProvider({ fetchImpl: fetchMock, now: () => 10_000 }),
        new JsDelivrCurrencyRateProvider({ fetchImpl: fetchMock, now: () => 10_000 }),
      ],
      { storage: null, now: () => 10_000 },
    );

    const quote = await provider.getRate("USDC", "NGN");
    expect(quote.rate).toBe(1590.25);
    expect(quote.source).toBe("jsdelivr-currency-api");
    expect(quote.stale).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("caches rates in memory and sessionStorage within TTL", async () => {
    let clock = 100_000;
    const storage = createMemoryStorage();
    const fetchMock = vi.fn<FetchLike>(async () =>
      jsonResponse({ result: "success", rates: { NGN: 1600 } }),
    );

    const providerA = createDefaultRateProvider({
      fetchImpl: fetchMock,
      storage,
      ttlMs: 60_000,
      now: () => clock,
    });

    const first = await providerA.getRate("USDC", "NGN");
    expect(first.rate).toBe(1600);
    expect(first.stale).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Second call within TTL hits in-memory cache.
    clock += 10_000;
    const second = await providerA.getRate("USDC", "NGN");
    expect(second.rate).toBe(1600);
    expect(second.stale).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // A fresh instance sharing sessionStorage reuses the persisted entry.
    const providerB = createDefaultRateProvider({
      fetchImpl: fetchMock,
      storage,
      ttlMs: 60_000,
      now: () => clock,
    });
    const third = await providerB.getRate("USDC", "NGN");
    expect(third.rate).toBe(1600);
    expect(third.stale).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("flags expired cached rate as stale when all live providers fail", async () => {
    let clock = 100_000;
    let shouldFail = false;
    const fetchMock = vi.fn<FetchLike>(async () => {
      if (shouldFail) {
        throw new Error("network down");
      }
      return jsonResponse({ result: "success", rates: { NGN: 1610 } });
    });

    const provider = createDefaultRateProvider({
      fetchImpl: fetchMock,
      storage: null,
      ttlMs: 30_000,
      now: () => clock,
    });

    const fresh = await provider.getRate("USDC", "NGN");
    expect(fresh.stale).toBe(false);
    expect(fresh.rate).toBe(1610);

    // Advance past TTL and simulate total provider outage.
    clock += 60_000;
    shouldFail = true;

    const stale = await provider.getRate("USDC", "NGN");
    expect(stale.rate).toBe(1610);
    expect(stale.source).toBe("open-er-api");
    expect(stale.stale).toBe(true);
  });

  it("falls back to static reference rate marked stale when cache is empty and all providers fail", async () => {
    const fetchMock = vi.fn<FetchLike>(async () => {
      throw new Error("offline");
    });

    const provider = createDefaultRateProvider({
      fetchImpl: fetchMock,
      storage: null,
      staticFallbacks: { "USDC:NGN": 1560 },
    });

    const fallback = await provider.getRate("USDC", "NGN");
    expect(fallback.rate).toBe(1560);
    expect(fallback.source).toBe("fallback-reference");
    expect(fallback.stale).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
