import type { Metadata } from "next";

// Route-segment layout so this client-component page gets its own <title> and
// description (issue #73). It renders its children unchanged.
//
// Why a separate layout file: the `metadata` export is only allowed in Server
// Components. The history page itself is a client component ("use client"), so
// it can't export metadata directly. A layout in the same route segment has no
// such restriction and applies to the page beneath it.

/**
 * Static metadata for the invoice history route.
 *
 * Next.js reads this at build/request time and renders it into the document
 * <head>. It overrides the title/description inherited from parent layouts for
 * this segment only. If the root layout defines a `title.template`
 * (e.g. "%s | AppName"), this title is inserted into it.
 */
export const metadata: Metadata = {
  // Shown in the browser tab, history entries, and search results.
  title: "Invoice history",
  // Used as the meta description snippet in search results and link previews.
  description:
    "Every invoice you sent or received, with status, PDF and CSV export.",
};

/**
 * Pass-through layout: adds no wrapper markup or styling of its own.
 *
 * Returning `children` directly (no fragment or <div>) is valid in the App
 * Router and keeps the DOM identical to what the page rendered before this
 * file existed. The only effect of this component is carrying `metadata`.
 * Add shared UI here (e.g. a sub-navigation) only if every page under this
 * segment needs it.
 */
export default function HistoryLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
