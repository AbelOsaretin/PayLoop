// Pure URL helpers for the statement's on-chain verification link/QR. Kept
// free of React and config so they can be unit tested with plain `node --test`
// (see lib/__tests__/statement-verify.test.mjs).

/** Path of the short, read-only statement view. */
export const VERIFY_PATH = "/s/";

/**
 * Short link to the freelancer's read-only paid-invoice list. The address is
 * the only variable part, so the URL stays short enough to type and to encode
 * in a small QR code on the printed statement.
 */
export function buildVerifyUrl(origin: string, address: string): string {
  const base = origin.replace(/\/+$/, "");
  return `${base}${VERIFY_PATH}${address}`;
}

/** Same link, with the statement range attached for a direct filtered view. */
export function buildVerifyUrlWithRange(
  origin: string,
  address: string,
  from: string,
  to: string,
): string {
  const url = new URL(buildVerifyUrl(origin, address));
  url.searchParams.set("from", from);
  url.searchParams.set("to", to);
  return url.toString();
}

export type VerifyQuery = {
  address: string;
  from: string | null;
  to: string | null;
};

/**
 * Reads `/statement?addr=…&from=…&to=…` (and the short `/s/…` redirect's
 * query) into the pieces the read-only view needs. Returns null when there is
 * no usable address.
 */
export function parseVerifyQuery(search: string): VerifyQuery | null {
  const params = new URLSearchParams(
    search.startsWith("?") ? search.slice(1) : search,
  );
  const address = params.get("addr") ?? "";
  if (!address) return null;
  return {
    address,
    from: params.get("from"),
    to: params.get("to"),
  };
}

/** `from`/`to` pair from the query, defaulting to the current year to date. */
export function rangeFromQuery(
  query: Pick<VerifyQuery, "from" | "to">,
  today: string,
): { from: string; to: string } {
  return {
    from: query.from || `${today.slice(0, 4)}-01-01`,
    to: query.to || today,
  };
}
