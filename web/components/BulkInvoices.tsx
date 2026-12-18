"use client";

import { useEffect, useRef, useState } from "react";
import {
  invoiceCsvHeaders,
  readInvoiceCsv,
  validateInvoiceCsvRow,
  type InvoiceCsvRow,
} from "@/lib/bulk-invoices";
import { toCsv } from "@/lib/csv";
import { config, explorer } from "@/lib/config";
import { createInvoice } from "@/lib/contract";
import { describeError } from "@/lib/errors";
import { toBaseUnits } from "@/lib/format";
import { dueDateToUnix } from "@/lib/invoice-helpers";
import {
  getSafeLocalStorageItem,
  removeSafeLocalStorageItem,
  setSafeLocalStorageItem,
} from "@/lib/safe-storage";

type QueueRow = InvoiceCsvRow & {
  status: "pending" | "sending" | "created" | "failed" | "unconfirmed";
  message?: string;
  hash?: string;
  invoiceId?: string;
};

function loadQueue(key: string): QueueRow[] {
  try {
    const rows: QueueRow[] = JSON.parse(getSafeLocalStorageItem(key) ?? "[]");
    return rows.map((row) =>
      row.status === "sending"
        ? {
            ...row,
            status: "unconfirmed",
            message:
              "Submission was interrupted. Check invoice history before creating this invoice again.",
          }
        : row,
    );
  } catch {
    return [];
  }
}

