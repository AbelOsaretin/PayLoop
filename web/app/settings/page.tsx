"use client";

import { useMemo, useState } from "react";
import {
  STORAGE_KEY_REGISTRY,
  clearStoredData,
  collectStoredData,
  registryCategories,
  type StoredDatum,
} from "@/lib/storage-keys";

// Local-data controls: every key the app stores is listed by category so users
// can review, export or erase it. Clearing reloads so the app recovers to its
// defaults (theme, tour, caches) instead of running on stale state.
export default function SettingsPage() {
  const [rows, setRows] = useState<StoredDatum[] | null>(null);
  const [cleared, setCleared] = useState<number | null>(null);

  function load() {
    setRows(
      collectStoredData({
        local: typeof window === "undefined" ? null : window.localStorage,
        session: typeof window === "undefined" ? null : window.sessionStorage,
      }),
    );
    setCleared(null);
  }

  function exportData() {
    const data = collectStoredData({
      local: typeof window === "undefined" ? null : window.localStorage,
      session: typeof window === "undefined" ? null : window.sessionStorage,
    });
    const payload = {
      exportedAt: new Date().toISOString(),
      entries: data.map(({ key, value, scope, category }) => ({
        key,
        value,
        scope,
        category,
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "payloop-local-data.json";
    link.click();
    URL.revokeObjectURL(url);
  }

  function clearAll() {
    const removed = clearStoredData({
      local: typeof window === "undefined" ? null : window.localStorage,
      session: typeof window === "undefined" ? null : window.sessionStorage,
    });
    setCleared(removed.length);
    setRows([]);
    // Defaults are restored from empty storage on the next page load.
    window.location.reload();
  }

  const grouped = useMemo(() => {
    const list = rows ?? [];
    return registryCategories()
      .concat(["Other"])
      .map((category) => ({
        category,
        entries: list.filter((row) => row.category === category),
      }))
      .filter((group) => group.entries.length > 0);
  }, [rows]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Settings</h1>
        <p className="mt-1 text-sm text-slate-400">
          Review, export or erase the data PayLoop stores in this browser.
        </p>
      </div>

      <div className="card flex flex-wrap items-center gap-3">
        <button onClick={load} className="btn-ghost text-sm">
          List stored data
        </button>
        <button onClick={exportData} className="btn-ghost text-sm">
          Export
        </button>
        <button onClick={clearAll} className="btn-primary text-sm">
          Clear all local data
        </button>
        {cleared !== null && (
          <p className="text-sm text-slate-400" role="status">
            Cleared {cleared} stored item{cleared === 1 ? "" : "s"}.
          </p>
        )}
      </div>

      <section className="card space-y-4" aria-label="Known storage keys">
        <h2 className="text-lg font-bold">Known storage keys</h2>
        {registryCategories().map((category) => (
          <div key={category}>
            <h3 className="mb-1 text-sm font-semibold uppercase tracking-wide text-slate-400">
              {category}
            </h3>
            <ul className="space-y-1 text-sm">
              {STORAGE_KEY_REGISTRY.filter(
                (entry) => entry.category === category,
              ).map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"
                >
                  <span>{entry.label}</span>
                  <code className="break-all text-xs text-slate-500">
                    {entry.scope === "session" ? "session" : "local"} ·{" "}
                    {entry.key}
                  </code>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      {rows && (
        <section className="card space-y-4" aria-label="Stored values">
          <h2 className="text-lg font-bold">Stored in this browser</h2>
          {grouped.length === 0 ? (
            <p className="text-sm text-slate-400">
              Nothing is stored right now.
            </p>
          ) : (
            grouped.map((group) => (
              <div key={group.category}>
                <h3 className="mb-1 text-sm font-semibold uppercase tracking-wide text-slate-400">
                  {group.category}
                </h3>
                <ul className="space-y-2 text-sm">
                  {group.entries.map((entry) => (
                    <li key={entry.scope + entry.key}>
                      <p className="font-medium">{entry.key}</p>
                      <p className="break-all font-mono text-xs text-slate-500">
                        {entry.value.length > 200
                          ? `${entry.value.slice(0, 200)}…`
                          : entry.value}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </section>
      )}
    </div>
  );
}
