// Last known dashboard data, per wallet address, so a repeat visit can show
// something immediately while RPC answers. It is only ever a placeholder: the
// dashboard marks it and replaces it with fresh data.

import {
  getSafeLocalStorageItem,
  removeSafeLocalStorageByPrefix,
  setSafeLocalStorageItem,
} from "./safe-storage";

const PREFIX = "payloop.dashboard.v1:";

// JSON has no bigint, so they are written as tagged strings.
type Tagged = { $bigint: string };

function isTagged(value: unknown): value is Tagged {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Tagged).$bigint === "string"
  );
}

export function writeDashboardCache(address: string, data: unknown): void {
  setSafeLocalStorageItem(
    PREFIX + address,
    JSON.stringify({ address, data }, (_, value) =>
      typeof value === "bigint" ? { $bigint: value.toString() } : value,
    ),
  );
}

/** Returns null when nothing usable is stored for this exact address. */
export function readDashboardCache<T>(address: string): T | null {
  const raw = getSafeLocalStorageItem(PREFIX + address);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw, (_, value) =>
      isTagged(value) ? BigInt(value.$bigint) : value,
    ) as { address?: string; data?: T } | null;
    if (parsed?.address !== address) return null;
    return parsed.data ?? null;
  } catch {
    return null;
  }
}

/** Removes the cached data of every wallet. */
export function clearDashboardCache(): void {
  removeSafeLocalStorageByPrefix(PREFIX);
}
