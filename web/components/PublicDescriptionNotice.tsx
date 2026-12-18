"use client";

import { useEffect, useState } from "react";

export const DESCRIPTION_HINT_ID = "description-public-hint";
export const DESCRIPTION_NOTICE_KEY = "payloop:description-notice-dismissed";

/**
 * Helper text for the invoice description field, plus a one-time notice that
 * can be dismissed. The helper text stays visible and is meant to be linked to
 * the input with `aria-describedby={DESCRIPTION_HINT_ID}`.
 */
export function PublicDescriptionNotice() {
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    try {
      setDismissed(window.localStorage.getItem(DESCRIPTION_NOTICE_KEY) === "1");
    } catch {
      setDismissed(false);
    }
  }, []);

  function dismiss() {
    setDismissed(true);
    try {
      window.localStorage.setItem(DESCRIPTION_NOTICE_KEY, "1");
    } catch {
      // storage unavailable: the notice only hides for this visit
    }
  }

  return (
    <>
      <p id={DESCRIPTION_HINT_ID} className="mt-1 text-xs text-slate-400">
        Stored on the blockchain and readable by anyone. Don&apos;t include client names, contract terms or personal
        data.
      </p>
      {!dismissed && (
        <div
          role="note"
          className="mt-2 flex items-start justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200"
        >
          <span>Invoice descriptions are public and cannot be removed once the invoice is created.</span>
          <button type="button" onClick={dismiss} className="shrink-0 underline">
            Got it
          </button>
        </div>
      )}
    </>
  );
}
