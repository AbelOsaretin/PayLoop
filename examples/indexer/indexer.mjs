#!/usr/bin/env node
/**
 * EXAMPLE ONLY — PayLoop Off-Chain Invoice Indexer (SQLite)
 *
 * Demonstrates the supported off-chain indexing pattern for PayLoop without
 * modifying the web app or violating ADR 0003 (no app database).
 *
 * How it works:
 *   1. Opens (or creates) a local SQLite database using Node's built-in
 *      `node:sqlite` module and applies `schema.sql`.
 *   2. Resumes from the last saved cursor or ledger in `indexer_state`, or
 *      starts from START_LEDGER (default: recent ledger window).
 *   3. Backfills historical `InvoiceCreated` and `InvoicePaid` contract events
 *      via Soroban RPC `getEvents`, persisting events + invoice projections +
 *      checkpoint atomically in a SQLite transaction.
 *   4. Optionally enriches invoices with `get_invoice` RPC simulations to fill
 *      fields not present in events (description, token, due_date, created_at).
 *   5. Tails new ledgers on a polling interval (unless `--once` is passed).
 *
 * Usage:
 *   node indexer.mjs          # Backfill then tail continuously
 *   node indexer.mjs --once   # Backfill up to latest ledger and exit
 *
 * Environment variables:
 *   PAYLOOP_CONTRACT_ID  Contract to index (default: PayLoop testnet contract)
 *   RPC_URL              Soroban RPC endpoint (default: https://soroban-testnet.stellar.org)
 *   NETWORK_PASSPHRASE   Stellar network passphrase (default: Testnet)
 *   DB_PATH              SQLite file path (default: ./payloop-invoices.sqlite)
 *   START_LEDGER         Initial ledger sequence when no checkpoint exists
 *   POLL_INTERVAL_MS     Tail polling interval in ms (default: 5000)
 *   PAGE_LIMIT           Max events per getEvents call (default: 100)
 *   TOKEN_DECIMALS       Decimals for amount_human formatting (default: 7)
 *   ENRICH_INVOICES      Set to "false" to skip get_invoice enrichment (default: true)
 */

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  Account,
  BASE_FEE,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = path.join(__dirname, "schema.sql");

export const DEFAULT_CONTRACT_ID =
  "CAQVSBNVL7OI66IDTYCR7XL4VJKMSOYGBW5D6SWLTWTINTCQO2OGCSXS";
export const DEFAULT_RPC_URL = "https://soroban-testnet.stellar.org";
export const DEFAULT_PASSPHRASE = "Test SDF Network ; September 2015";
const READ_SOURCE = "GBTDIHYJA4OPTDBDRKH5A5PHBSH7QVAEY46V27DCB24SXNRXIQNHSNUM";
// Public Soroban RPC nodes typically retain ~24h–7d of events (~17,280 ledgers/day).
const DEFAULT_LOOKBACK_LEDGERS = 17_280;

/** Format an integer base-unit amount into a decimal string. */
export function fromBaseUnits(base, decimals = 7) {
  const value = BigInt(base);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const divisor = 10n ** BigInt(decimals);
  const whole = abs / divisor;
  const frac = (abs % divisor).toString().padStart(decimals, "0").replace(/0+$/, "");
  const formatted = frac ? `${whole}.${frac}` : `${whole}`;
  return negative ? `-${formatted}` : formatted;
}

/** Open SQLite and ensure the indexer schema exists. */
export function initDatabase(dbPath = "./payloop-invoices.sqlite") {
  const db = new DatabaseSync(dbPath);
  const schema = fs.readFileSync(SCHEMA_PATH, "utf8");
  db.exec(schema);
  return db;
}

/** Read a value from indexer_state. */
export function getState(db, key) {
  const row = db.prepare("SELECT value FROM indexer_state WHERE key = ?").get(key);
  return row ? row.value : null;
}

/** Persist a key/value pair into indexer_state. */
export function setState(db, key, value) {
  db.prepare(
    `INSERT INTO indexer_state (key, value, updated_at)
     VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value,
       updated_at = excluded.updated_at`,
  ).run(key, String(value));
}

