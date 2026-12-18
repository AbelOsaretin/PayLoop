import { NextResponse } from "next/server";
import { FeedbackIpRateLimiter } from "@/lib/rate-limiter";
import {
  FederationError,
  isFederationAddress,
  resolveFederationAddress,
  type FederationErrorCode,
} from "@/lib/federation";

// Resolves SEP-2 federation addresses server-side, so the browser's CSP
// connect-src does not have to allow every domain a client might use.

const limiter = new FeedbackIpRateLimiter({ maxPerMinute: 20 });

const STATUS: Record<FederationErrorCode, number> = {
  INVALID_ADDRESS: 400,
  NOT_FOUND: 404,
  TIMEOUT: 504,
  NETWORK: 502,
  NO_FEDERATION_SERVER: 502,
  INSECURE_SERVER: 502,
  MALFORMED_RESPONSE: 502,
};

export async function GET(req: Request) {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    req.headers.get("x-real-ip") ||
    "unknown";
  const retryAfter = limiter.check(ip);
  if (retryAfter !== null) {
    return NextResponse.json(
      { error: "Too many lookups. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(retryAfter) } },
    );
  }

  const q = new URL(req.url).searchParams.get("q") ?? "";
  if (!isFederationAddress(q)) {
    const error = new FederationError("INVALID_ADDRESS");
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: 400 },
    );
  }

  try {
    const record = await resolveFederationAddress(q);
    return NextResponse.json(record, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    const error =
      e instanceof FederationError ? e : new FederationError("NETWORK");
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: STATUS[error.code] },
    );
  }
}
