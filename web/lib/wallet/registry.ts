import type { WalletId, WalletOption } from "./types.ts";

export const DEFAULT_WALLET_ID: WalletId = "freighter";

export const WALLET_CONNECT_OPTION: WalletOption = {
  id: "wallet-connect",
  name: "WalletConnect",
  url: "https://walletconnect.network/",
  kind: "wallet-kit",
};

// Order is the order shown in the wallet picker. Freighter stays first because
// it is the established desktop path; the rest are powered by Stellar Wallets
// Kit. WalletConnect is appended only when NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID
// is configured.
const BASE_WALLET_OPTIONS: readonly WalletOption[] = [
  {
    id: "freighter",
    name: "Freighter",
    url: "https://www.freighter.app/",
    kind: "browser",
  },
  {
    id: "xbull",
    name: "xBull",
    url: "https://xbull.app/",
    kind: "wallet-kit",
  },
  {
    id: "albedo",
    name: "Albedo",
    url: "https://albedo.link/",
    kind: "wallet-kit",
  },
  {
    id: "lobstr",
    name: "Lobstr",
    url: "https://lobstr.co/",
    kind: "wallet-kit",
  },
  {
    id: "hana",
    name: "Hana",
    url: "https://hanawallet.io/",
    kind: "wallet-kit",
  },
];

function resolveWalletConnectProjectId(explicit?: string): string {
  if (explicit !== undefined) return explicit.trim();
  if (typeof process !== "undefined" && process.env) {
    return (process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? "").trim();
  }
  return "";
}

/**
 * Returns the enabled wallet options. WalletConnect is feature-flagged behind
 * `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` so deployments without a Reown /
 * WalletConnect project ID do not show a broken mobile option.
 */
export function getWalletOptions(
  walletConnectProjectId?: string,
): readonly WalletOption[] {
  if (resolveWalletConnectProjectId(walletConnectProjectId).length > 0) {
    return [...BASE_WALLET_OPTIONS, WALLET_CONNECT_OPTION];
  }
  return BASE_WALLET_OPTIONS;
}

export const WALLET_OPTIONS: readonly WalletOption[] = getWalletOptions();

export function isWalletId(
  value: unknown,
  walletConnectProjectId?: string,
): value is WalletId {
  return (
    typeof value === "string" &&
    getWalletOptions(walletConnectProjectId).some((option) => option.id === value)
  );
}

export function getWalletOption(
  id: WalletId,
  walletConnectProjectId?: string,
): WalletOption {
  const options = getWalletOptions(walletConnectProjectId);
  return options.find((option) => option.id === id) ?? options[0];
}
