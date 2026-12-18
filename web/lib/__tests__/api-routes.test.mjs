import test from "node:test";
import assert from "node:assert/strict";
import { Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import { POST as faucetPost } from "../../app/api/faucet/route.ts";
import { POST as feedbackPost } from "../../app/api/feedback/route.ts";
import { GET as healthGet } from "../../app/api/health/route.ts";

const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
const MOCK_RPC_URL = "https://rpc.mock.local";
const MOCK_HORIZON_URL = "https://horizon.mock.local";
const MOCK_WEBHOOK_URL = "https://hooks.mock.local/secret-webhook-token-xyz";
const MOCK_SENTRY_DSN = "https://secret-sentry-key@sentry.mock.local/42";
const MOCK_TOKEN_ID = StrKey.encodeContract(Buffer.alloc(32, 7));
const MOCK_ISSUER = Keypair.random();
const MOCK_ISSUER_SECRET = MOCK_ISSUER.secret();
const MOCK_RECIPIENT = Keypair.random().publicKey();

const SENSITIVE_SECRETS = [
  MOCK_ISSUER_SECRET,
  MOCK_WEBHOOK_URL,
  "secret-webhook-token-xyz",
  MOCK_SENTRY_DSN,
  "secret-sentry-key",
];

function assertNoSecretsLeaked(responseText, headers) {
  for (const secret of SENSITIVE_SECRETS) {
    assert.equal(
      responseText.includes(secret),
      false,
      `Response body leaked secret material: ${secret.slice(0, 6)}...`
    );
    for (const [k, v] of headers.entries()) {
      assert.equal(
        v.includes(secret),
        false,
        `Response header "${k}" leaked secret material`
      );
    }
  }
}

function makeAccountEntryXdr(keypair) {
  return xdr.LedgerEntryData.account(
    new xdr.AccountEntry({
      accountId: keypair.xdrPublicKey(),
      balance: xdr.Int64.fromString("10000000000"),
      seqNum: xdr.SequenceNumber.fromString("100"),
      numSubEntries: 0,
      inflationDest: null,
      flags: 0,
      homeDomain: "",
      thresholds: Buffer.from([1, 0, 0, 0]),
      signers: [],
      ext: new xdr.AccountEntryExt(0),
    })
  ).toXDR("base64");
}

function makeSorobanTxDataXdr() {
  return new xdr.SorobanTransactionData({
    ext: new xdr.ExtensionPoint(0),
    resources: new xdr.SorobanResources({
      footprint: new xdr.LedgerFootprint({ readOnly: [], readWrite: [] }),
      instructions: 0,
      diskReadBytes: 0,
      writeBytes: 0,
    }),
    resourceFee: xdr.Int64.fromString("100"),
  }).toXDR("base64");
}

function withMockEnvAndFetch(envOverrides, fetchHandler) {
  const originalFetch = globalThis.fetch;
  const savedEnv = new Map();

  for (const [key, val] of Object.entries(envOverrides)) {
    savedEnv.set(key, process.env[key]);
    if (val === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = val;
    }
  }

  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    return fetchHandler(url, init);
  };

  return () => {
    globalThis.fetch = originalFetch;
    for (const [key, val] of savedEnv.entries()) {
      if (val === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = val;
      }
    }
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// ── /api/health ─────────────────────────────────────────────────────────────

test("GET /api/health returns 200 with Cache-Control: no-store when RPC and Horizon are healthy", async () => {
  const restore = withMockEnvAndFetch(
    {
      NEXT_PUBLIC_RPC_URL: MOCK_RPC_URL,
      NEXT_PUBLIC_HORIZON_URL: MOCK_HORIZON_URL,
      USDC_ISSUER_SECRET: MOCK_ISSUER_SECRET,
      FEEDBACK_WEBHOOK_URL: MOCK_WEBHOOK_URL,
      SENTRY_DSN: MOCK_SENTRY_DSN,
    },
    async (url) => {
      if (url === MOCK_RPC_URL) {
        return jsonResponse({
          jsonrpc: "2.0",
          id: 1,
          result: { status: "healthy" },
        });
      }
      if (url === MOCK_HORIZON_URL) {
        return jsonResponse({ horizon_version: "2.30.0" });
      }
      throw new Error(`Unexpected network request: ${url}`);
    }
  );

  try {
    const res = await healthGet();
    const text = await res.text();
    const data = JSON.parse(text);

    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(data.status, "ok");
    assert.deepEqual(data.checks, { rpc: "ok", horizon: "ok" });
    assertNoSecretsLeaked(text, res.headers);
  } finally {
    restore();
  }
});

test("GET /api/health returns 503 when Horizon or RPC is degraded", async () => {
  const restore = withMockEnvAndFetch(
    {
      NEXT_PUBLIC_RPC_URL: MOCK_RPC_URL,
      NEXT_PUBLIC_HORIZON_URL: MOCK_HORIZON_URL,
      USDC_ISSUER_SECRET: MOCK_ISSUER_SECRET,
      FEEDBACK_WEBHOOK_URL: MOCK_WEBHOOK_URL,
      SENTRY_DSN: MOCK_SENTRY_DSN,
    },
    async (url) => {
      if (url === MOCK_RPC_URL) {
        return jsonResponse({
          jsonrpc: "2.0",
          id: 1,
          result: { status: "healthy" },
        });
      }
      if (url === MOCK_HORIZON_URL) {
        return new Response("upstream failure", { status: 503 });
      }
      throw new Error(`Unexpected network request: ${url}`);
    }
  );

  try {
    const res = await healthGet();
    const text = await res.text();
    const data = JSON.parse(text);

    assert.equal(res.status, 503);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(data.status, "degraded");
    assert.deepEqual(data.checks, { rpc: "ok", horizon: "error" });
    assertNoSecretsLeaked(text, res.headers);
  } finally {
    restore();
  }
});

// ── /api/feedback ───────────────────────────────────────────────────────────

test("POST /api/feedback returns 415 when Content-Type is not application/json", async () => {
  const req = new Request("http://localhost/api/feedback", {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: "rating=5",
  });

  const res = await feedbackPost(req);
  const text = await res.text();
  assert.equal(res.status, 415);
  assertNoSecretsLeaked(text, res.headers);
});

test("POST /api/feedback returns 400 on invalid JSON or missing rating and message", async () => {
  const badJsonReq = new Request("http://localhost/api/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{not-json",
  });
  const badJsonRes = await feedbackPost(badJsonReq);
  assert.equal(badJsonRes.status, 400);

  const emptyReq = new Request("http://localhost/api/feedback", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rating: 99, message: "   " }),
  });
  const emptyRes = await feedbackPost(emptyReq);
  assert.equal(emptyRes.status, 400);
});

