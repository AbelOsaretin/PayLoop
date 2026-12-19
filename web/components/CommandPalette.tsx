"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/Modal";
import {
  COMMAND_TARGETS,
  filterTargets,
  lookupInvoiceId,
  type CommandTarget,
} from "@/lib/command-palette";

// Ctrl/Cmd+K palette for jumping to pages or opening an invoice by id. The
// Modal provides the focus trap and focus return; this component only handles
// the global shortcut (ignored inside form fields) and the result list.
export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = "command-palette-results";

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
        return;
      }
      // Never capture plain keystrokes while the user is typing in a field.
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (open) {
      setQuery("");
      setError("");
      setActive(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const invoice = lookupInvoiceId(query);
  const targets = filterTargets(query);
  const showInvoice = invoice.kind !== "none" && targets.length === 0;
  const results: Array<CommandTarget | { id: "invoice"; label: string; href: string }> =
    showInvoice && invoice.kind === "open"
      ? [...targets, { id: "invoice", label: `Open invoice #${invoice.id}`, href: invoice.href }]
      : targets;

  function run(entry: { href: string }) {
    setOpen(false);
    router.push(entry.href);
  }

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (invoice.kind === "invalid") {
      setError(invoice.message);
      return;
    }
    const entry = results[Math.min(active, results.length - 1)];
    if (entry) run(entry);
    else if (invoice.kind === "open") run({ href: invoice.href });
    else setError("No matching page or invoice id.");
  }

  return (
    <Modal
      open={open}
      onClose={() => setOpen(false)}
      label="Command palette"
      backdropClassName="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 pt-[15vh]"
      panelClassName="card w-full max-w-lg space-y-3"
    >
      <form onSubmit={onSubmit}>
        <label className="label" htmlFor="command-palette-input">
          Jump to a page or enter an invoice id
        </label>
        <input
          id="command-palette-input"
          ref={inputRef}
          className="input"
          value={query}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            results.length ? `${listId}-${results[active]?.id}` : undefined
          }
          placeholder="Dashboard, statement, or 42…"
          onChange={(event) => {
            setQuery(event.target.value);
            setError("");
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActive((index) =>
                results.length ? (index + 1) % results.length : 0,
              );
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive((index) =>
                results.length
                  ? (index - 1 + results.length) % results.length
                  : 0,
              );
            }
          }}
        />
      </form>

      <ul id={listId} role="listbox" aria-label="Results" className="space-y-1">
        {results.map((entry, index) => (
          <li key={entry.id} id={`${listId}-${entry.id}`} role="option" aria-selected={index === active}>
            <button
              type="button"
              onMouseEnter={() => setActive(index)}
              onClick={() => run(entry)}
              className={`w-full rounded-lg px-3 py-2 text-left text-sm transition ${
                index === active
                  ? "bg-white/10 text-white"
                  : "text-slate-300 hover:bg-white/5 hover:text-white"
              }`}
            >
              {entry.label}
            </button>
          </li>
        ))}
        {results.length === 0 && (
          <li className="px-3 py-2 text-sm text-slate-400">
            No matching page or invoice id.
          </li>
        )}
      </ul>

      {(error || invoice.kind === "invalid") && (
        <p className="text-sm text-red-300" role="alert">
          {error || (invoice.kind === "invalid" ? invoice.message : "")}
        </p>
      )}

      <p className="text-xs text-slate-500">
        Enter opens the highlighted result · Esc closes · arrows move
      </p>
    </Modal>
  );
}
