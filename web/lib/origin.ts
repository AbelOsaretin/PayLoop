// Cross-site protection for state-changing API routes. Browsers set `Origin` and
// `Sec-Fetch-Site` themselves, so another site cannot forge them.
//
// A request is accepted when its Origin is:
//   - the host the request was sent to (covers production and preview URLs), or
//   - the configured site URL (lib/site.ts).
//
// Development exception: outside `NODE_ENV=production`, requests without an
// Origin header (curl, scripts) and requests from localhost are also accepted.

import { siteUrl } from "./site";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export const FORBIDDEN_ORIGIN_MESSAGE = "Cross-origin requests are not allowed.";

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

export function isAllowedOrigin(
  req: Request,
  env: { production: boolean; siteUrl: string } = {
    production: process.env.NODE_ENV === "production",
    siteUrl,
  },
): boolean {
  if (req.headers.get("sec-fetch-site") === "cross-site") return false;

  const header = req.headers.get("origin");
  if (!header) {
    // Some browsers omit Origin but still send Sec-Fetch-Site.
    if (req.headers.get("sec-fetch-site") === "same-origin") return true;
    return !env.production;
  }

  const origin = parse(header);
  if (!origin) return false;
  if (!env.production && LOCAL_HOSTS.has(origin.hostname)) return true;

  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (host && origin.host === host) return true;

  return origin.origin === parse(env.siteUrl)?.origin;
}
