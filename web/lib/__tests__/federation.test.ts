import { describe, expect, it, vi } from "vitest";
import {
  FederationError,
  isFederationAddress,
  lookupFederationAddress,
  parseFederationServer,
  resolveFederationAddress,
} from "../federation";

const ACCOUNT = "GDZTJBC5MUZLNIISHKJC45WGLSEC3QUYHH7BXBPSNYWOK2YG3SFATUA7";
const TOML =
  'NETWORK_PASSPHRASE="Test SDF Network ; September 2015"\nFEDERATION_SERVER="https://fed.example.com/federation"\n';

function response(body: string, status = 200): Response {
  return new Response(body, { status });
}

function mockFetch(routes: Record<string, () => Response | Promise<Response>>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const key = Object.keys(routes).find((prefix) => url.startsWith(prefix));
    if (!key) throw new Error(`unexpected fetch ${url}`);
    return routes[key]();
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toBeInstanceOf(FederationError);
  await expect(promise).rejects.toMatchObject({ code });
}

describe("isFederationAddress", () => {
  it("accepts name*domain addresses", () => {
    expect(isFederationAddress("alice*example.com")).toBe(true);
    expect(isFederationAddress(" bob@mail.com*pay.example.org ")).toBe(true);
  });

  it("rejects raw keys and malformed input", () => {
    expect(isFederationAddress(ACCOUNT)).toBe(false);
    expect(isFederationAddress("alice*")).toBe(false);
    expect(isFederationAddress("*example.com")).toBe(false);
    expect(isFederationAddress("alice*localhost")).toBe(false);
    expect(isFederationAddress("a*b*example.com")).toBe(false);
  });
});

describe("parseFederationServer", () => {
  it("reads the top-level FEDERATION_SERVER", () => {
    expect(parseFederationServer(TOML)).toBe(
      "https://fed.example.com/federation",
    );
    expect(
      parseFederationServer("FEDERATION_SERVER = 'https://a.b/f' # c"),
    ).toBe("https://a.b/f");
  });

  it("ignores keys inside tables and missing values", () => {
    expect(
      parseFederationServer('[DOCUMENTATION]\nFEDERATION_SERVER="https://x.y"'),
    ).toBeNull();
    expect(parseFederationServer('VERSION="2.0.0"')).toBeNull();
  });
});

describe("resolveFederationAddress", () => {
  it("resolves through stellar.toml over HTTPS", async () => {
    const fetchImpl = mockFetch({
      "https://example.com/.well-known/stellar.toml": () => response(TOML),
      "https://fed.example.com/federation": () =>
        response(
          JSON.stringify({
            stellar_address: "alice*example.com",
            account_id: ACCOUNT,
            memo_type: "id",
            memo: 42,
          }),
        ),
    });

    await expect(
      resolveFederationAddress("alice*Example.com", { fetch: fetchImpl }),
    ).resolves.toEqual({
      stellarAddress: "alice*Example.com",
      accountId: ACCOUNT,
      memoType: "id",
      memo: "42",
    });
    const urls = fetchImpl.mock.calls.map(([url]) => String(url));
    expect(urls[0]).toBe("https://example.com/.well-known/stellar.toml");
    const query = new URL(urls[1]).searchParams;
    expect(query.get("q")).toBe("alice*Example.com");
    expect(query.get("type")).toBe("name");
    expect(urls.every((url) => url.startsWith("https://"))).toBe(true);
  });

  it("rejects invalid input without fetching", async () => {
    const fetchImpl = mockFetch({});
    await expectCode(
      resolveFederationAddress("not-an-address", { fetch: fetchImpl }),
      "INVALID_ADDRESS",
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses a non-HTTPS federation server", async () => {
    const fetchImpl = mockFetch({
      "https://example.com/": () =>
        response('FEDERATION_SERVER="http://fed.example.com/federation"'),
    });
    await expectCode(
      resolveFederationAddress("alice*example.com", { fetch: fetchImpl }),
      "INSECURE_SERVER",
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("reports a missing stellar.toml or FEDERATION_SERVER", async () => {
    await expectCode(
      resolveFederationAddress("alice*example.com", {
        fetch: mockFetch({ "https://example.com/": () => response("", 404) }),
      }),
      "NO_FEDERATION_SERVER",
    );
    await expectCode(
      resolveFederationAddress("alice*example.com", {
        fetch: mockFetch({
          "https://example.com/": () => response('VERSION="2.0.0"'),
        }),
      }),
      "NO_FEDERATION_SERVER",
    );
  });

  it("maps a 404 from the federation server to NOT_FOUND", async () => {
    const fetchImpl = mockFetch({
      "https://example.com/": () => response(TOML),
      "https://fed.example.com/": () => response('{"detail":"not found"}', 404),
    });
    await expectCode(
      resolveFederationAddress("alice*example.com", { fetch: fetchImpl }),
      "NOT_FOUND",
    );
  });

  it.each([
    ["non-JSON body", "<html>oops</html>"],
    ["missing account_id", JSON.stringify({ stellar_address: "a*b.com" })],
    ["invalid account_id", JSON.stringify({ account_id: "GNOTAKEY" })],
    ["null body", "null"],
  ])("rejects a malformed response: %s", async (_, body) => {
    const fetchImpl = mockFetch({
      "https://example.com/": () => response(TOML),
      "https://fed.example.com/": () => response(body),
    });
    await expectCode(
      resolveFederationAddress("alice*example.com", { fetch: fetchImpl }),
      "MALFORMED_RESPONSE",
    );
  });

  it("times out a slow server and aborts the request", async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      const fetchImpl = vi.fn((_: RequestInfo | URL, init?: RequestInit) => {
        signal = init?.signal ?? undefined;
        return new Promise<Response>(() => {});
      }) as unknown as typeof fetch;
      const pending = resolveFederationAddress("alice*example.com", {
        fetch: fetchImpl,
        timeoutMs: 1_000,
      });
      const assertion = expectCode(pending, "TIMEOUT");
      await vi.advanceTimersByTimeAsync(1_000);
      await assertion;
      expect(signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("wraps transport failures as NETWORK", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    await expectCode(
      resolveFederationAddress("alice*example.com", { fetch: fetchImpl }),
      "NETWORK",
    );
  });
});

describe("lookupFederationAddress", () => {
  it("calls the app route and returns the validated record", async () => {
    const fetchImpl = mockFetch({
      "/api/federation": () =>
        response(
          JSON.stringify({
            stellarAddress: "alice*example.com",
            accountId: ACCOUNT,
          }),
        ),
    });
    await expect(
      lookupFederationAddress("alice*example.com", { fetch: fetchImpl }),
    ).resolves.toEqual({
      stellarAddress: "alice*example.com",
      accountId: ACCOUNT,
    });
    expect(String(fetchImpl.mock.calls[0][0])).toBe(
      "/api/federation?q=alice*example.com",
    );
  });

  it("passes through the route's error code", async () => {
    const fetchImpl = mockFetch({
      "/api/federation": () =>
        response(JSON.stringify({ error: "x", code: "INSECURE_SERVER" }), 502),
    });
    await expectCode(
      lookupFederationAddress("alice*example.com", { fetch: fetchImpl }),
      "INSECURE_SERVER",
    );
  });

  it("does not trust an invalid key from the route", async () => {
    const fetchImpl = mockFetch({
      "/api/federation": () => response(JSON.stringify({ accountId: "GBAD" })),
    });
    await expectCode(
      lookupFederationAddress("alice*example.com", { fetch: fetchImpl }),
      "MALFORMED_RESPONSE",
    );
  });
});