test("POST /api/feedback returns 200 and forwards payload to mocked webhook without leaking secrets", async () => {
  const calls = [];
  const restore = withMockEnvAndFetch(
    {
      FEEDBACK_WEBHOOK_URL: MOCK_WEBHOOK_URL,
      SENTRY_DSN: MOCK_SENTRY_DSN,
    },
    async (url, init) => {
      calls.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
      return jsonResponse({ ok: true });
    }
  );

  try {
    const req = new Request("http://localhost/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rating: 5,
        message: "Smooth payment flow",
        role: "client",
        address: MOCK_RECIPIENT,
      }),
    });

    const res = await feedbackPost(req);
    const text = await res.text();
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(text), { ok: true });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, MOCK_WEBHOOK_URL);
    assert.equal(calls[0].body.rating, 5);
    assert.equal(calls[0].body.message, "Smooth payment flow");
    assertNoSecretsLeaked(text, res.headers);
  } finally {
    restore();
  }
});

test("POST /api/feedback still returns 200 when mocked webhook sink throws and never leaks webhook URL", async () => {
  const restore = withMockEnvAndFetch(
    {
      FEEDBACK_WEBHOOK_URL: MOCK_WEBHOOK_URL,
      SENTRY_DSN: MOCK_SENTRY_DSN,
    },
    async () => {
      throw new Error(`Webhook failed: ${MOCK_WEBHOOK_URL}`);
    }
  );

  try {
    const req = new Request("http://localhost/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rating: 4, message: "Works offline" }),
    });

    const res = await feedbackPost(req);
    const text = await res.text();
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(text), { ok: true });
    assertNoSecretsLeaked(text, res.headers);
  } finally {
    restore();
  }
});

