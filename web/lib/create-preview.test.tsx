// @vitest-environment jsdom

import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import CreatePage from "@/app/create/page";

vi.mock("@/components/WalletProvider", () => ({
  useWallet: () => ({ address: null, wrongNetwork: false }),
}));
vi.mock("@/components/ConnectPrompt", () => ({ ConnectPrompt: () => null }));
vi.mock("@/components/InvoiceDocument", () => ({ InvoicePreview: () => null }));
vi.mock("@/lib/contract", () => ({
  getAllowedTokenIds: async () => [],
  createInvoice: vi.fn(),
}));
vi.mock("@/lib/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config")>()),
  isConfigured: () => true,
}));
vi.mock("@/lib/use-token-meta", () => ({
  useTokenMeta: () => ({ symbol: "USDC", decimals: 7 }),
}));

test("the live preview updates with no connected wallet", () => {
  render(<CreatePage />);
  const summary = screen
    .getAllByText("Live invoice preview")
    .find((element) => element.tagName === "SUMMARY");
  const details = summary?.closest("details");
  expect(details?.open).toBe(false);
  const preview = within(
    screen.getByRole("region", { name: "Live invoice preview" }),
  );
  fireEvent.change(screen.getByLabelText("Amount (USDC)"), {
    target: { value: "12.5" },
  });
  fireEvent.change(screen.getByLabelText("Description"), {
    target: { value: "Design work" },
  });
  fireEvent.change(screen.getByLabelText(/Due date/), {
    target: { value: "2099-06-01" },
  });
  expect(preview.getByText("12.5 USDC")).toBeTruthy();
  expect(preview.getByText("Design work")).toBeTruthy();
  expect(preview.getByText("2099-06-01")).toBeTruthy();
  expect(details?.open).toBe(false);
  expect(
    (
      screen.getByRole("button", {
        name: "Create invoice",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
});
