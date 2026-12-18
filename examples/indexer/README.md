# PayLoop Example Indexer (SQLite)

> **Example Only:** This directory is a standalone reference example, **not** part of the PayLoop web application. Per [ADR 0003 (No Database)](../../docs/adr/0003-no-database.md), PayLoop itself stays stateless and reads directly from Stellar/Soroban. This example shows how analysts or integrators can mirror PayLoop invoices into a local SQLite database off-chain without changing the app.

## What it does

1. **Backfills** historical `InvoiceCreated` and `InvoicePaid` contract events using Soroban RPC `getEvents`.
2. **Enriches** each touched invoice via a read-only `get_invoice` simulation (filling in `description`, `token`, `due_date`, and `created_at`).
3. **Persists** both the current invoice projection (`invoices`) and raw event log (`invoice_events`) to a local SQLite database using Node's built-in `node:sqlite` module.
4. **Resumes safely** across restarts by checkpointing `last_cursor` and `last_ledger` in `indexer_state` inside the same SQLite transaction as each batch of events.
5. **Tails** new ledgers continuously on a configurable polling interval (or exits after backfill with `--once`).

## Prerequisites

- Node.js **22.5+** (uses the built-in `node:sqlite` module, so no native compiler is required)
- `sqlite3` CLI (optional, for running SQL queries interactively)

## Quick start

```bash
cd examples/indexer
npm install

# Backfill available events and keep tailing new ledgers
npm start

# Or run a one-shot backfill up to the latest ledger and exit
npm run backfill
```

By default this connects to the public PayLoop testnet deployment and writes to `./payloop-invoices.sqlite`.

## Configuration

| Environment variable | Default | Description |
| --- | --- | --- |
| `PAYLOOP_CONTRACT_ID` | PayLoop testnet contract | Soroban contract ID to index |
| `RPC_URL` | `https://soroban-testnet.stellar.org` | Soroban RPC endpoint |
| `NETWORK_PASSPHRASE` | `Test SDF Network ; September 2015` | Stellar network passphrase (used for `get_invoice` enrichment) |
| `DB_PATH` | `./payloop-invoices.sqlite` | Path to the SQLite database file |
| `START_LEDGER` | `latestLedger - 17280` | Starting ledger when no checkpoint exists yet |
| `POLL_INTERVAL_MS` | `5000` | Delay between `getEvents` polls while tailing |
| `PAGE_LIMIT` | `100` | Maximum events requested per `getEvents` call |
| `TOKEN_DECIMALS` | `7` | Decimal places used to format `amount_human` |
| `ENRICH_INVOICES` | `true` | Set to `false` to skip `get_invoice` RPC enrichment |

## Resume support

Every `syncBatch` call commits three things in one SQLite transaction:

1. Raw events into `invoice_events` (`INSERT OR IGNORE` keyed by Soroban `event_id`).
2. Upserted invoice rows in `invoices`.
3. Updated `last_cursor` and `last_ledger` rows in `indexer_state`.

If the process is killed (`Ctrl+C`, crash, or cron restart), the next run reads `last_cursor` from `indexer_state` and resumes from the exact next event. If a saved cursor has expired past the RPC node's retention window, the indexer automatically falls back to `last_ledger + 1`.

## Schema

The full DDL lives in [`schema.sql`](schema.sql).

### `invoices`

Projected current state of each invoice.

| Column | Type | Description |
| --- | --- | --- |
| `id` | `INTEGER PRIMARY KEY` | On-chain invoice ID (`u64`) |
| `freelancer` | `TEXT NOT NULL` | Freelancer Stellar address |
| `client` | `TEXT NOT NULL` | Named client Stellar address |
| `payer` | `TEXT` | Actual paying address (populated on `InvoicePaid`; may differ from `client` for third-party payments) |
| `token` | `TEXT` | Payment token contract ID (from `get_invoice` enrichment) |
| `amount_base` | `TEXT NOT NULL` | Amount in smallest token units (stored as text to preserve `i128`) |
| `amount_human` | `TEXT NOT NULL` | Formatted decimal amount |
| `description` | `TEXT` | Invoice description (from `get_invoice` enrichment) |
| `due_date` | `INTEGER` | Optional due date as Unix seconds (`0` means none) |
| `status` | `TEXT NOT NULL` | `'Pending'` or `'Paid'` |
| `created_at` | `INTEGER` | Creation Unix timestamp |
| `paid_at` | `INTEGER` | Payment Unix timestamp (`0` when unpaid) |
| `created_ledger` | `INTEGER` | Ledger sequence of `InvoiceCreated` |
| `paid_ledger` | `INTEGER` | Ledger sequence of `InvoicePaid` |
| `created_tx` | `TEXT` | Transaction hash of `InvoiceCreated` |
| `paid_tx` | `TEXT` | Transaction hash of `InvoicePaid` |
| `updated_at` | `TEXT NOT NULL` | UTC ISO-8601 timestamp of last indexer update |

### `invoice_events`

Append-only audit log of every `invoice_created` and `invoice_paid` event processed, keyed by Soroban `event_id`.

### `indexer_state`

Key-value checkpoint table storing `contract_id`, `rpc_url`, `last_cursor`, and `last_ledger`.

## Sample SQL queries

All queries below are also bundled in [`queries.sql`](queries.sql).

### Total volume by status

```sql
SELECT
  status,
  COUNT(*) AS invoice_count,
  ROUND(SUM(CAST(amount_human AS REAL)), 2) AS total_amount
FROM invoices
GROUP BY status;
```

### Top freelancers by paid volume

```sql
SELECT
  freelancer,
  COUNT(*) AS paid_invoices,
  ROUND(SUM(CAST(amount_human AS REAL)), 2) AS total_earned
FROM invoices
WHERE status = 'Paid'
GROUP BY freelancer
ORDER BY total_earned DESC
LIMIT 10;
```

### Overdue unpaid invoices

```sql
SELECT
  id,
  freelancer,
  client,
  amount_human,
  datetime(due_date, 'unixepoch') AS due_utc
FROM invoices
WHERE status = 'Pending'
  AND due_date > 0
  AND due_date < unixepoch('now')
ORDER BY due_date ASC;
```

### Average time to payment (hours)

```sql
SELECT
  COUNT(*) AS paid_count,
  ROUND(AVG(paid_at - created_at) / 3600.0, 2) AS avg_hours_to_pay
FROM invoices
WHERE status = 'Paid'
  AND created_at > 0
  AND paid_at >= created_at;
```

### Check sync progress

```sql
SELECT key, value, updated_at
FROM indexer_state
ORDER BY key;
```

## Operational notes

- Public Soroban RPC endpoints only retain recent contract events (typically 24 hours to 7 days). For complete historical backfills from genesis, point `RPC_URL` at an archival RPC provider or run the indexer continuously from deployment.
- No private keys are required or stored; the indexer only performs read-only RPC calls.
