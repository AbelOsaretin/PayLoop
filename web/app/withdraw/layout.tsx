import type { Metadata } from "next";

// Route-segment layout so this client-component page gets its own <title> and
// description (issue #73). It renders its children unchanged.
//
// Why a separate layout file: the `metadata` export is only allowed in Server
// Components. The withdraw page itself is a client component ("use client"),
// so it can't export metadata directly. A layout in the same route segment has
// no such restriction and applies to the page beneath it.

/**
 * Static metadata for the withdraw route.
 *
 * Next.js renders this into the document <head> and uses it for this segment
 * only, overriding the title/description inherited from parent layouts. If the
 * root layout defines a `title.template` (e.g. "%s | AppName"), this title is
 * inserted into it.
 */
export const metadata: Metadata = {
  // Shown in the browser tab, history entries, and search results.
  title: "Withdraw",
  // Used as the meta description snippet in search results and link previews.
  description: "Cash out your USDC balance to local currency.",
};

/**
 * Pass-through layout: adds no wrapper markup or styling of its own.
 *
 * Returning `children` directly (no fragment or <div>) is valid in the App
 * Router and keeps the DOM identical to what the page rendered before this
 * file existed. The only effect of this component is carrying `metadata`.
 * Add shared UI here only if every page under this segment needs it.
 */
export default function WithdrawLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
