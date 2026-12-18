"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useWallet } from "@/components/WalletProvider";
import { ConnectPrompt } from "@/components/ConnectPrompt";
import {
  Alert,
  EmptyState,
  OverdueBadge,
  Spinner,
  StatusBadge,
} from "@/components/ui";
import { AddressChip } from "@/components/AddressChip";
import { isOverdue } from "@/lib/invoice-helpers";
import { ScanStatus } from "@/components/ScanStatus";
import { InvoicePreview } from "@/components/InvoiceDocument";
import { ShareMenu } from "@/components/ShareMenu";
import type { Invoice } from "@/lib/contract";
import { useInvoiceScan } from "@/lib/use-invoice-scan";
import { formatAmount, formatDate, humanizeDescription } from "@/lib/format";
import { getTokenConfig, isConfigured } from "@/lib/config";
import { TokenAmount } from "@/components/TokenAmount";
import { fromBaseUnits, shortAddress } from "@/lib/format";
import { buildCreateInvoiceUrl } from "@/lib/invoice-helpers";
import { loadSavedClients } from "@/lib/clients";
import { groupInvoicesByClient } from "@/lib/stats";
import { useVirtualScroll } from "@/lib/use-virtual-scroll";

// Filter values. "all" means "no filtering on this dimension".
type StatusFilter = "all" | "Pending" | "Paid";
// "freelancer" = invoices the user issued; "client" = invoices the user pays.
type RoleFilter = "all" | "freelancer" | "client";
type HistoryFilters = { query: string; status: StatusFilter; role: RoleFilter };

const DEFAULT_FILTERS: HistoryFilters = {
  query: "",
  status: "all",
  role: "all",
};

// Fixed row height (card + gap) in px. The virtual-scroll hook and the two
// spacer divs below must use the same number, or the scrollbar and the
// rendered rows will drift apart. If the card layout changes height (e.g. a
// description wraps to two lines), update this value.
const ROW_HEIGHT = 136;

// Reads the filters from the current URL's query string so filtered views can
// be bookmarked and shared. Unknown or tampered values fall back to "all"
// rather than being trusted. Browser-only: touches `window`, so call it from
// effects or event handlers, never during server rendering.
function readFiltersFromLocation(): HistoryFilters {
  const params = new URLSearchParams(window.location.search);
  const status = params.get("status");
  const role = params.get("role");
  return {
    query: params.get("query") ?? "",
    status: status === "Pending" || status === "Paid" ? status : "all",
    role: role === "freelancer" || role === "client" ? role : "all",
  };
}

