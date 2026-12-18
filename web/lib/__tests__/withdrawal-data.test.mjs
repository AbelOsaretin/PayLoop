import test from "node:test";
import assert from "node:assert/strict";
import {
  updateWithdrawalHistory,
  isNuban,
  maskAccount,
  rememberAccount,
} from "../withdrawal-data.ts";

test("history keeps the newest 20 attempts and updates existing IDs only", () => {
  let history = [];
  for (let i = 0; i < 25; i++) {
    const attempt = {
      id: String(i),
      amount: "5",
      token: "USDC",
      bank: "011",
      time: i,
      status: "processing",
    };
    history = updateWithdrawalHistory(history, { type: "start", attempt });
  }
  assert.equal(history.length, 20);
  assert.equal(history[0].id, "24");
  assert.equal(history.at(-1).id, "5");
  const settled = updateWithdrawalHistory(history, {
    type: "status",
    id: "24",
    status: "succeeded",
  });
  assert.equal(settled[0].status, "succeeded");
  assert.equal(history[0].status, "processing");
  const cleared = updateWithdrawalHistory(settled, { type: "clear" });
  assert.deepEqual(
    updateWithdrawalHistory(cleared, {
      type: "status",
      id: "24",
      status: "succeeded",
    }),
    [],
  );
});

test("CBN checksum handles bank and OFI examples, and saved accounts deduplicate", () => {
  assert.equal(isNuban("011", "0000014579"), true);
  assert.equal(isNuban("50547", "0000214579"), true);
  assert.equal(isNuban("011", "0000014570"), false);
  const account = { bank: "011", number: "0000014579" };
  assert.equal(maskAccount(account.number), "••••••4579");
  assert.deepEqual(rememberAccount([account], account), [account]);
  assert.deepEqual(rememberAccount([], { ...account, number: "0" }), []);
});

test("a reloaded mock attempt settles when its original deadline elapses", async () => {
  const { settleMockWithdrawals, MOCK_SETTLEMENT_MS } =
    await import("../withdrawal-data.ts");
  const attempt = {
    id: "1",
    amount: "5",
    token: "USDC",
    bank: "011",
    time: 100,
    status: "processing",
  };
  const history = [attempt];
  assert.equal(
    settleMockWithdrawals(history, 99 + MOCK_SETTLEMENT_MS),
    history,
  );
  assert.equal(
    settleMockWithdrawals(history, 100 + MOCK_SETTLEMENT_MS)[0].status,
    "succeeded",
  );
});
