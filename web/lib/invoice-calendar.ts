import { todayDateInputValue } from "./invoice-helpers.ts";

function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/[,;]/g, "\\$&")
    .replace(/[\x00-\x08\x0B-\x1F\x7F]/g, "");
}

function foldLine(line: string): string {
  const encoder = new TextEncoder();
  let result = "";
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > 75) {
      result += "\r\n ";
      bytes = 1;
    }
    result += char;
    bytes += size;
  }
  return result;
}

export function buildInvoiceCalendar(
  invoice: { id: string; dueDate: bigint; description: string },
  paymentUrl: string,
  now = new Date(),
): string | null {
  const due = new Date(Number(invoice.dueDate) * 1000);
  if (
    invoice.dueDate <= 0n ||
    !Number.isFinite(due.getTime()) ||
    due.getFullYear() >= 9999
  )
    return null;

  const day = todayDateInputValue(due).replace(/-/g, "");
  due.setDate(due.getDate() + 1);
  const nextDay = todayDateInputValue(due).replace(/-/g, "");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//PayLoop//Invoice due dates//EN",
    "BEGIN:VEVENT",
    "UID:" + escapeText(paymentUrl),
    "DTSTAMP:" + now.toISOString().replace(/[-:]|\.\d{3}/g, ""),
    "DTSTART;VALUE=DATE:" + day,
    "DTEND;VALUE=DATE:" + nextDay,
    "SUMMARY:" + escapeText("PayLoop invoice #" + invoice.id + " due"),
    "DESCRIPTION:" + escapeText(invoice.description + "\n" + paymentUrl),
    "TRANSP:TRANSPARENT",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ]
    .map(foldLine)
    .join("\r\n");
}