// Personal invoice history with search + status/role filtering. Addresses the
// top Level-4 feedback requests ("invoice history", "search and filtering").
export default function HistoryPage() {
  const { address } = useWallet();
  // Scans the contract for invoices. `reachedCap` / `scannedThrough` indicate
  // the scan stopped early at a limit, so the list may be incomplete.
  // `retry` is aliased to `load` because it doubles as the Refresh action.
  const {
    invoices,
    error,
    reachedCap,
    scannedThrough,
    loading,
    retry: load,
  } = useInvoiceScan();
  const [byClient, setByClient] = useState(false);
  const [filters, setFilters] = useState<HistoryFilters>(DEFAULT_FILTERS);
  const { query, status, role } = filters;
  // Invoice currently shown in the PDF preview dialog (null = closed).
  const [preview, setPreview] = useState<Invoice | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Initialise filters from the URL after mount (not in useState's initial
  // value) so server and first client render match and avoid a hydration
  // mismatch. Also re-sync on popstate so the browser Back/Forward buttons
  // restore earlier filter states, since updateFilters pushes history entries.
  useEffect(() => {
    const syncFromLocation = () => setFilters(readFiltersFromLocation());
    syncFromLocation();
    window.addEventListener("popstate", syncFromLocation);
    return () => window.removeEventListener("popstate", syncFromLocation);
  }, []);

  // Only invoices the connected wallet is a party to. The scan may return
  // every invoice it found, so this narrows it to the user's own.
  const mine = useMemo(() => {
    if (!address) return [];
    return invoices.filter(
      (i) => i.freelancer === address || i.client === address,
    );
  }, [invoices, address]);

  // Applies status, role and free-text filters, then sorts newest first.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (
      mine
        .filter((i) => {
          if (status === "Pending" && i.status !== "Pending") return false;
          if (status === "Paid" && i.status !== "Paid") return false;
          if (role === "freelancer" && i.freelancer !== address) return false;
          if (role === "client" && i.client !== address) return false;
          // Empty search matches everything.
          if (!q) return true;
          // The "other side" of the invoice, relative to the connected user.
          const counterparty =
            i.freelancer === address ? i.client : i.freelancer;
          // Case-insensitive substring match across id, raw and humanized
          // description, both addresses, and the formatted amount (so typing
          // "25.50" finds an invoice of 25.50 in the token's own decimals).
          // The `counterparty` check is redundant with the two address checks
          // above it, but harmless.
          return (
            i.id.toLowerCase().includes(q) ||
            i.description.toLowerCase().includes(q) ||
            i.freelancer.toLowerCase().includes(q) ||
            i.client.toLowerCase().includes(q) ||
            counterparty.toLowerCase().includes(q) ||
            formatAmount(i.amount, getTokenConfig(i.token).decimals).includes(
              q,
            ) ||
            humanizeDescription(i.description).toLowerCase().includes(q)
          );
        })
        // createdAt is a bigint, so compare with < rather than subtracting
        // (a bigint difference can't be returned as a number).
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    );
  }, [mine, query, status, role, address]);

  // Virtual scroll for large lists: only the rows near the viewport
  // (startIndex..endIndex, plus `overscan` extra rows each side) are rendered.
  // NOTE: `scrollContainerRef.current` is read during render, so on the very
  // first render it is still null. The hook must tolerate that and pick the
  // element up on a later render, otherwise virtualization won't engage until
  // something else triggers a re-render.
  const { startIndex, endIndex } = useVirtualScroll({
    itemCount: filtered.length,
    itemHeight: ROW_HEIGHT, // approximate height of card + gap
    overscan: 5,
    scrollElement: scrollContainerRef.current,
  });

  // Updates filter state and mirrors it into the URL.
  // - "push" (default) adds a history entry, so Back undoes a filter click.
  // - "replace" overwrites the current entry; used for typing in the search
  //   box so each keystroke doesn't create its own Back-button stop.
  // Default values are removed from the URL to keep links short and clean.
  function updateFilters(
    next: HistoryFilters,
    historyMode: "push" | "replace" = "push",
  ) {
    // No-op when nothing changed, so repeated clicks on the active filter
    // don't pile up duplicate history entries.
    if (
      next.query === filters.query &&
      next.status === filters.status &&
      next.role === filters.role
    ) {
      return;
    }
    setFilters(next);
    // Start from the existing query string so unrelated params are kept.
    const params = new URLSearchParams(window.location.search);
    if (next.query) params.set("query", next.query);
    else params.delete("query");
    if (next.status === "all") params.delete("status");
    else params.set("status", next.status);
    if (next.role === "all") params.delete("role");
    else params.set("role", next.role);

    const search = params.toString();
    // Preserve the path and any #hash while swapping the query string.
    const url = `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`;
    if (historyMode === "replace") window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
  }

  // --- Early returns: each handles a state where the list can't be shown ---

  // No contract address configured for this environment.
  if (!isConfigured()) {
    return <Alert kind="info">The contract isn&apos;t configured yet.</Alert>;
  }

  // No wallet connected: history is per-address, so prompt to connect.
  if (!address) {
    return (
      <div className="mx-auto max-w-xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Invoice history</h1>
          <p className="mt-1 text-sm text-slate-400">
            Search, filter and export every invoice you&apos;ve created or paid.
          </p>
        </div>
        <ConnectPrompt message="Connect your wallet to see your invoice history." />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page header with a link to the related income statement report */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Invoice history</h1>
          <p className="mt-1 text-sm text-slate-400">
            Every invoice where you&apos;re the freelancer or the client, with
            search and filtering.
          </p>
        </div>
        <Link href="/statement" className="btn-ghost text-xs">
          Income statement
        </Link>
      </div>

      <div
        role="group"
        aria-label="Invoice history view"
        className="flex gap-2"
      >
        <button
          type="button"
          className={!byClient ? "btn-primary" : "btn-ghost"}
          aria-pressed={!byClient}
          onClick={() => setByClient(false)}
        >
          Invoice list
        </button>
        <button
          type="button"
          className={byClient ? "btn-primary" : "btn-ghost"}
          aria-pressed={byClient}
          onClick={() => setByClient(true)}
        >
          By client
        </button>
      </div>

      {/* Toolbar: search box, status/role toggle groups, refresh */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <input
          className="input sm:max-w-xs"
          placeholder="Search id, description, address…"
          value={query}
          // "replace" so typing doesn't flood the Back-button history.
          onChange={(e) =>
            updateFilters({ ...filters, query: e.target.value }, "replace")
          }
          aria-label="Search invoices"
        />
        <div className="flex flex-wrap gap-2">
          {/* Status toggle group; aria-pressed exposes the active option to
              screen readers, the ring is the visual equivalent. */}
          {(["all", "Pending", "Paid"] as StatusFilter[]).map((s) => (
            <button
              key={s}
              onClick={() => updateFilters({ ...filters, status: s })}
              aria-pressed={status === s}
              className={`btn-ghost text-xs ${
                status === s ? "ring-1 ring-brand-400" : ""
              }`}
            >
              {s === "all" ? "All" : s}
            </button>
          ))}
          {/* Decorative divider between the two groups (hidden on mobile) */}
          <span className="hidden w-px bg-white/10 sm:block" />
          {/* Role toggle group, labelled from the user's point of view */}
          {(["all", "freelancer", "client"] as RoleFilter[]).map((r) => (
            <button
              key={r}
              onClick={() => updateFilters({ ...filters, role: r })}
              aria-pressed={role === r}
              className={`btn-ghost text-xs ${
                role === r ? "ring-1 ring-brand-400" : ""
              }`}
            >
              {r === "all"
                ? "Any role"
                : r === "freelancer"
                  ? "I invoiced"
                  : "I paid"}
            </button>
          ))}
        </div>
        {/* Re-runs the contract scan; disabled while a scan is in flight */}
        <button
          onClick={load}
          disabled={loading}
          aria-label="Refresh invoices"
          className="btn-ghost ml-auto text-xs"
        >
          {loading ? <Spinner /> : "Refresh"}
        </button>
      </div>

      {/* Scan progress / error / "list may be incomplete" notices */}
      <ScanStatus
        error={error}
        reachedCap={reachedCap}
        count={invoices.length}
        scannedThrough={scannedThrough}
        loading={loading}
        onRetry={load}
      />

      {/* Body, in priority order:
          1. first load with nothing yet -> skeleton placeholders
          2. user has no invoices at all -> onboarding empty state
          3. filters exclude everything -> "no match" empty state
          4. otherwise -> the virtualized list */}
      {loading && mine.length === 0 ? (
        <div
          className="space-y-3"
          role="status"
          aria-live="polite"
          aria-label="Loading invoices"
        >
          {/* Three pulsing placeholder cards; hidden from screen readers
              because the wrapper already announces "Loading invoices". */}
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="card h-24 animate-pulse bg-white/5"
              aria-hidden
            />
          ))}
        </div>
      ) : mine.length === 0 ? (
        <EmptyState
          title="No invoices yet"
          subtitle="Create your first invoice and share the payment link with a client."
          action={
            <Link href="/create" className="btn-primary text-sm">
              Create invoice
            </Link>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No matching invoices"
          subtitle="Try a different search or clear the filters."
          action={
            <button
              onClick={() => {
                updateFilters(DEFAULT_FILTERS);
              }}
              className="btn-ghost text-sm"
            >
              Clear filters
            </button>
          }
        />
      ) : (
        // Scroll container with a capped height; the virtual-scroll hook
        // watches this element's scroll position.
        <div
          ref={scrollContainerRef}
          hidden={byClient}
          className="space-y-3 max-h-[calc(100vh-400px)] overflow-y-auto"
        >
          {/* Top spacer: stands in for all rows above the rendered window so
              the scrollbar length and position stay correct. */}
          <div
            style={{
              height: `${startIndex * ROW_HEIGHT}px`,
            }}
            aria-hidden="true"
          />
          {/* Render only the visible slice of the filtered list */}
          {filtered.slice(startIndex, endIndex).map((inv) => {
            // Which side of the invoice is the connected user on?
            const isFreelancer = inv.freelancer === address;
            const counterparty = isFreelancer ? inv.client : inv.freelancer;
            return (
              <div
                key={inv.id}
                className="card flex flex-wrap items-center justify-between gap-3"
              >
                {/* Left: id, badges, description, counterparty and dates */}
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-slate-400">
                      #{inv.id}
                    </span>
                    <StatusBadge status={inv.status} />
                    {isOverdue(inv) && <OverdueBadge />}
                  </div>
                  <p className="truncate text-sm font-medium">
                    {humanizeDescription(inv.description) || "—"}
                  </p>
                  <p className="text-xs text-slate-400">
                    {isFreelancer ? "Client" : "Freelancer"}:{" "}
                    <AddressChip address={counterparty} />
                    {" · "}Created {formatDate(inv.createdAt)}
                    {/* dueDate is a bigint; 0n means "no due date set" */}
                    {inv.dueDate > 0n && ` · Due ${formatDate(inv.dueDate)}`}
                  </p>
                </div>
                {/* Right: amount and per-invoice actions */}
                <div className="flex items-center gap-2">
                  <TokenAmount
                    amount={inv.amount}
                    tokenId={inv.token}
                    className="font-semibold"
                  />
                  <Link
                    href={`/pay/${inv.id}`}
                    className="btn-ghost text-xs"
                    title="Open payment page"
                  >
                    View
                  </Link>
                  {/* Pre-fills the create form with this invoice's client,
                      amount (converted from base units back to a decimal
                      string) and description. */}
                  <Link
                    href={buildCreateInvoiceUrl({
                      client: inv.client,
                      amount: fromBaseUnits(
                        inv.amount,
                        getTokenConfig(inv.token).decimals,
                      ),
                      description: inv.description,
                    })}
                    className="btn-ghost text-xs"
                    title="Create a similar invoice"
                  >
                    Duplicate
                  </Link>
                  {/* Opens the preview dialog, from which it can be saved as PDF */}
                  <button
                    onClick={() => setPreview(inv)}
                    className="btn-ghost text-xs"
                    title="Preview / save as PDF"
                  >
                    PDF
                  </button>
                  {/* Sharing a payment link only makes sense while unpaid */}
                  {inv.status === "Pending" && (
                    <ShareMenu
                      invoice={inv}
                      buttonClassName="btn-ghost text-xs"
                    />
                  )}
                </div>
              </div>
            );
          })}
          {/* Bottom spacer: stands in for all rows below the rendered window */}
          <div
            style={{
              height: `${Math.max(0, (filtered.length - endIndex) * ROW_HEIGHT)}px`,
            }}
            aria-hidden="true"
          />
        </div>
      )}

      {byClient && filtered.length > 0 && <ClientGroups invoices={filtered} />}

      {/* PDF preview dialog. confirmLabel is empty so it acts as a read-only
          preview with no confirm button. */}
      <InvoicePreview
        invoice={preview}
        open={Boolean(preview)}
        onClose={() => setPreview(null)}
        confirmLabel=""
      />
    </div>
  );
}

function ClientGroups({ invoices }: { invoices: Invoice[] }) {
  const nicknames = new Map(
    loadSavedClients().map(({ address, nickname }) => [address, nickname]),
  );
  const groups = [...groupInvoicesByClient(invoices)].map(
    ([client, totals]) => (
      <section key={client} className="card space-y-3">
        <h2 title={client} className="font-semibold break-words">
          {nicknames.get(client) ?? shortAddress(client)}
        </h2>
        {[...totals].map(([tokenId, amounts]) => (
          <dl key={tokenId} className="grid gap-2 text-sm sm:grid-cols-3">
            <div>
              <dt>Paid</dt>
              <dd>
                <TokenAmount amount={amounts.paid} tokenId={tokenId} />
              </dd>
            </div>
            <div>
              <dt>Pending</dt>
              <dd>
                <TokenAmount amount={amounts.pending} tokenId={tokenId} />
              </dd>
            </div>
            <div>
              <dt>Overdue</dt>
              <dd>
                <TokenAmount amount={amounts.overdue} tokenId={tokenId} />
              </dd>
            </div>
          </dl>
        ))}
      </section>
    ),
  );
  return <div className="space-y-3">{groups}</div>;
}
