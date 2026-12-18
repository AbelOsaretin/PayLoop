import assert from "node:assert/strict";
import { test } from "node:test";
import { buildInvoiceCalendar } from "../invoice-calendar.ts";
import { dueDateToUnix, selectNeedsAttention } from "../invoice-helpers.ts";
import { groupInvoicesByClient } from "../stats.ts";

test("attention includes overdue, today and the third local day across DST", () => {
  const now = new Date(2026, 2, 7, 12);
  const pending = (day) => ({
    status: "Pending",
    dueDate: dueDateToUnix(day),
  });
  const overdue = pending("2026-03-06");
  const today = pending("2026-03-07");
  const lastDay = pending("2026-03-10");
  assert.deepEqual(
    selectNeedsAttention(
      [
        lastDay,
        { ...today, status: "Paid" },
        pending("2026-03-11"),
        today,
        pending(""),
        overdue,
      ],
      now,
    ),
    [overdue, today, lastDay],
  );
  assert.deepEqual(selectNeedsAttention([], now), []);
});

test("client totals preserve precision, separate assets, and partition the flat list", () => {
  const pending = {
    client: "A",
    token: "USDC",
    status: "Pending",
    dueDate: 0n,
    amount: 9007199254740993n,
  };
  const invoices = [
    pending,
    { ...pending, amount: 8n },
    { ...pending, dueDate: 1n, amount: 5n },
    { ...pending, status: "Paid", dueDate: 1n, amount: 7n },
    { ...pending, token: "XLM", amount: 3n },
    { ...pending, client: "B", amount: 2n },
  ];
  const groups = groupInvoicesByClient(invoices, 2000);
  assert.deepEqual(groups.get("A").get("USDC"), {
    paid: 7n,
    pending: 9007199254741001n,
    overdue: 5n,
  });
  assert.equal(groups.get("A").get("XLM").pending, 3n);
  assert.equal(groups.get("B").get("USDC").pending, 2n);
  const groupedTotal = [...groups.values()]
    .flatMap((tokens) => [...tokens.values()])
    .reduce(
      (sum, { paid, pending, overdue }) => sum + paid + pending + overdue,
      0n,
    );
  assert.equal(
    groupedTotal,
    invoices.reduce((sum, item) => sum + item.amount, 0n),
  );
});

test("calendar is an all-day event with escaped text and UTF-8 folding", () => {
  const invoice = {
    id: "12",
    dueDate: dueDateToUnix("2026-12-31"),
    description: "Work, A; B\\C\r\n" + "🎨".repeat(40),
  };
  const url = "https://example.test/pay/12";
  const calendar = buildInvoiceCalendar(
    invoice,
    url,
    new Date("2026-12-18T07:00:00Z"),
  );
  assert.ok(calendar.endsWith("END:VCALENDAR\r\n"));
  assert.ok(calendar.includes("\r\n "));
  for (const line of calendar.split("\r\n")) {
    assert.ok(Buffer.byteLength(line, "utf8") <= 75);
  }
  const unfolded = calendar.replace(/\r\n /g, "");
  assert.ok(unfolded.includes("DTSTAMP:20261218T070000Z\r\n"));
  assert.ok(
    unfolded.includes(
      "DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101\r\n",
    ),
  );
  assert.ok(
    unfolded.includes(
      "DESCRIPTION:Work\\, A\\; B\\\\C\\n" +
        "🎨".repeat(40) +
        "\\n" +
        url +
        "\r\n",
    ),
  );
  assert.equal(buildInvoiceCalendar({ ...invoice, dueDate: 0n }, url), null);
});
