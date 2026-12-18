// Pluggable exchange-rate provider with caching, multi-source fallback, and
// staleness tracking. Uses public keyless endpoints so no API keys are ever
// shipped to the browser bundle.

import { NGN_PER_USDC } from "./config";

export type RateQuote = {
  /** Normalized base currency code (e.g. "USD" or "USDC"). */
  base: string;
  /** Normalized quote currency code (e.g. "NGN"). */
  quote: string;
  /** Conversion rate: 1 base = `rate` quote. */
  rate: number;
  /** Name of the provider that supplied this rate. */
  source: string;
  /** Epoch milliseconds when the rate was fetched from the upstream source. */
  fetchedAt: number;
  /** True when the quote is older than the freshness TTL or came from a static fallback. */
  stale: boolean;
};

export interface RateProvider {
  readonly name: string;
  getRate(base: string, quote: string): Promise<RateQuote>;
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type ProviderHttpOptions = {
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  now?: () => number;
};

const DEFAULT_TIMEOUT_MS = 6_000;
const DEFAULT_TTL_MS = 5 * 60 * 1000; // 5 minutes
const DEFAULT_STORAGE_PREFIX = "payloop.fx.";

// Map USD-pegged stablecoins to USD for fiat FX APIs that don't list stablecoins.
function normalizeFiatBase(code: string): string {
  const upper = code.trim().toUpperCase();
  if (upper === "USDC" || upper === "USDT" || upper === "PYUSD") return "USD";
  if (upper === "EURC") return "EUR";
  return upper;
}

function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

async function fetchJsonWithTimeout(
  url: string,
  fetchImpl: FetchLike,
  timeoutMs: number,
): Promise<unknown> {
  const controller =
    typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller?.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return await res.json();
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/**
 * Primary keyless provider backed by ExchangeRate-API's open access endpoint
 * (https://open.er-api.com/v6/latest/{BASE}). Requires no API key.
 */
export class OpenErApiRateProvider implements RateProvider {
  readonly name = "open-er-api";
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly now: () => number;

  constructor(options: ProviderHttpOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.now = options.now ?? (() => Date.now());
  }

  async getRate(base: string, quote: string): Promise<RateQuote> {
    const reqBase = normalizeCode(base);
    const reqQuote = normalizeCode(quote);
    const apiBase = normalizeFiatBase(reqBase);
    const url = `https://open.er-api.com/v6/latest/${encodeURIComponent(apiBase)}`;

    const payload = (await fetchJsonWithTimeout(
      url,
      this.fetchImpl,
      this.timeoutMs,
    )) as { result?: string; rates?: Record<string, unknown> };

    if (payload?.result && payload.result !== "success") {
      throw new Error(`open-er-api returned result "${payload.result}"`);
    }
    const rawRate = payload?.rates?.[reqQuote];
    const rate = typeof rawRate === "number" ? rawRate : Number(rawRate);
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new Error(`open-er-api missing valid rate for ${reqBase}/${reqQuote}`);
    }

    return {
      base: reqBase,
      quote: reqQuote,
      rate,
      source: this.name,
      fetchedAt: this.now(),
      stale: false,
    };
  }
}

/**
 * Secondary keyless provider backed by the community-maintained jsDelivr
 * currency-api CDN. Requires no API key and supports both fiat and USDC.
 */
export class JsDelivrCurrencyRateProvider implements RateProvider {
  readonly name = "jsdelivr-currency-api";
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly now: () => number;

  constructor(options: ProviderHttpOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.now = options.now ?? (() => Date.now());
  }

  async getRate(base: string, quote: string): Promise<RateQuote> {
    const reqBase = normalizeCode(base);
    const reqQuote = normalizeCode(quote);
    const apiBase = normalizeFiatBase(reqBase).toLowerCase();
    const apiQuote = reqQuote.toLowerCase();
    const url = `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/${encodeURIComponent(apiBase)}.json`;

    const payload = (await fetchJsonWithTimeout(
      url,
      this.fetchImpl,
      this.timeoutMs,
    )) as Record<string, Record<string, unknown> | undefined>;

    const table = payload?.[apiBase];
    const rawRate = table?.[apiQuote];
    const rate = typeof rawRate === "number" ? rawRate : Number(rawRate);
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new Error(
        `jsdelivr-currency-api missing valid rate for ${reqBase}/${reqQuote}`,
      );
    }

    return {
      base: reqBase,
      quote: reqQuote,
      rate,
      source: this.name,
      fetchedAt: this.now(),
      stale: false,
    };
  }
}

export type CachedFallbackOptions = {
  /** Freshness window in milliseconds (default: 5 minutes). */
  ttlMs?: number;
  /** Optional Web Storage (defaults to window.sessionStorage when available). */
  storage?: StorageLike | null;
  /** Storage key prefix (default: "payloop.fx."). */
  storagePrefix?: string;
  /** Clock function for deterministic testing. */
  now?: () => number;
  /**
   * Optional last-resort static rates keyed by "BASE:QUOTE" (e.g. "USDC:NGN").
   * Returned with `stale: true` only if all live providers fail and no cached
   * value exists.
   */
  staticFallbacks?: Record<string, number>;
};

function defaultSessionStorage(): StorageLike | null {
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // Storage may be disabled in private/sandboxed browsing contexts.
  }
  return null;
}

