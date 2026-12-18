import { NextResponse } from "next/server";

// Lightweight readiness/health probe for monitoring and uptime checks.
// Probes Soroban RPC (getHealth) and Horizon without exposing any server secrets.

const DEFAULT_RPC_URL = "https://soroban-testnet.stellar.org";
const DEFAULT_HORIZON_URL = "https://horizon-testnet.stellar.org";
const PROBE_TIMEOUT_MS = 5_000;

async function checkRpc(rpcUrl: string): Promise<"ok" | "error"> {
  try {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getHealth" }),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (!res.ok) return "error";
    const json = await res.json();
    return json?.result?.status === "healthy" ? "ok" : "error";
  } catch {
    return "error";
  }
}

async function checkHorizon(horizonUrl: string): Promise<"ok" | "error"> {
  try {
    const res = await fetch(horizonUrl, {
      method: "GET",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return res.ok ? "ok" : "error";
  } catch {
    return "error";
  }
}

export async function GET() {
  const rpcUrl = process.env.NEXT_PUBLIC_RPC_URL ?? DEFAULT_RPC_URL;
  const horizonUrl = process.env.NEXT_PUBLIC_HORIZON_URL ?? DEFAULT_HORIZON_URL;

  const [rpcStatus, horizonStatus] = await Promise.all([
    checkRpc(rpcUrl),
    checkHorizon(horizonUrl),
  ]);

  const healthy = rpcStatus === "ok" && horizonStatus === "ok";
  const status = healthy ? 200 : 503;

  return NextResponse.json(
    {
      status: healthy ? "ok" : "degraded",
      checks: {
        rpc: rpcStatus,
        horizon: horizonStatus,
      },
      timestamp: new Date().toISOString(),
    },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}