// ── /api/faucet ─────────────────────────────────────────────────────────────

test("POST /api/faucet returns 503 when server secrets/token config are missing", async () => {
  const restore = withMockEnvAndFetch(
    {
      USDC_ISSUER_SECRET: undefined,
      NEXT_PUBLIC_TOKEN_ID: undefined,
      NEXT_PUBLIC_NETWORK_PASSPHRASE: TESTNET_PASSPHRASE,
    },
    async (url) => {
      throw new Error(`Should not call network: ${url}`);
    }
  );

  try {
    const req = new Request("http://localhost/api/faucet", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: MOCK_RECIPIENT }),
    });
    const res = await faucetPost(req);
    const text = await res.text();
    assert.equal(res.status, 503);
    assertNoSecretsLeaked(text, res.headers);
  } finally {
    restore();
  }
});

test("POST /api/faucet returns 503 when configured for non-testnet passphrase", async () => {
  const restore = withMockEnvAndFetch(
    {
      USDC_ISSUER_SECRET: MOCK_ISSUER_SECRET,
      NEXT_PUBLIC_TOKEN_ID: MOCK_TOKEN_ID,
      NEXT_PUBLIC_NETWORK_PASSPHRASE: "Public Global Stellar Network ; September 2015",
    },
    async (url) => {
      throw new Error(`Should not call network: ${url}`);
    }
  );

  try {
    const req = new Request("http://localhost/api/faucet", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: MOCK_RECIPIENT }),
    });
    const res = await faucetPost(req);
    const text = await res.text();
    assert.equal(res.status, 503);
    assertNoSecretsLeaked(text, res.headers);
  } finally {
    restore();
  }
});

test("POST /api/faucet returns 415 when Content-Type is not application/json", async () => {
  const restore = withMockEnvAndFetch(
    {
      USDC_ISSUER_SECRET: MOCK_ISSUER_SECRET,
      NEXT_PUBLIC_TOKEN_ID: MOCK_TOKEN_ID,
      NEXT_PUBLIC_NETWORK_PASSPHRASE: TESTNET_PASSPHRASE,
    },
    async (url) => {
      throw new Error(`Should not call network: ${url}`);
    }
  );

  try {
    const req = new Request("http://localhost/api/faucet", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: MOCK_RECIPIENT,
    });
    const res = await faucetPost(req);
    const text = await res.text();
    assert.equal(res.status, 415);
    assertNoSecretsLeaked(text, res.headers);
  } finally {
    restore();
  }
});

test("POST /api/faucet returns 400 for malformed wallet address", async () => {
  const restore = withMockEnvAndFetch(
    {
      USDC_ISSUER_SECRET: MOCK_ISSUER_SECRET,
      NEXT_PUBLIC_TOKEN_ID: MOCK_TOKEN_ID,
      NEXT_PUBLIC_NETWORK_PASSPHRASE: TESTNET_PASSPHRASE,
    },
    async (url) => {
      throw new Error(`Should not call network: ${url}`);
    }
  );

  try {
    const req = new Request("http://localhost/api/faucet", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address: "NOT_A_STELLAR_ADDRESS" }),
    });
    const res = await faucetPost(req);
    const text = await res.text();
    assert.equal(res.status, 400);
    assertNoSecretsLeaked(text, res.headers);
  } finally {
    restore();
  }
});

