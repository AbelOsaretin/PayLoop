import test from "node:test";
import assert from "node:assert/strict";
import { StrKey } from "@stellar/stellar-sdk";
import { readInvoiceCsv, validateInvoiceCsvRow } from "../bulk-invoices.ts";

const client = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 7));
const wallet = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 8));
const header = "client,amount,description,due_date";
const validate = (row) => validateInvoiceCsvRow(row, wallet, 7, "2026-01-01");

test("validates each invoice independently and reports all invalid fields", () => {
  const rows = readInvoiceCsv(
    `${header}\n${client},1.0000001,"Design, December",2026-12-31\n\ninvalid,1e4,,2026-02-31`,
  );
  assert.deepEqual(validate(rows[0]), []);
  assert.equal(rows[0].description, "Design, December");
  assert.equal(rows[1].record, 4);
  assert.equal(validate(rows[1]).length, 4);
});

test("rejects excess precision, overflow, self-invoices and malformed columns", () => {
  const [base] = readInvoiceCsv(`${header}\n${client},1,Design,`);
  for (const amount of [
    "0",
    "-1",
    "0.00000001",
    "999999999999999999999999999999999999999",
  ]) {
    assert.equal(validate({ ...base, amount }).length, 1);
  }
  assert.equal(validate({ ...base, client: wallet }).length, 1);
  assert.equal(validate({ ...base, correctColumnCount: false }).length, 1);
  assert.throws(() => readInvoiceCsv("amount,client\n1,address"), /template/);
});
