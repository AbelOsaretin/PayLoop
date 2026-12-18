"use client";

import { useEffect, useState } from "react";
import { useWallet } from "@/components/WalletProvider";
import { ConnectPrompt } from "@/components/ConnectPrompt";
import { Alert, Spinner } from "@/components/ui";
import { getTokenBalance } from "@/lib/contract";
import { formatAmount, formatNaira, fromBaseUnits } from "@/lib/format";
import { bankByCode } from "@/lib/banks";
import { BankSelect } from "@/components/BankSelect";
import { config, NGN_PER_USDC } from "@/lib/config";
import { getExchangeRate, type RateQuote } from "@/lib/exchange-rates";

// Mocked USDC -> Naira off-ramp. A production build would hand off to a licensed
// anchor over SEP-24; here we simulate the anchor UX end-to-end so the payout
// story is complete for the demo. No real funds move.

// The three screens of the flow:
// - "form":       the user fills in amount, bank and account number
// - "processing": the (simulated) anchor is settling; inputs are locked
// - "done":       success receipt with a reference number
type Stage = "form" | "processing" | "done";

export default function WithdrawPage() {
  const { address } = useWallet();
  // On-chain token balance in base units (bigint). null = not loaded yet (or
  // the fetch failed); the UI shows "—" and skips the balance check then.
  const [balance, setBalance] = useState<bigint | null>(null);
  // Form fields are kept as raw strings and parsed/validated on submit.
  const [amount, setAmount] = useState("");
  // Bank NIBSS code (e.g. "044"), not the display name.
  const [bank, setBank] = useState("");
  const [accountNo, setAccountNo] = useState("");
  const [stage, setStage] = useState<Stage>("form");
  const [error, setError] = useState<string | null>(null);
  // Fake settlement reference shown on the success screen.
  const [ref, setRef] = useState("");
  const [rateQuote, setRateQuote] = useState<RateQuote | null>(null);

  useEffect(() => {
    let active = true;
    getExchangeRate(config.tokenSymbol, "NGN")
      .then((quote) => {
        if (active) setRateQuote(quote);
      })
      .catch(() => {
        if (active) {
          setRateQuote({
            base: config.tokenSymbol,
            quote: "NGN",
            rate: NGN_PER_USDC,
            source: "fallback-reference",
            fetchedAt: 0,
            stale: true,
          });
        }
      });
    return () => {
      active = false;
    };
  }, []);

  // Load the connected wallet's token balance whenever the address changes.
  // Failures are swallowed on purpose: the balance is only a convenience
  // (the "Available" line, the Max button and the over-balance check), so the
  // form stays usable without it.
  useEffect(() => {
    if (address)
      getTokenBalance(address)
        .then(setBalance)
        .catch(() => {});
  }, [address]);

  const activeRate = rateQuote?.rate ?? NGN_PER_USDC;
  const naira = amount ? Number(amount) * activeRate : 0;
  const bankName = bankByCode(bank)?.name ?? "";

  // Validates the form, then starts the simulated settlement. Checks run in
  // order and stop at the first problem so the user sees one error at a time.
  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const n = Number(amount);
    // Rejects empty, non-numeric (NaN), Infinity, zero and negative amounts.
    if (!Number.isFinite(n) || n <= 0) {
      setError("Enter an amount greater than zero.");
      return;
    }
    // Only checked once the balance has loaded. fromBaseUnits converts the
    // bigint base-unit balance to a decimal string for comparison.
    if (balance !== null && n > Number(fromBaseUnits(balance))) {
      setError("Amount exceeds your available balance.");
      return;
    }
    // Strip non-digits first so spaces/dashes don't count toward the length.
    // Note: this only enforces "at least 10 digits" (the input's maxLength
    // caps it at 10); there is no bank-side account name/number resolution.
    if (accountNo.replace(/\D/g, "").length < 10) {
      setError("Enter a valid 10-digit account number.");
      return;
    }
    if (!bank) {
      setError("Select your bank.");
      return;
    }
    setStage("processing");
    // Simulate anchor settlement time.
    // NOTE: the timer is never cleared, so leaving the page mid-processing
    // triggers state updates on an unmounted component. Harmless in a demo,
    // but store the id and clear it in an effect cleanup for production.
    setTimeout(() => {
      // Time-based base-36 string: unique enough for a demo reference only.
      setRef(`PL-${Date.now().toString(36).toUpperCase()}`);
      setStage("done");
    }, 2200);
  }

  return (
    <div className="mx-auto max-w-lg space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Withdraw to Naira</h1>
        <p className="mt-1 text-sm text-slate-400">
          Convert your {config.tokenSymbol} to NGN and send it to your bank
          account.
        </p>
      </div>

      {/* Always visible so nobody mistakes the simulation for a real payout */}
      <Alert kind="info">
        Demo anchor: this simulates a licensed off-ramp (SEP-24). No real bank
        transfer occurs and no on-chain funds move.
      </Alert>

      {/* Three mutually exclusive views:
          1. no wallet -> connect prompt
          2. stage "done" -> success receipt
          3. otherwise -> the withdrawal form (also shown while "processing",
             with inputs disabled) */}
      {!address ? (
        <ConnectPrompt message="Connect your wallet to withdraw." />
      ) : stage === "done" ? (
        <div className="card space-y-4 text-center">
          <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-500/15 text-3xl">
            ✓
          </div>
          <div>
            <p className="text-xl font-bold">Withdrawal initiated</p>
            <p className="mt-1 text-sm text-slate-400">
              {/* Only the last 4 digits of the account are echoed back.
                  NOTE: `bank` is the raw code (e.g. "044"); the `bankName`
                  computed above is probably what should be shown here. */}
              ₦{naira.toLocaleString()} is on its way to your {bank} account
              ending {accountNo.slice(-4)}.
            </p>
          </div>
          <div className="rounded-lg bg-ink-900/60 p-3 text-sm">
            <span className="text-slate-500">Reference</span>{" "}
            <span className="font-mono">{ref}</span>
          </div>
          {/* Reset the form for another withdrawal. Does not refresh the
              balance, so "Available" may be stale until the page reloads. */}
          <button
            className="btn-ghost w-full"
            onClick={() => {
              setStage("form");
              setAmount("");
              setAccountNo("");
              setBank("");
            }}
          >
            Make another withdrawal
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="card space-y-4">
          {/* Spendable balance; "—" while loading or if the fetch failed */}
          <div className="flex items-center justify-between text-sm">
            <span className="text-slate-400">Available</span>
            <span className="font-semibold">
              {balance === null ? "—" : formatAmount(balance)}{" "}
              {config.tokenSymbol}
            </span>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="label" htmlFor="amt">
                Amount ({config.tokenSymbol})
              </label>
              {/* Fills the amount with the entire balance. Disabled until the
                  balance is known, and while processing. */}
              <button
                type="button"
                className="mb-1 text-xs font-medium text-brand-400 hover:text-brand-300 disabled:text-slate-600"
                disabled={balance === null || stage === "processing"}
                onClick={() =>
                  balance !== null && setAmount(fromBaseUnits(balance))
                }
              >
                Max
              </button>
            </div>
            <input
              id="amt"
              className="input"
              inputMode="decimal"
              placeholder="100.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              disabled={stage === "processing"}
            />
            {/* Live conversion preview at the fixed demo rate */}
            {naira > 0 && (
              <p className="mt-1.5 text-sm text-slate-400">
                You&apos;ll receive ≈{" "}
                <span className="font-semibold text-slate-200">
                  {formatNaira(naira)}
                </span>{" "}
                <span className="text-slate-500">
                  ({formatNaira(activeRate)}/{config.tokenSymbol})
                </span>
                {rateQuote?.stale && (
                  <span
                    className="ml-2 inline-flex items-center rounded bg-amber-500/15 px-1.5 py-0.5 text-xs font-medium text-amber-300"
                    title="Live exchange-rate providers were unreachable; showing last cached or reference rate."
                  >
                    Stale rate
                  </span>
                )}
              </p>
            )}
          </div>

          <div>
            <label className="label" htmlFor="bank">
              Bank
            </label>
            {/* Value is the bank code; see src/lib/banks.ts */}
            <BankSelect
              id="bank"
              value={bank}
              onChange={setBank}
              disabled={stage === "processing"}
            />
          </div>

          <div>
            <label className="label" htmlFor="acct">
              Account number
            </label>
            {/* Nigerian NUBAN account numbers are 10 digits. inputMode only
                brings up the numeric keypad; it doesn't block letters, which
                is why submit() strips non-digits before checking length. */}
            <input
              id="acct"
              className="input"
              inputMode="numeric"
              placeholder="0123456789"
              value={accountNo}
              onChange={(e) => setAccountNo(e.target.value)}
              maxLength={10}
              disabled={stage === "processing"}
            />
          </div>

          {error && <Alert kind="error">{error}</Alert>}

          {/* Locked while the simulated anchor call is in flight to prevent
              double submissions */}
          <button
            type="submit"
            disabled={stage === "processing"}
            className="btn-primary w-full"
          >
            {stage === "processing" ? (
              <>
                <Spinner /> Contacting anchor…
              </>
            ) : (
              "Withdraw to bank"
            )}
          </button>
        </form>
      )}
    </div>
  );
}
