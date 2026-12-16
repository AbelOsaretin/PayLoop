// SEP-2 federation: resolves `name*domain.com` to a Stellar account id through
// the FEDERATION_SERVER published in the domain's stellar.toml. Only HTTPS is
// used, every request has a timeout, and the result is validated before it is
// returned so callers can show it for confirmation.

import { StrKey } from "@stellar/stellar-sdk";

export type FederationErrorCode =
  | "INVALID_ADDRESS"
  | "TIMEOUT"
  | "NETWORK"
  | "NO_FEDERATION_SERVER"
  | "INSECURE_SERVER"
  | "NOT_FOUND"
  | "MALFORMED_RESPONSE";

const MESSAGES: Record<FederationErrorCode, string> = {
  INVALID_ADDRESS: "Enter a federation address like name*example.com.",
  TIMEOUT: "The federation server took too long to respond.",
  NETWORK: "Couldn't reach the federation server.",
  NO_FEDERATION_SERVER: "That domain doesn't publish a federation server.",
  INSECURE_SERVER: "That domain's federation server doesn't use HTTPS.",
  NOT_FOUND: "No Stellar account was found for that address.",
  MALFORMED_RESPONSE: "The federation server sent an invalid response.",
};

export class FederationError extends Error {
  constructor(
    readonly code: FederationErrorCode,
    options?: { cause?: unknown },
  ) {
    super(MESSAGES[code], options);
    this.name = "FederationError";
  }
}

export type FederationRecord = {
  stellarAddress: string;
  accountId: string;
  memoType?: string;
  memo?: string;
};

export type FederationOptions = {
  fetch?: typeof fetch;
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 8_000;
const FEDERATION_ADDRESS =
  /^[^*\s<>]+\*((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})$/i;

export function isFederationAddress(value: string): boolean {
  return FEDERATION_ADDRESS.test(value.trim());
}

async function fetchWithTimeout(
  url: string,
  {
    fetch: fetchImpl = fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  }: FederationOptions,
): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new FederationError("TIMEOUT"));
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      fetchImpl(url, { signal: controller.signal, redirect: "error" }),
      timeout,
    ]);
  } catch (e) {
    if (e instanceof FederationError) throw e;
    throw new FederationError("NETWORK", { cause: e });
  } finally {
    clearTimeout(timer);
  }
}

export function parseFederationServer(toml: string): string | null {
  for (const line of toml.split(/\r?\n/)) {
    const match = line.match(
      /^\s*FEDERATION_SERVER\s*=\s*(?:"([^"]*)"|'([^']*)')\s*(?:#.*)?$/,
    );
    if (match) return (match[1] ?? match[2]).trim() || null;
    if (/^\s*\[/.test(line)) break;
  }
  return null;
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export async function resolveFederationAddress(
  input: string,
  options: FederationOptions = {},
): Promise<FederationRecord> {
  const stellarAddress = input.trim();
  const match = stellarAddress.match(FEDERATION_ADDRESS);
  if (!match) throw new FederationError("INVALID_ADDRESS");
  const domain = match[1].toLowerCase();

  const tomlRes = await fetchWithTimeout(
    `https://${domain}/.well-known/stellar.toml`,
    options,
  );
  if (!tomlRes.ok) throw new FederationError("NO_FEDERATION_SERVER");
  const server = parseFederationServer(await tomlRes.text());
  if (!server) throw new FederationError("NO_FEDERATION_SERVER");
  if (!isHttpsUrl(server)) throw new FederationError("INSECURE_SERVER");

  const url = new URL(server);
  url.searchParams.set("q", stellarAddress);
  url.searchParams.set("type", "name");
  const res = await fetchWithTimeout(url.toString(), options);
  if (res.status === 404) throw new FederationError("NOT_FOUND");
  if (!res.ok) throw new FederationError("MALFORMED_RESPONSE");

  let body: unknown;
  try {
    body = await res.json();
  } catch (e) {
    throw new FederationError("MALFORMED_RESPONSE", { cause: e });
  }
  const record = body as Record<string, unknown> | null;
  const accountId = record?.account_id;
  if (
    typeof accountId !== "string" ||
    !StrKey.isValidEd25519PublicKey(accountId)
  ) {
    throw new FederationError("MALFORMED_RESPONSE");
  }
  return {
    stellarAddress,
    accountId,
    ...(typeof record?.memo_type === "string"
      ? { memoType: record.memo_type }
      : {}),
    ...(record?.memo !== undefined && record?.memo !== null
      ? { memo: String(record.memo) }
      : {}),
  };
}

// Browser entry point: asks this app's /api/federation route, then checks the
// returned key again rather than trusting the response.
export async function lookupFederationAddress(
  input: string,
  options: FederationOptions = {},
): Promise<FederationRecord> {
  const stellarAddress = input.trim();
  if (!isFederationAddress(stellarAddress)) {
    throw new FederationError("INVALID_ADDRESS");
  }
  const res = await fetchWithTimeout(
    `/api/federation?q=${encodeURIComponent(stellarAddress)}`,
    { ...options, timeoutMs: (options.timeoutMs ?? DEFAULT_TIMEOUT_MS) * 2 },
  );
  let body: Record<string, unknown> | null;
  try {
    body = (await res.json()) as Record<string, unknown> | null;
  } catch (e) {
    throw new FederationError("MALFORMED_RESPONSE", { cause: e });
  }
  if (!res.ok) {
    const code = body?.code;
    throw new FederationError(
      typeof code === "string" && code in MESSAGES
        ? (code as FederationErrorCode)
        : "NETWORK",
    );
  }
  const accountId = body?.accountId;
  if (
    typeof accountId !== "string" ||
    !StrKey.isValidEd25519PublicKey(accountId)
  ) {
    throw new FederationError("MALFORMED_RESPONSE");
  }
  return {
    stellarAddress,
    accountId,
    ...(typeof body?.memoType === "string" ? { memoType: body.memoType } : {}),
    ...(typeof body?.memo === "string" ? { memo: body.memo } : {}),
  };
}