/**
 * Orchestrates multiple `RateProvider` instances with:
 *   1. In-memory + sessionStorage cache (respecting `ttlMs`)
 *   2. Ordered fallback across providers when an upstream source fails
 *   3. Stale-while-error fallback: serves expired cached rate (with `stale: true`)
 *      or a configured static fallback (with `stale: true`) if all live providers fail.
 */
export class CachedFallbackRateProvider implements RateProvider {
  readonly name = "cached-fallback";
  private readonly providers: readonly RateProvider[];
  private readonly ttlMs: number;
  private readonly storage: StorageLike | null;
  private readonly storagePrefix: string;
  private readonly now: () => number;
  private readonly staticFallbacks: Record<string, number>;
  private readonly memoryCache = new Map<string, RateQuote>();

  constructor(
    providers: readonly RateProvider[],
    options: CachedFallbackOptions = {},
  ) {
    this.providers = providers;
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.storage =
      options.storage === undefined ? defaultSessionStorage() : options.storage;
    this.storagePrefix = options.storagePrefix ?? DEFAULT_STORAGE_PREFIX;
    this.now = options.now ?? (() => Date.now());
    this.staticFallbacks = options.staticFallbacks ?? {};
  }

  private cacheKey(base: string, quote: string): string {
    return `${normalizeCode(base)}:${normalizeCode(quote)}`;
  }

  private readCache(key: string): RateQuote | null {
    const inMem = this.memoryCache.get(key);
    if (inMem) return inMem;

    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(`${this.storagePrefix}${key}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<RateQuote>;
      if (
        typeof parsed.rate === "number" &&
        Number.isFinite(parsed.rate) &&
        parsed.rate > 0 &&
        typeof parsed.fetchedAt === "number" &&
        typeof parsed.source === "string" &&
        typeof parsed.base === "string" &&
        typeof parsed.quote === "string"
      ) {
        const entry: RateQuote = {
          base: parsed.base,
          quote: parsed.quote,
          rate: parsed.rate,
          source: parsed.source,
          fetchedAt: parsed.fetchedAt,
          stale: false,
        };
        this.memoryCache.set(key, entry);
        return entry;
      }
    } catch {
      // Ignore corrupt or blocked storage entries.
    }
    return null;
  }

  private writeCache(key: string, quote: RateQuote): void {
    const entry: RateQuote = { ...quote, stale: false };
    this.memoryCache.set(key, entry);
    if (!this.storage) return;
    try {
      this.storage.setItem(`${this.storagePrefix}${key}`, JSON.stringify(entry));
    } catch {
      // Ignore quota / security errors.
    }
  }

  clearCache(): void {
    this.memoryCache.clear();
  }

  async getRate(base: string, quote: string): Promise<RateQuote> {
    const reqBase = normalizeCode(base);
    const reqQuote = normalizeCode(quote);
    const key = this.cacheKey(reqBase, reqQuote);
    const currentTime = this.now();

    const cached = this.readCache(key);
    if (cached && currentTime - cached.fetchedAt < this.ttlMs) {
      return { ...cached, stale: false };
    }

    const errors: unknown[] = [];
    for (const provider of this.providers) {
      try {
        const fresh = await provider.getRate(reqBase, reqQuote);
        if (Number.isFinite(fresh.rate) && fresh.rate > 0) {
          const normalized: RateQuote = {
            ...fresh,
            base: reqBase,
            quote: reqQuote,
            stale: false,
          };
          this.writeCache(key, normalized);
          return normalized;
        }
      } catch (err) {
        errors.push(err);
      }
    }

    // All live providers failed — return expired cache marked stale if available.
    if (cached) {
      return { ...cached, stale: true };
    }

    // Last resort: static fallback rate, explicitly flagged as stale.
    const staticRate = this.staticFallbacks[key];
    if (typeof staticRate === "number" && Number.isFinite(staticRate) && staticRate > 0) {
      return {
        base: reqBase,
        quote: reqQuote,
        rate: staticRate,
        source: "fallback-reference",
        fetchedAt: 0,
        stale: true,
      };
    }

    const lastError = errors[errors.length - 1];
    throw lastError instanceof Error
      ? lastError
      : new Error(`Unable to fetch exchange rate for ${reqBase}/${reqQuote}`);
  }
}

export function createDefaultRateProvider(
  options: ProviderHttpOptions & CachedFallbackOptions = {},
): CachedFallbackRateProvider {
  return new CachedFallbackRateProvider(
    [
      new OpenErApiRateProvider(options),
      new JsDelivrCurrencyRateProvider(options),
    ],
    {
      ttlMs: options.ttlMs ?? DEFAULT_TTL_MS,
      storage: options.storage,
      storagePrefix: options.storagePrefix,
      now: options.now,
      staticFallbacks: {
        "USDC:NGN": NGN_PER_USDC,
        "USD:NGN": NGN_PER_USDC,
        ...options.staticFallbacks,
      },
    },
  );
}

let defaultProvider: CachedFallbackRateProvider | null = null;

/** Convenience helper for fetching a cached, fallback-resilient exchange rate. */
export function getExchangeRate(base: string, quote: string): Promise<RateQuote> {
  if (!defaultProvider) {
    defaultProvider = createDefaultRateProvider();
  }
  return defaultProvider.getRate(base, quote);
}
