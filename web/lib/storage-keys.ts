// Registry of every local/session storage key the app writes, kept pure so the
// Settings page can list, export and clear them and the registry can be unit
// tested with plain `node --test` (see lib/__tests__/storage-keys.test.mjs).

export type StorageScope = "local" | "session";

export type StorageKeyEntry = {
  /** Stable id used in tests and the settings UI. */
  id: string;
  /** Exact key, or a "*" glob for per-account/per-network keys. */
  key: string;
  scope: StorageScope;
  category: string;
  label: string;
};

export const STORAGE_KEY_REGISTRY: readonly StorageKeyEntry[] = [
  {
    id: "theme",
    key: "payloop.theme",
    scope: "local",
    category: "Preferences",
    label: "Color theme",
  },
  {
    id: "tour-dismissed",
    key: "payloop.tour.done",
    scope: "local",
    category: "Preferences",
    label: "Onboarding tour dismissal",
  },
  {
    id: "description-notice",
    key: "payloop:description-notice-dismissed",
    scope: "local",
    category: "Preferences",
    label: "Public description notice dismissal",
  },
  {
    id: "explorer",
    key: "payloop_explorer",
    scope: "local",
    category: "Preferences",
    label: "Preferred block explorer",
  },
  {
    id: "clients",
    key: "payloop.clients",
    scope: "local",
    category: "Address book",
    label: "Saved clients",
  },
  {
    id: "withdraw-accounts",
    key: "payloop.withdraw.*.accounts",
    scope: "local",
    category: "Address book",
    label: "Saved withdrawal bank accounts",
  },
  {
    id: "templates",
    key: "payloop.templates.custom",
    scope: "local",
    category: "Templates",
    label: "Custom invoice templates",
  },
  {
    id: "create-draft",
    key: "payloop.create.draft",
    scope: "session",
    category: "Drafts",
    label: "Invoice create draft",
  },
  {
    id: "wallet",
    key: "payloop.wallet.*",
    scope: "local",
    category: "Wallet",
    label: "Wallet connection and addresses",
  },
  {
    id: "dashboard-cache",
    key: "payloop.dashboard.v1:*",
    scope: "local",
    category: "Caches",
    label: "Dashboard cache",
  },
  {
    id: "bulk-queue",
    key: "payloop.bulk.*",
    scope: "local",
    category: "Caches",
    label: "Bulk invoice queue",
  },
  {
    id: "withdraw-history",
    key: "payloop.withdraw.*.history",
    scope: "local",
    category: "Caches",
    label: "Withdrawal history",
  },
  {
    id: "fx-rates",
    key: "payloop.fx.*",
    scope: "session",
    category: "Caches",
    label: "Exchange rate cache",
  },
];

export function registryCategories(): string[] {
  const seen: string[] = [];
  for (const entry of STORAGE_KEY_REGISTRY) {
    if (!seen.includes(entry.category)) seen.push(entry.category);
  }
  return seen;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True when `storedKey` is the entry's exact key or matches its "*" glob. */
export function entryMatches(entry: StorageKeyEntry, storedKey: string): boolean {
  if (!entry.key.includes("*")) return entry.key === storedKey;
  const pattern = new RegExp(
    "^" + entry.key.split("*").map(escapeRegExp).join(".*") + "$",
  );
  return pattern.test(storedKey);
}

export type StoredDatum = {
  key: string;
  value: string;
  scope: StorageScope;
  category: string;
  label: string;
};

function readScope(
  scope: StorageScope,
  storage: Storage | null,
  out: StoredDatum[],
) {
  if (!storage) return;
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key) continue;
    const value = storage.getItem(key);
    if (value === null) continue;
    const entry = STORAGE_KEY_REGISTRY.find((item) =>
      item.scope === scope && entryMatches(item, key),
    );
    out.push({
      key,
      value,
      scope,
      category: entry?.category ?? "Other",
      label: entry?.label ?? key,
    });
  }
}

/** Snapshot of every stored value, grouped for the Settings page and export. */
export function collectStoredData(roots: {
  local: Storage | null;
  session: Storage | null;
}): StoredDatum[] {
  const out: StoredDatum[] = [];
  readScope("local", roots.local, out);
  readScope("session", roots.session, out);
  return out;
}

/** Removes registry-matched keys; returns the keys that were removed. */
export function clearStoredData(roots: {
  local: Storage | null;
  session: Storage | null;
}): string[] {
  const removed: string[] = [];
  for (const entry of STORAGE_KEY_REGISTRY) {
    const storage = entry.scope === "local" ? roots.local : roots.session;
    if (!storage) continue;
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && entryMatches(entry, key)) keys.push(key);
    }
    for (const key of keys) {
      storage.removeItem(key);
      removed.push(key);
    }
  }
  return removed;
}