test("POST /api/faucet returns 200 with mocked RPC and 429 with Retry-After on immediate repeat", async () => {
  const mockHash = "f00dbabe1234567890";
  const accountXdr = makeAccountEntryXdr(MOCK_ISSUER);
  const txDataXdr = makeSorobanTxDataXdr();
  const recipient = Keypair.random().publicKey();

  const restore = withMockEnvAndFetch(
    {
      USDC_ISSUER_SECRET: MOCK_ISSUER_SECRET,
      NEXT_PUBLIC_TOKEN_ID: MOCK_TOKEN_ID,
      NEXT_PUBLIC_RPC_URL: MOCK_RPC_URL,
      NEXT_PUBLIC_NETWORK_PASSPHRASE: TESTNET_PASSPHRASE,
    },
    async (url, init) => {
      assert.equal(url, MOCK_RPC_URL);
      const rpcReq = JSON.parse(String(init?.body ?? "{}"));
      switch (rpcReq.method) {
        case "getLedgerEntries":
          return jsonResponse({
            jsonrpc: "2.0",
            id: rpcReq.id,
            result: {
              entries: [
                {
                  key: rpcReq.params.keys[0],
                  xdr: accountXdr,
                  lastModifiedLedgerSeq: 100,
                },
              ],
              latestLedger: 100,
            },
          });
        case "simulateTransaction":
          return jsonResponse({
            jsonrpc: "2.0",
            id: rpcReq.id,
            result: {
              transactionData: txDataXdr,
              minResourceFee: "100",
              events: [],
              results: [
                {
                  auth: [],
                  xdr: xdr.ScVal.scvVoid().toXDR("base64"),
                },
              ],
              latestLedger: 100,
            },
          });
        case "sendTransaction":
          return jsonResponse({
            jsonrpc: "2.0",
            id: rpcReq.id,
            result: {
              status: "PENDING",
              hash: mockHash,
              latestLedger: 100,
              latestLedgerCloseTime: "1700000000",
            },
          });
        case "getTransaction":
          return jsonResponse({
            jsonrpc: "2.0",
            id: rpcReq.id,
            result: {
              status: "SUCCESS",
              latestLedger: 101,
              latestLedgerCloseTime: "1700000005",
              oldestLedger: 1,
              oldestLedgerCloseTime: "1600000000",
            },
          });
        default:
          throw new Error(`Unexpected RPC method: ${rpcReq.method}`);
      }
    }
  );

  try {
    // First call succeeds (200)
    const firstReq = new Request("http://localhost/api/faucet", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "203.0.113.10",
      },
      body: JSON.stringify({ address: recipient }),
    });
    const firstRes = await faucetPost(firstReq);
    const firstText = await firstRes.text();
    assert.equal(firstRes.status, 200);
    assert.deepEqual(JSON.parse(firstText), { ok: true, hash: mockHash });
    assertNoSecretsLeaked(firstText, firstRes.headers);

    // Immediate second call for the same wallet is rate-limited (429 + Retry-After)
    const secondReq = new Request("http://localhost/api/faucet", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "203.0.113.10",
      },
      body: JSON.stringify({ address: recipient }),
    });
    const secondRes = await faucetPost(secondReq);
    const secondText = await secondRes.text();
    assert.equal(secondRes.status, 429);
    assert.ok(Number(secondRes.headers.get("retry-after")) > 0);
    assertNoSecretsLeaked(secondText, secondRes.headers);
  } finally {
    restore();
  }
});

test("POST /api/faucet never leaks issuer secret when RPC or keypair parsing throws", async () => {
  const recipient = Keypair.random().publicKey();
  const restore = withMockEnvAndFetch(
    {
      USDC_ISSUER_SECRET: MOCK_ISSUER_SECRET,
      NEXT_PUBLIC_TOKEN_ID: MOCK_TOKEN_ID,
      NEXT_PUBLIC_RPC_URL: MOCK_RPC_URL,
      NEXT_PUBLIC_NETWORK_PASSPHRASE: TESTNET_PASSPHRASE,
    },
    async () => {
      throw new Error(`RPC boom with secret ${MOCK_ISSUER_SECRET}`);
    }
  );

  try {
    const req = new Request("http://localhost/api/faucet", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "203.0.113.99",
      },
      body: JSON.stringify({ address: recipient }),
    });
    const res = await faucetPost(req);
    const text = await res.text();
    assert.equal(res.status, 500);
    assertNoSecretsLeaked(text, res.headers);
  } finally {
    restore();
  }
});
