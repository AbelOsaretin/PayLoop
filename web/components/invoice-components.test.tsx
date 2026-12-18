// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Invoice } from "@/lib/contract";
import { formatAmount, shortAddress } from "@/lib/format";
import { AddressChip } from "./AddressChip";
import { InvoiceCard } from "./InvoiceCard";
import { TokenAmount } from "./TokenAmount";

// No RPC in tests: token metadata is fixed, and the sheet and share menu (with
// their own dependencies) are out of scope here.
vi.mock("@/lib/use-token-meta", () => ({
  useTokenMeta: () => ({ symbol: "USDC", decimals: 7 }),
}));
vi.mock("./InvoiceDocument", () => ({ InvoicePreview: () => null }));
vi.mock("./ShareMenu", () => ({ ShareMenu: () => null }));

const FREELANCER = `G${"A".repeat(55)}`;
const CLIENT = `G${"B".repeat(55)}`;
const PAST = 1_000_000_000n; // 2001
const FUTURE = 4_100_000_000n; // 2099

const pending: Invoice = {
  id: "7",
  freelancer: FREELANCER,
  client: CLIENT,
  token: "",
  amount: 125_000_000n,
  description: "Landing page",
  dueDate: FUTURE,
  status: "Pending",
  createdAt: PAST,
  paidAt: 0n,
};

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
}

afterEach(() => vi.restoreAllMocks());

describe("InvoiceCard", () => {
  it("shows a pending invoice without the overdue badge", () => {
    render(<InvoiceCard invoice={pending} role="freelancer" />);
    expect(screen.getByText("Pending")).toBeTruthy();
    expect(screen.queryByText("Overdue")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Copy payment link" }),
    ).toBeTruthy();
  });

  it("flags an overdue invoice and offers the client Pay now", () => {
    render(
      <InvoiceCard invoice={{ ...pending, dueDate: PAST }} role="client" />,
    );
    expect(screen.getByText("Overdue")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Pay now" })).toBeTruthy();
  });

  it("shows a paid invoice with no payment actions", () => {
    render(
      <InvoiceCard
        invoice={{ ...pending, status: "Paid", paidAt: PAST, dueDate: PAST }}
        role="client"
      />,
    );
    expect(screen.getAllByText("Paid").length).toBeGreaterThan(0);
    expect(screen.queryByText("Overdue")).toBeNull();
    expect(screen.queryByRole("link", { name: "Pay now" })).toBeNull();
  });

  it("copies the payment link", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);
    render(<InvoiceCard invoice={pending} role="freelancer" />);
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Copy payment link" }),
      );
    });
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/pay/7`);
    expect(screen.getByRole("button", { name: /Link copied/ })).toBeTruthy();
  });
});

describe("TokenAmount", () => {
  it("formats with the token's decimals and symbol", () => {
    const { container } = render(<TokenAmount amount={125_000_000n} />);
    expect(container.textContent).toBe(
      `${formatAmount(125_000_000n, 7)} USDC`,
    );
  });
});

describe("AddressChip", () => {
  it("shortens a long address and expands on click", () => {
    render(<AddressChip address={CLIENT} />);
    const toggle = screen.getByTitle("Show full address");
    expect(toggle.textContent).toContain(shortAddress(CLIENT));
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
  });

  it("says so when the clipboard is blocked", async () => {
    stubClipboard(vi.fn().mockRejectedValue(new Error("blocked")));
    render(<AddressChip address={CLIENT} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Copy address/ }));
    });
    expect(screen.getByRole("status").textContent).toBe(
      "Could not copy the address",
    );
  });
});
