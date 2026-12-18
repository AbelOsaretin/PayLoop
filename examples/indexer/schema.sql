-- PayLoop Off-Chain Indexer Example Schema (SQLite)
--
-- EXAMPLE ONLY: PayLoop itself has no database (see ADR 0003).
-- This schema demonstrates how analysts or integrators can mirror on-chain
-- PayLoop invoice events into a local queryable SQLite database.

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- Current projected state of every indexed invoice.
-- Populated from InvoiceCreated and InvoicePaid contract events and
-- optionally enriched with get_invoice RPC reads.
CREATE TABLE IF NOT EXISTS invoices (
  id              INTEGER PRIMARY KEY,
  freelancer      TEXT    NOT NULL,
  client          TEXT    NOT NULL,
  payer           TEXT,
  token           TEXT,
  -- Base units stored as TEXT to preserve full Soroban i128 precision.
  amount_base     TEXT    NOT NULL,
  -- Human-readable decimal string (assuming 7 decimals by default).
  amount_human    TEXT    NOT NULL,
  description     TEXT,
  due_date        INTEGER DEFAULT 0,
  status          TEXT    NOT NULL CHECK (status IN ('Pending', 'Paid')),
  created_at      INTEGER,
  paid_at         INTEGER DEFAULT 0,
  created_ledger  INTEGER,
  paid_ledger     INTEGER,
  created_tx      TEXT,
  paid_tx         TEXT,
  updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_invoices_freelancer ON invoices (freelancer);
CREATE INDEX IF NOT EXISTS idx_invoices_client     ON invoices (client);
CREATE INDEX IF NOT EXISTS idx_invoices_status     ON invoices (status);
CREATE INDEX IF NOT EXISTS idx_invoices_created_at ON invoices (created_at);
CREATE INDEX IF NOT EXISTS idx_invoices_paid_at    ON invoices (paid_at);

-- Immutable audit log of raw contract events processed by the indexer.
-- Keyed by Soroban's deterministic event_id so replaying a range is idempotent.
CREATE TABLE IF NOT EXISTS invoice_events (
  event_id         TEXT    PRIMARY KEY,
  ledger           INTEGER NOT NULL,
  ledger_closed_at TEXT,
  tx_hash          TEXT,
  event_type       TEXT    NOT NULL CHECK (event_type IN ('invoice_created', 'invoice_paid')),
  invoice_id       INTEGER NOT NULL,
  freelancer       TEXT,
  client           TEXT,
  payer            TEXT,
  amount_base      TEXT,
  paid_at          INTEGER,
  raw_json         TEXT    NOT NULL,
  indexed_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_invoice_events_invoice_id ON invoice_events (invoice_id);
CREATE INDEX IF NOT EXISTS idx_invoice_events_ledger     ON invoice_events (ledger);
CREATE INDEX IF NOT EXISTS idx_invoice_events_type       ON invoice_events (event_type);

-- Key-value checkpoint store for crash-safe resume support.
-- Keys:
--   contract_id  - Contract ID this database is indexing
--   rpc_url      - Soroban RPC endpoint used
--   last_cursor  - Opaque pagingToken/cursor of the last processed event
--   last_ledger  - Highest ledger sequence processed so far
CREATE TABLE IF NOT EXISTS indexer_state (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
