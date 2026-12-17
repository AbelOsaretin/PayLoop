import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as faucet } from "../app/api/faucet/route";
import { POST as feedback } from "../app/api/feedback/route";

const routes = [
  { name: "faucet", post: faucet },
  { name: "feedback", post: feedback },
];

function request(body: string, headers: Record<string, string> = {}) {
  return new Request("http://localhost:3000/api/test", {
    method: "POST",
    headers: {
      host: "localhost:3000",
      origin: "http://localhost:3000",
      "content-type": "application/json",
      ...headers,
    },
    body,
  });
}

describe.each(routes)("POST /api/$name", ({ post }) => {
  beforeEach(() => {
    vi.stubEnv("USDC_ISSUER_SECRET", "unused-in-these-tests");
    vi.stubEnv("NEXT_PUBLIC_TOKEN_ID", "unused-in-these-tests");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("returns 415 for a non-JSON content type", async () => {
    const res = await post(request("{}", { "content-type": "text/plain" }));
    expect(res.status).toBe(415);
  });

  it("returns 413 for an oversize body", async () => {
    const res = await post(
      request(JSON.stringify({ message: "x".repeat(9 * 1024) })),
    );
    expect(res.status).toBe(413);
  });

  it("returns 403 for a cross-origin request", async () => {
    const res = await post(
      request("{}", { origin: "https://evil.example" }),
    );
    expect(res.status).toBe(403);
  });
});
