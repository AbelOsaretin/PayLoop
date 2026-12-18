import { describe, expect, it } from "vitest";
import { isAllowedOrigin } from "./origin";

const env = { production: true, siteUrl: "https://payloop.example" };

function request(headers: Record<string, string>) {
  return new Request("https://internal/api/faucet", {
    method: "POST",
    headers,
  });
}

describe("isAllowedOrigin", () => {
  it("rejects another origin", () => {
    const req = request({
      origin: "https://evil.example",
      host: "payloop.example",
    });
    expect(isAllowedOrigin(req, env)).toBe(false);
  });

  it("rejects a cross-site fetch without an Origin", () => {
    const req = request({ "sec-fetch-site": "cross-site" });
    expect(isAllowedOrigin(req, { ...env, production: false })).toBe(false);
  });

  it("accepts the configured site URL", () => {
    const req = request({ origin: "https://payloop.example" });
    expect(isAllowedOrigin(req, env)).toBe(true);
  });

  it("accepts a preview deployment calling itself", () => {
    const req = request({
      origin: "https://payloop-git-x.vercel.app",
      host: "payloop-git-x.vercel.app",
    });
    expect(isAllowedOrigin(req, env)).toBe(true);
  });

  it("allows curl and localhost only outside production", () => {
    const dev = { ...env, production: false };
    const local = request({ origin: "http://localhost:3001" });
    expect(isAllowedOrigin(request({}), dev)).toBe(true);
    expect(isAllowedOrigin(local, dev)).toBe(true);
    expect(isAllowedOrigin(request({}), env)).toBe(false);
    expect(isAllowedOrigin(local, env)).toBe(false);
  });
});