function decodeScVal(input) {
  if (input == null) return null;
  if (typeof input === "string") {
    try {
      return scValToNative(xdr.ScVal.fromXDR(input, "base64"));
    } catch {
      return input;
    }
  }
  if (typeof input === "object" && typeof input.switch === "function") {
    return scValToNative(input);
  }
  return input;
}

/**
 * Parse a raw Soroban RPC event into a normalized PayLoop invoice event.
 * Returns null for unrecognized contract events.
 */
export function parseContractEvent(event) {
  const topics = Array.isArray(event.topic) ? event.topic.map(decodeScVal) : [];
  const rawName = typeof topics[0] === "string" ? topics[0] : "";
  const eventType = rawName.toLowerCase();

  if (eventType !== "invoice_created" && eventType !== "invoice_paid") {
    return null;
  }

  const data = decodeScVal(event.value) ?? {};
  const id = Number(data.id ?? 0);
  if (!Number.isFinite(id) || id <= 0) return null;

  const amountBase = data.amount !== undefined ? BigInt(data.amount).toString() : "0";
  const ledgerClosedAt = event.ledgerClosedAt ?? null;
  const ledgerTimestamp = ledgerClosedAt
    ? Math.floor(Date.parse(ledgerClosedAt) / 1000) || null
    : null;

  if (eventType === "invoice_created") {
    return {
      eventId: String(event.id),
      eventType: "invoice_created",
      ledger: Number(event.ledger),
      ledgerClosedAt,
      txHash: event.txHash ?? null,
      invoiceId: id,
      freelancer: topics[1] ? String(topics[1]) : null,
      client: topics[2] ? String(topics[2]) : null,
      payer: null,
      amountBase,
      createdAt: ledgerTimestamp,
      paidAt: 0,
    };
  }

  return {
    eventId: String(event.id),
    eventType: "invoice_paid",
    ledger: Number(event.ledger),
    ledgerClosedAt,
    txHash: event.txHash ?? null,
    invoiceId: id,
    freelancer: topics[1] ? String(topics[1]) : null,
    client: topics[2] ? String(topics[2]) : null,
    payer: topics[3] ? String(topics[3]) : null,
    amountBase,
    createdAt: null,
    paidAt: Number(data.paid_at ?? ledgerTimestamp ?? 0),
  };
}

