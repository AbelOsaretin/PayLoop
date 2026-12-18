import { StrKey } from "@stellar/stellar-sdk";
import { parseCsv } from "./csv.ts";
import { dueDateError, dueDateToUnix } from "./invoice-helpers.ts";
import { toBaseUnits } from "./format.ts";

export const invoiceCsvHeaders = [
  "client",
  "amount",
  "description",
  "due_date",
] as const;

export type InvoiceCsvRow = {
  record: number;
  client: string;
  amount: string;
  description: string;
  dueDate: string;
  correctColumnCount: boolean;
};

export function readInvoiceCsv(source: string): InvoiceCsvRow[] {
  const [header, ...records] = parseCsv(source);
  if (
    header?.map((cell) => cell.trim()).join(",") !== invoiceCsvHeaders.join(",")
  ) {
    throw new Error(
      "Use the template columns: client, amount, description, due_date.",
    );
  }
  const rows = records.flatMap((cells, i) => {
    if (cells.length === 1 && !cells[0].trim()) return [];
    const [client = "", amount = "", description = "", dueDate = ""] =
      cells.map((cell) => cell.trim());
    return [
      {
        record: i + 2,
        client,
        amount,
        description,
        dueDate,
        correctColumnCount: cells.length === header.length,
      },
    ];
  });
  if (!rows.length) throw new Error("Add at least one invoice row.");
  return rows;
}

export function validateInvoiceCsvRow(
  row: InvoiceCsvRow,
  wallet: string,
  decimals: number,
  today?: string,
): string[] {
  const errors: string[] = [];
  if (!row.correctColumnCount) errors.push("Expected four columns.");
  if (!StrKey.isValidEd25519PublicKey(row.client))
    errors.push("Invalid Stellar client address.");
  else if (row.client === wallet)
    errors.push("Client must differ from your wallet.");
  const [whole, fraction = ""] = row.amount.split(".");
  if (
    !/^\d+(?:\.\d+)?$/.test(row.amount) ||
    fraction.length > decimals ||
    whole.replace(/^0+/, "").length > 39
  ) {
    errors.push(
      `Enter a positive decimal amount with up to ${decimals} decimal places.`,
    );
  } else {
    const amount = toBaseUnits(row.amount, decimals);
    if (amount <= 0n || amount >= 2n ** 127n)
      errors.push("Amount is outside the supported range.");
  }
  if (!row.description || row.description.length > 120)
    errors.push("Description must contain 1–120 characters.");
  const dateError = dueDateError(row.dueDate, today);
  if (dateError) errors.push(dateError);
  else if (row.dueDate && !dueDateToUnix(row.dueDate))
    errors.push("Invalid calendar date.");
  return errors;
}
