// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import WithdrawPage from "@/app/withdraw/page";

vi.mock("@/components/WalletProvider", () => ({
  useWallet: () => ({ address: "GTESTWALLET" }),
}));
vi.mock("@/lib/contract", () => ({ getTokenBalance: async () => 100000000n }));
vi.mock("@/lib/exchange-rates", () => ({
  getExchangeRate: async () => ({ rate: 1500 }),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

test("withdrawal history excludes the account number and saving requires consent", async () => {
  render(<WithdrawPage />);
  const bank = screen.getByLabelText("Bank");
  fireEvent.change(screen.getByLabelText(/^Amount/), {
    target: { value: "1" },
  });
  fireEvent.change(bank, { target: { value: "011" } });
  fireEvent.keyDown(bank, { key: "Enter" });
  fireEvent.change(screen.getByLabelText("Account number"), {
    target: { value: "0000014579" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Withdraw to bank" }));

  const save = await screen.findByRole(
    "button",
    { name: "Save this account on this device" },
    { timeout: 4000 },
  );
  const keys = Object.keys(localStorage);
  const historyKey = keys.find((key) => key.endsWith(".history"))!;
  expect(JSON.parse(localStorage.getItem(historyKey)!)[0].status).toBe(
    "succeeded",
  );
  expect(localStorage.getItem(historyKey)).not.toContain("0000014579");
  expect(keys.some((key) => key.endsWith(".accounts"))).toBe(false);

  fireEvent.click(save);
  const accountKey = Object.keys(localStorage).find((key) =>
    key.endsWith(".accounts"),
  )!;
  expect(localStorage.getItem(accountKey)).toContain("0000014579");
  fireEvent.click(
    screen.getByRole("button", { name: "Make another withdrawal" }),
  );
  fireEvent.click(screen.getByRole("button", { name: /^First Bank.*4579/ }));
  expect(
    (screen.getByLabelText("Account number") as HTMLInputElement).value,
  ).toBe("0000014579");

  fireEvent.click(screen.getByRole("button", { name: "Clear local data" }));
  expect(localStorage.getItem(accountKey)).toBeNull();
  expect(localStorage.getItem(historyKey)).toBeNull();
});