/** Apply a parsed event to `invoice_events` and upsert the `invoices` projection. */
export function applyEvent(db, parsed, rawEvent, decimals = 7) {
  const amountHuman = fromBaseUnits(parsed.amountBase, decimals);

  db.prepare(
    `INSERT OR IGNORE INTO invoice_events (
       event_id, ledger, ledger_closed_at, tx_hash, event_type,
       invoice_id, freelancer, client, payer, amount_base, paid_at, raw_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    parsed.eventId,
    parsed.ledger,
    parsed.ledgerClosedAt,
    parsed.txHash,
    parsed.eventType,
    parsed.invoiceId,
    parsed.freelancer,
    parsed.client,
    parsed.payer,
    parsed.amountBase,
    parsed.paidAt || null,
    JSON.stringify(rawEvent, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
  );

  if (parsed.eventType === "invoice_created") {
    db.prepare(
      `INSERT INTO invoices (
         id, freelancer, client, amount_base, amount_human,
         status, created_at, created_ledger, created_tx, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'Pending', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       ON CONFLICT(id) DO UPDATE SET
         freelancer     = COALESCE(excluded.freelancer, invoices.freelancer),
         client         = COALESCE(excluded.client, invoices.client),
         amount_base    = excluded.amount_base,
         amount_human   = excluded.amount_human,
         created_at     = COALESCE(invoices.created_at, excluded.created_at),
         created_ledger = COALESCE(invoices.created_ledger, excluded.created_ledger),
         created_tx     = COALESCE(invoices.created_tx, excluded.created_tx),
         updated_at     = excluded.updated_at`,
    ).run(
      parsed.invoiceId,
      parsed.freelancer ?? "",
      parsed.client ?? "",
      parsed.amountBase,
      amountHuman,
      parsed.createdAt,
      parsed.ledger,
      parsed.txHash,
    );
  } else if (parsed.eventType === "invoice_paid") {
    db.prepare(
      `INSERT INTO invoices (
         id, freelancer, client, payer, amount_base, amount_human,
         status, paid_at, paid_ledger, paid_tx, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'Paid', ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       ON CONFLICT(id) DO UPDATE SET
         payer       = COALESCE(excluded.payer, invoices.payer),
         status      = 'Paid',
         paid_at     = excluded.paid_at,
         paid_ledger = excluded.paid_ledger,
         paid_tx     = excluded.paid_tx,
         updated_at  = excluded.updated_at`,
    ).run(
      parsed.invoiceId,
      parsed.freelancer ?? "",
      parsed.client ?? "",
      parsed.payer,
      parsed.amountBase,
      amountHuman,
      parsed.paidAt,
      parsed.ledger,
      parsed.txHash,
    );
  }
}

/**
 * Optionally read full invoice details via `get_invoice` simulation to hydrate
 * fields not carried in contract events (description, token, due_date, created_at).
 */
export async function enrichInvoice(server, contract, networkPassphrase, db, invoiceId, decimals = 7) {
  try {
    const tx = new TransactionBuilder(new Account(READ_SOURCE, "0"), {
      fee: BASE_FEE,
      networkPassphrase,
    })
      .addOperation(
        contract.call("get_invoice", nativeToScVal(BigInt(invoiceId), { type: "u64" })),
      )
      .setTimeout(30)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim) || !sim.result?.retval) return false;

    const raw = scValToNative(sim.result.retval);
    const amountBase = BigInt(raw.amount).toString();
    const status = raw.status === 1 || raw.status === "Paid" ? "Paid" : "Pending";

    db.prepare(
      `UPDATE invoices SET
         token        = ?,
         description  = ?,
         due_date     = ?,
         amount_base  = ?,
         amount_human = ?,
         status       = ?,
         created_at   = COALESCE(?, created_at),
         paid_at      = CASE WHEN ? > 0 THEN ? ELSE paid_at END,
         updated_at   = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
    ).run(
      String(raw.token),
      String(raw.description),
      Number(raw.due_date ?? 0),
      amountBase,
      fromBaseUnits(amountBase, decimals),
      status,
      Number(raw.created_at ?? 0) || null,
      Number(raw.paid_at ?? 0),
      Number(raw.paid_at ?? 0),
      invoiceId,
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Fetch and apply one page of contract events using Soroban RPC `getEvents`.
 * Persists events and resume checkpoints inside a single SQLite transaction.
 */
export async function syncBatch({
  server,
  db,
  contractId,
  startLedger,
  cursor,
  limit = 100,
  decimals = 7,
}) {
  const request = {
    filters: [{ type: "contract", contractIds: [contractId] }],
    limit,
  };
  if (cursor) {
    request.cursor = cursor;
  } else {
    request.startLedger = startLedger;
  }

  const response = await server.getEvents(request);
  const events = response.events ?? [];
  const touchedInvoiceIds = new Set();
  let nextCursor = response.cursor ?? cursor ?? null;
  let maxLedger = Number(getState(db, "last_ledger") ?? startLedger ?? 0);

  db.exec("BEGIN");
  try {
    for (const ev of events) {
      const parsed = parseContractEvent(ev);
      if (parsed) {
        applyEvent(db, parsed, ev, decimals);
        touchedInvoiceIds.add(parsed.invoiceId);
      }
      if (ev.pagingToken) nextCursor = ev.pagingToken;
      if (Number(ev.ledger) > maxLedger) maxLedger = Number(ev.ledger);
    }

    if (nextCursor) {
      setState(db, "last_cursor", nextCursor);
    }
    if (response.latestLedger && Number(response.latestLedger) > maxLedger && events.length === 0) {
      maxLedger = Number(response.latestLedger);
    }
    if (maxLedger > 0) {
      setState(db, "last_ledger", maxLedger);
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  return {
    processed: events.length,
    touchedInvoiceIds: [...touchedInvoiceIds],
    cursor: nextCursor,
    latestLedger: Number(response.latestLedger ?? maxLedger),
    hasMore: events.length >= limit,
  };
}

/**
 * Run the indexer: backfill from the saved checkpoint (or startLedger) up to
 * the chain tip, then optionally tail for new events until stopped.
 */
export async function runIndexer(options = {}) {
  const contractId = options.contractId ?? process.env.PAYLOOP_CONTRACT_ID ?? DEFAULT_CONTRACT_ID;
  const rpcUrl = options.rpcUrl ?? process.env.RPC_URL ?? DEFAULT_RPC_URL;
  const networkPassphrase =
    options.networkPassphrase ?? process.env.NETWORK_PASSPHRASE ?? DEFAULT_PASSPHRASE;
  const dbPath = options.dbPath ?? process.env.DB_PATH ?? "./payloop-invoices.sqlite";
  const pollIntervalMs = Number(
    options.pollIntervalMs ?? process.env.POLL_INTERVAL_MS ?? 5000,
  );
  const pageLimit = Number(options.pageLimit ?? process.env.PAGE_LIMIT ?? 100);
  const decimals = Number(options.decimals ?? process.env.TOKEN_DECIMALS ?? 7);
  const enrich =
    options.enrich ?? (process.env.ENRICH_INVOICES ?? "true").toLowerCase() !== "false";
  const once = options.once ?? process.argv.includes("--once");

  const db = options.db ?? initDatabase(dbPath);
  const server =
    options.server ?? new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith("http://") });
  const contract = new Contract(contractId);

  setState(db, "contract_id", contractId);
  setState(db, "rpc_url", rpcUrl);

  let cursor = getState(db, "last_cursor");
  let startLedger = Number(
    options.startLedger ?? process.env.START_LEDGER ?? getState(db, "last_ledger") ?? 0,
  );

  if (!cursor && !startLedger) {
    const latest = await server.getLatestLedger();
    startLedger = Math.max(1, Number(latest.sequence) - DEFAULT_LOOKBACK_LEDGERS);
    console.log(
      `[indexer] No saved checkpoint; backfilling from ledger ${startLedger} (tip ${latest.sequence})`,
    );
  } else if (cursor) {
    console.log(`[indexer] Resuming from saved cursor ${cursor}`);
  } else {
    console.log(`[indexer] Resuming from ledger ${startLedger}`);
  }

  let running = true;
  const stop = () => {
    running = false;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  try {
    while (running) {
      let result;
      try {
        result = await syncBatch({
          server,
          db,
          contractId,
          startLedger,
          cursor,
          limit: pageLimit,
          decimals,
        });
      } catch (err) {
        // If a saved cursor aged out of the RPC node's retention window, fall
        // back to the last recorded ledger + 1 so indexing can recover.
        if (cursor && /cursor|startLedger|retention|invalid/i.test(String(err?.message ?? ""))) {
          const savedLedger = Number(getState(db, "last_ledger") ?? 0);
          console.warn(
            `[indexer] Saved cursor rejected by RPC; falling back to ledger ${savedLedger + 1}`,
          );
          cursor = null;
          startLedger = Math.max(1, savedLedger + 1);
          continue;
        }
        throw err;
      }

      cursor = result.cursor;
      if (result.latestLedger > 0) {
        startLedger = result.latestLedger;
      }

      if (enrich && result.touchedInvoiceIds.length > 0) {
        for (const invoiceId of result.touchedInvoiceIds) {
          await enrichInvoice(server, contract, networkPassphrase, db, invoiceId, decimals);
        }
      }

      if (result.processed > 0) {
        console.log(
          `[indexer] Indexed ${result.processed} event(s) (${result.touchedInvoiceIds.length} invoice(s) updated; tip ledger ${result.latestLedger})`,
        );
      }

      if (result.hasMore) {
        continue;
      }
      if (once) {
        console.log("[indexer] Backfill complete (--once). Exiting.");
        break;
      }

      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    if (!options.db) {
      db.close();
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runIndexer().catch((err) => {
    console.error("[indexer] Fatal error:", err?.message ?? err);
    process.exitCode = 1;
  });
}
