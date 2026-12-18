// Runs the example against mocked RPC responses: no network, no real keys.
//   npm test

import { test } from "node:test";
import assert from "node:assert/strict";
import { Account, Keypair, nativeToScVal, rpc } from "@stellar/stellar-sdk";
import { createInvoice, readInvoice } from "./payloop.mjs";

const freelancer = Keypair.random();
const client = Keypair.random().publicKey();

test("readInvoice decodes a contract invoice", async (t) => {
  t.mock.method(rpc.Server.prototype, "simulateTransaction", async () => ({
    result: {
      retval: nativeToScVal({
        id: 3n,
        freelancer: freelancer.publicKey(),
        client,
        token: "token",
        amount: 125000000n,
        description: "Landing page copy",
        due_date: 0n,
        status: nativeToScVal(1, { type: "u32" }),
        created_at: 10n,
        paid_at: 20n,
      }),
    },
  }));

  const invoice = await readInvoice(3);
  assert.equal(invoice.id, "3");
  assert.equal(invoice.amount, "12.5");
  assert.equal(invoice.status, "Paid");
});

test("readInvoice returns null for an unknown id", async (t) => {
  t.mock.method(rpc.Server.prototype, "simulateTransaction", async () => ({
    error: "HostError: InvoiceNotFound",
  }));
  assert.equal(await readInvoice(99), null);
});

test("createInvoice signs, submits and returns the new id", async (t) => {
  const proto = rpc.Server.prototype;
  t.mock.method(proto, "getAccount", async (id) => new Account(id, "1"));
  t.mock.method(proto, "prepareTransaction", async (tx) => tx);
  t.mock.method(proto, "sendTransaction", async () => ({
    status: "PENDING",
    hash: "abc",
  }));
  t.mock.method(proto, "getTransaction", async () => ({
    status: rpc.Api.GetTransactionStatus.SUCCESS,
    returnValue: nativeToScVal(7n, { type: "u64" }),
  }));

  const result = await createInvoice({
    secret: freelancer.secret(),
    client,
    amount: "12.5",
    description: "Landing page copy",
  });
  assert.deepEqual(result, { id: "7", hash: "abc" });
});
