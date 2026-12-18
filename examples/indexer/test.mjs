import test from "node:test";
import assert from "node:assert/strict";
import {
  fromBaseUnits,
  getState,
  initDatabase,
  parseContractEvent,
  syncBatch,
} from "./indexer.mjs";

const CONTRACT_ID = "CAQVSBNVL7OI66IDTYCR7XL4VJKMSOYGBW5D6SWLTWTINTCQO2OGCSXS";

test("fromBaseUnits formats 7-decimal token amounts", () => {
  assert.equal(fromBaseUnits("125000000"), "12.5");
  assert.equal(fromBaseUnits(100_0000000n), "100");
  assert.equal(fromBaseUnits("0"), "0");
});

test("parseContractEvent decodes InvoiceCreated and InvoicePaid events", () => {
  const created = parseContractEvent({
    id: "0001-0000",
    ledger: 1000,
    ledgerClosedAt: "2026-01-01T00:00:00Z",
    txHash: "tx-create-1",
    topic: ["invoice_created", "GFREELANCER", "GCLIENT"],
    value: { id: 1n, amount: 250_0000000n },
  });
  assert.equal(created.eventType, "invoice_created");
  assert.equal(created.invoiceId, 1);
  assert.equal(created.amountBase, "2500000000");

  const paid = parseContractEvent({
    id: "0002-0000",
    ledger: 1010,
    ledgerClosedAt: "2026-01-02T00:00:00Z",
    txHash: "tx-pay-1",
    topic: ["invoice_paid", "GFREELANCER", "GCLIENT", "GPAYER"],
    value: { id: 1n, amount: 250_0000000n, paid_at: 1767312000n },
  });
  assert.equal(paid.eventType, "invoice_paid");
  assert.equal(paid.payer, "GPAYER");
  assert.equal(paid.paidAt, 1767312000);
});

test("syncBatch backfills events, updates invoices, and checkpoints cursor for resume", async () => {
  const db = initDatabase(":memory:");
  try {
    const pages = [
      {
        latestLedger: 1005,
        cursor: "cursor-1",
        events: [
          {
            id: "ev-1",
            pagingToken: "cursor-1",
            ledger: 1000,
            ledgerClosedAt: "2026-01-01T00:00:00Z",
            txHash: "tx-1",
            topic: ["invoice_created", "GFREELANCER", "GCLIENT"],
            value: { id: 42n, amount: 50_0000000n },
          },
        ],
      },
      {
        latestLedger: 1012,
        cursor: "cursor-2",
        events: [
          {
            id: "ev-2",
            pagingToken: "cursor-2",
            ledger: 1012,
            ledgerClosedAt: "2026-01-01T01:00:00Z",
            txHash: "tx-2",
            topic: ["invoice_paid", "GFREELANCER", "GCLIENT", "GCLIENT"],
            value: { id: 42n, amount: 50_0000000n, paid_at: 1767229200n },
          },
        ],
      },
    ];

    const calls = [];
    const mockServer = {
      async getEvents(req) {
        calls.push(req);
        return pages.shift();
      },
    };

    const first = await syncBatch({
      server: mockServer,
      db,
      contractId: CONTRACT_ID,
      startLedger: 990,
      cursor: null,
      limit: 10,
    });
    assert.equal(first.processed, 1);
    assert.equal(getState(db, "last_cursor"), "cursor-1");
    assert.equal(getState(db, "last_ledger"), "1000");

    let row = db.prepare("SELECT * FROM invoices WHERE id = 42").get();
    assert.equal(row.status, "Pending");
    assert.equal(row.amount_human, "50");

    // Resume using the persisted cursor.
    const second = await syncBatch({
      server: mockServer,
      db,
      contractId: CONTRACT_ID,
      startLedger: 1005,
      cursor: getState(db, "last_cursor"),
      limit: 10,
    });
    assert.equal(calls[1].cursor, "cursor-1");
    assert.equal(second.processed, 1);
    assert.equal(getState(db, "last_cursor"), "cursor-2");

    row = db.prepare("SELECT * FROM invoices WHERE id = 42").get();
    assert.equal(row.status, "Paid");
    assert.equal(row.payer, "GCLIENT");
    assert.equal(row.paid_tx, "tx-2");
  } finally {
    db.close();
  }
});
