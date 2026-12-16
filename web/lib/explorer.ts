// Block explorer links (#350). Every transaction, account and contract link in
// the app is built by `explorerUrl`, so the explorer can be chosen per user.
// Kept free of React and config imports so it can be unit tested directly.

export type ExplorerKind = "tx" | "account" | "contract";
export type ExplorerNetwork = "PUBLIC" | "TESTNET";

export const EXPLORER_IDS = ["stellar.expert", "stellarchain"] as const;
export type ExplorerId = (typeof EXPLORER_IDS)[number];

export const DEFAULT_EXPLORER: ExplorerId = "stellar.expert";
export const EXPLORER_STORAGE_KEY = "payloop_explorer";

type ExplorerDefinition = {
  label: string;
  base: Record<ExplorerNetwork, string>;
  path: Record<ExplorerKind, string>;
};

export const EXPLORERS: Record<ExplorerId, ExplorerDefinition> = {
  "stellar.expert": {
    label: "StellarExpert",
    base: {
      PUBLIC: "https://stellar.expert/explorer/public",
      TESTNET: "https://stellar.expert/explorer/testnet",
    },
    path: { tx: "tx", account: "account", contract: "contract" },
  },
  stellarchain: {
    label: "StellarChain",
    base: {
      PUBLIC: "https://stellarchain.io",
      TESTNET: "https://testnet.stellarchain.io",
    },
    path: { tx: "transactions", account: "accounts", contract: "contracts" },
  },
};

export function isExplorerId(value: unknown): value is ExplorerId {
  return (
    typeof value === "string" &&
    (EXPLORER_IDS as readonly string[]).includes(value)
  );
}

export function resolveExplorer(
  value: unknown,
  fallback: ExplorerId = DEFAULT_EXPLORER,
): ExplorerId {
  return isExplorerId(value) ? value : fallback;
}

/** Anything other than "PUBLIC" is treated as testnet, matching config.ts. */
export function toExplorerNetwork(network: string): ExplorerNetwork {
  return network === "PUBLIC" ? "PUBLIC" : "TESTNET";
}

export function explorerUrl(
  kind: ExplorerKind,
  id: string,
  options: { explorer: ExplorerId; network: string },
): string {
  const def = EXPLORERS[options.explorer];
  const base = def.base[toExplorerNetwork(options.network)];
  return `${base}/${def.path[kind]}/${encodeURIComponent(id)}`;
}

type PreferenceStorage = Pick<Storage, "getItem" | "setItem">;

export function readExplorerPreference(
  storage: PreferenceStorage | null | undefined,
): ExplorerId | null {
  try {
    const raw = storage?.getItem(EXPLORER_STORAGE_KEY);
    return isExplorerId(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function writeExplorerPreference(
  storage: PreferenceStorage | null | undefined,
  id: ExplorerId,
): void {
  try {
    storage?.setItem(EXPLORER_STORAGE_KEY, id);
  } catch {
    // Storage can be unavailable in private or restricted browsing contexts.
  }
}