function downloadTemplate() {
  const url = URL.createObjectURL(
    new Blob([toCsv([invoiceCsvHeaders])], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "payloop-invoice-template.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function BulkInvoices({
  address,
  disabled,
  onRunningChange,
}: {
  address: string;
  disabled: boolean;
  onRunningChange: (running: boolean) => void;
}) {
  const storageKey = `payloop.bulk.${config.network}.${config.contractId}.${config.tokenId}.${address}`;
  const [rows, setRows] = useState<QueueRow[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(false);
  const paused = useRef(false);
  const mounted = useRef(false);
  const blocked = useRef(disabled);
  useEffect(() => {
    blocked.current = disabled;
  }, [disabled]);

  useEffect(() => {
    mounted.current = true;
    setRows(loadQueue(storageKey));
    function sync(event: StorageEvent) {
      if (event.key === storageKey && !active.current)
        setRows(loadQueue(storageKey));
    }
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("storage", sync);
      mounted.current = false;
      paused.current = true;
      if (active.current) onRunningChange(false);
    };
  }, [storageKey, onRunningChange]);

  function commit(next: QueueRow[]) {
    const serialized = next.length ? JSON.stringify(next) : null;
    if (serialized !== null) setSafeLocalStorageItem(storageKey, serialized);
    else removeSafeLocalStorageItem(storageKey);
    if (getSafeLocalStorageItem(storageKey) !== serialized) {
      throw new Error(
        "Could not save the queue in this browser. Check your storage settings.",
      );
    }
    if (mounted.current) setRows(next);
  }

  const validate = (row: QueueRow) =>
    validateInvoiceCsvRow(row, address, config.tokenDecimals);

  async function withQueueLock(action: () => void | Promise<void>) {
    if (!navigator.locks) {
      await action();
      return;
    }
    await navigator.locks.request(
      storageKey,
      { ifAvailable: true },
      async (lock) => {
        if (lock) await action();
        else if (mounted.current)
          setError("This queue is in use in another tab.");
      },
    );
  }

  async function importFile(file: File) {
    if (active.current) return;
    setError("");
    try {
      if (file.size > 1024 * 1024)
        throw new Error("Choose a CSV file no larger than 1 MB.");
      const imported = readInvoiceCsv(await file.text());
      await withQueueLock(() => {
        if (!mounted.current || active.current) return;
        if (loadQueue(storageKey).length) {
          setRows(loadQueue(storageKey));
          setError("Clear the existing queue before importing another file.");
          return;
        }
        commit(imported.map((row) => ({ ...row, status: "pending" })));
      });
    } catch (cause) {
      if (mounted.current)
        setError(
          cause instanceof Error ? cause.message : "Could not read the CSV.",
        );
    }
  }

  async function run(status: "pending" | "failed") {
    if (active.current || disabled) return;
    active.current = true;
    paused.current = false;
    setRunning(true);
    onRunningChange(true);
    setError("");
    try {
      await withQueueLock(async () => {
        let queue = loadQueue(storageKey);
        setRows(queue);
        for (const [index, row] of queue.entries()) {
          if (paused.current || blocked.current) break;
          if (row.status !== status || validate(row).length) continue;
          function update(change: Partial<QueueRow>) {
            queue = queue.map((item, i) =>
              i === index ? { ...item, ...change } : item,
            );
            commit(queue);
          }
          update({ status: "sending", message: undefined });
          let outcome: Partial<QueueRow>;
          try {
            const result = await createInvoice({
              freelancer: address,
              client: row.client,
              amount: toBaseUnits(row.amount, config.tokenDecimals),
              description: row.description,
              dueDate: dueDateToUnix(row.dueDate),
              token: config.tokenId,
            });
            outcome = {
              status: "created",
              invoiceId: result.id,
              hash: result.hash,
            };
          } catch (cause) {
            const view = describeError(cause, {
              contractId: config.contractId,
            });
            if (view.unconfirmed) {
              outcome = {
                status: "unconfirmed",
                message:
                  "Check the transaction before creating this invoice again.",
                hash: view.txHash ?? undefined,
              };
            } else {
              outcome = { status: "failed", message: view.message };
            }
          }
          update(outcome);
        }
      });
    } catch (cause) {
      if (mounted.current) {
        setRows(loadQueue(storageKey));
        setError(
          cause instanceof Error
            ? cause.message
            : "Could not update the queue.",
        );
      }
    } finally {
      active.current = false;
      if (mounted.current) {
        setRunning(false);
        onRunningChange(false);
      }
    }
  }

  const review = rows.map((row) => ({
    row,
    reasons:
      row.status === "pending" || row.status === "failed" ? validate(row) : [],
  }));
  const ready = (status: QueueRow["status"]) =>
    review.some(({ row, reasons }) => row.status === status && !reasons.length);

  return (
    <details className="card space-y-3">
      <summary className="cursor-pointer font-semibold">
        Create invoices from CSV
      </summary>
      <p className="text-sm text-slate-400">
        Review invoices on this device before signing one transaction per valid
        row in {config.tokenSymbol}. Signed invoices are public on Stellar.
      </p>
      <button className="btn-ghost" type="button" onClick={downloadTemplate}>
        Download CSV template
      </button>
      <label className="block text-sm">
        Invoice CSV
        <input
          className="block max-w-full"
          type="file"
          accept=".csv,text/csv"
          disabled={running || rows.length > 0}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void importFile(file);
          }}
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
      {rows.length > 0 && (
        <>
          <p role="status" className="text-sm">
            {rows.filter((row) => row.status === "created").length} created ·{" "}
            {review.filter(({ reasons }) => reasons.length).length} invalid ·{" "}
            {rows.filter((row) => row.status === "failed").length} failed ·{" "}
            {rows.filter((row) => row.status === "unconfirmed").length}{" "}
            unconfirmed
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th>Record</th>
                  <th>Client / description</th>
                  <th>Amount / due</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {review.map(({ row, reasons }) => (
                  <tr
                    key={row.record}
                    className="border-t border-white/10 align-top"
                  >
                    <td className="p-2">{row.record}</td>
                    <td className="break-all p-2">
                      {row.client}
                      <br />
                      {row.description}
                    </td>
                    <td className="p-2">
                      {row.amount}
                      <br />
                      {row.dueDate || "—"}
                    </td>
                    <td className="p-2">
                      {reasons.length ? (
                        <ul>
                          {reasons.map((reason) => (
                            <li key={reason}>{reason}</li>
                          ))}
                        </ul>
                      ) : (
                        <>
                          <span className="capitalize">{row.status}</span>
                          {row.message && <p>{row.message}</p>}
                          {row.invoiceId && (
                            <a
                              className="underline"
                              href={`/pay/${row.invoiceId}`}
                            >
                              {" "}
                              Invoice #{row.invoiceId}
                            </a>
                          )}
                          {row.hash && row.status === "unconfirmed" && (
                            <a
                              className="underline"
                              href={explorer.tx(row.hash)}
                            >
                              {" "}
                              View transaction
                            </a>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-primary"
              disabled={disabled || running || !ready("pending")}
              onClick={() => void run("pending")}
            >
              Create pending invoices
            </button>
            <button
              type="button"
              className="btn-ghost"
              disabled={disabled || running || !ready("failed")}
              onClick={() => void run("failed")}
            >
              Retry failed rows
            </button>
            {running && (
              <button
                type="button"
                className="btn-ghost"
                onClick={() => {
                  paused.current = true;
                }}
              >
                Pause after current invoice
              </button>
            )}
            <button
              type="button"
              className="btn-ghost"
              disabled={running}
              onClick={() => {
                setError("");
                void withQueueLock(() => commit([])).catch(() =>
                  setError("Could not clear the queue in this browser."),
                );
              }}
            >
              Clear queue
            </button>
          </div>
        </>
      )}
    </details>
  );
}
