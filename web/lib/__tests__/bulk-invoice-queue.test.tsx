// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { StrKey } from "@stellar/stellar-sdk";
import { afterEach, expect, test, vi } from "vitest";
import { BulkInvoices } from "@/components/BulkInvoices";
import { createInvoice } from "@/lib/contract";

vi.mock("@/lib/contract", () => ({ createInvoice: vi.fn() }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});

test("reload restores the queue and retries only the failed invoice", async () => {
  const address = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(1));
  const client = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(2));
  const onRunningChange = vi.fn();
  const create = vi.mocked(createInvoice);
  create
    .mockResolvedValueOnce({ id: "1", hash: "first" })
    .mockRejectedValueOnce(new Error("Rejected"))
    .mockResolvedValueOnce({ id: "2", hash: "second" });

  const props = { address, disabled: false, onRunningChange };
  const view = render(<BulkInvoices {...props} />);
  fireEvent.click(screen.getByText("Create invoices from CSV"));
  fireEvent.change(screen.getByLabelText("Invoice CSV"), {
    target: {
      files: [
        {
          size: 100,
          text: async () =>
            `client,amount,description,due_date\n${client},1,First job,\n${client},2,Second job,`,
        },
      ],
    },
  });

  const createButton = await screen.findByRole("button", {
    name: "Create pending invoices",
  });
  await waitFor(() =>
    expect((createButton as HTMLButtonElement).disabled).toBe(false),
  );
  fireEvent.click(createButton);
  await screen.findByText(/^1 created · 0 invalid · 1 failed/);
  view.unmount();

  render(<BulkInvoices {...props} />);
  fireEvent.click(screen.getByText("Create invoices from CSV"));
  fireEvent.click(
    await screen.findByRole("button", { name: "Retry failed rows" }),
  );
  await screen.findByText(/^2 created · 0 invalid · 0 failed/);
  expect(create.mock.calls.map(([invoice]) => invoice.description)).toEqual([
    "First job",
    "Second job",
    "Second job",
  ]);
});
