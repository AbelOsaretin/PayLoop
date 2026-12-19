// Pure pieces of the Ctrl/Cmd+K command palette so filtering and invoice-id
// validation can be tested without a browser. CommandPalette.tsx owns the DOM
// effects (global shortcut, focus return) on top of these helpers.

export type CommandTarget = {
  id: string;
  label: string;
  href: string;
  keywords: string;
};

export const COMMAND_TARGETS: readonly CommandTarget[] = [
  { id: "dashboard", label: "Dashboard", href: "/dashboard", keywords: "home invoices overview" },
  { id: "create", label: "New invoice", href: "/create", keywords: "create request bill" },
  { id: "history", label: "History", href: "/history", keywords: "paid past records" },
  { id: "statement", label: "Income statement", href: "/statement", keywords: "proof income pdf" },
  { id: "withdraw", label: "Withdraw", href: "/withdraw", keywords: "cash out naira bank" },
  { id: "activity", label: "Activity", href: "/activity", keywords: "public feed on-chain" },
  { id: "settings", label: "Settings", href: "/settings", keywords: "local data preferences" },
  { id: "help", label: "Help", href: "/help", keywords: "faq support docs" },
];

/** Positive decimal invoice ids only; anything else cannot match an invoice. */
export function isValidInvoiceId(id: string): boolean {
  return /^[1-9]\d*$/.test(id.trim());
}

/** `/pay/<id>` for a valid invoice id, or null when the id is not usable. */
export function invoiceHref(id: string): string | null {
  const trimmed = id.trim();
  return isValidInvoiceId(trimmed) ? `/pay/${trimmed}` : null;
}

/** Case-insensitive substring match over label and keywords. */
export function filterTargets(
  query: string,
  targets: readonly CommandTarget[] = COMMAND_TARGETS,
): CommandTarget[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...targets];
  return targets.filter(
    (target) =>
      target.label.toLowerCase().includes(needle) ||
      target.keywords.toLowerCase().includes(needle),
  );
}

export type InvoiceLookup =
  | { kind: "open"; href: string; id: string }
  | { kind: "invalid"; message: string }
  | { kind: "none" };

/**
 * Decides what a free-text query means: a plain invoice id opens the pay page,
 * anything else is left to the target filter.
 */
export function lookupInvoiceId(query: string): InvoiceLookup {
  const trimmed = query.trim();
  if (!trimmed) return { kind: "none" };
  if (!/^\d+$/.test(trimmed)) return { kind: "none" };
  if (!isValidInvoiceId(trimmed)) {
    return {
      kind: "invalid",
      message: `"${trimmed}" is not a valid invoice id. Use a positive number, e.g. 12.`,
    };
  }
  return { kind: "open", href: `/pay/${trimmed}`, id: trimmed };
}
