"use client";

import { useEffect, useRef, useState } from "react";
import { useWallet } from "@/components/WalletProvider";
import { ConnectPrompt } from "@/components/ConnectPrompt";
import { Alert, Spinner } from "@/components/ui";
import { getTokenBalance } from "@/lib/contract";
import { formatAmount, formatNaira, fromBaseUnits } from "@/lib/format";
import { bankByCode } from "@/lib/banks";
import { BankSelect } from "@/components/BankSelect";
import { config, NGN_PER_USDC } from "@/lib/config";
import { getExchangeRate, type RateQuote } from "@/lib/exchange-rates";

import {
  getSafeLocalStorageItem,
  removeSafeLocalStorageItem,
  setSafeLocalStorageItem,
} from "@/lib/safe-storage";
import {
  MOCK_SETTLEMENT_MS,
  isNuban,
  maskAccount,
  rememberAccount,
  settleMockWithdrawals,
  updateWithdrawalHistory,
  type SavedAccount,
  type WithdrawalAttempt,
} from "@/lib/withdrawal-data";

function loadList<T>(key: string): T[] {
  try {
    const value: unknown = JSON.parse(getSafeLocalStorageItem(key) ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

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
  return <WithdrawalForm key={address ?? "disconnected"} address={address} />;
}

function WithdrawalForm({ address }: { address: string | null }) {
  const scope = `payloop.withdraw.${config.network}.${address}`;
  const historyKey = `${scope}.history`;
  const accountsKey = `${scope}.accounts`;
  const [history, setHistory] = useState<WithdrawalAttempt[]>([]);
  const [accounts, setAccounts] = useState<SavedAccount[]>([]);
  const [saved, setSaved] = useState(false);
  const [accountStorageError, setAccountStorageError] = useState("");
  const pending = useRef(false);
  useEffect(() => {
    if (!address) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function refreshHistory() {
      clearTimeout(timer);
      const stored = loadList<WithdrawalAttempt>(historyKey).slice(0, 20);
      const now = Date.now();
      const settled = settleMockWithdrawals(stored, now);
      if (settled !== stored)
        setSafeLocalStorageItem(historyKey, JSON.stringify(settled));
      setHistory(settled);
      const due = Math.min(
        ...settled
          .filter(({ status }) => status === "processing")
          .map(({ time }) => time + MOCK_SETTLEMENT_MS),
      );
      if (Number.isFinite(due))
        timer = setTimeout(refreshHistory, Math.max(0, due - now));
    }
    function refreshAccounts() {
      setAccounts(
        loadList<SavedAccount>(accountsKey).filter(
          (account) =>
            account &&
            bankByCode(account.bank) &&
            isNuban(account.bank, account.number),
        ),
      );
    }
    refreshHistory();
    refreshAccounts();
    function sync(event: StorageEvent) {
      if (!event.key || event.key === historyKey) refreshHistory();
      if (!event.key || event.key === accountsKey) refreshAccounts();
    }
    window.addEventListener("storage", sync);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("storage", sync);
    };
  }, [address, accountsKey, historyKey]);

  function storeAccounts(next: SavedAccount[]) {
    const value = next.length ? JSON.stringify(next) : null;
    if (value !== null) setSafeLocalStorageItem(accountsKey, value);
    else removeSafeLocalStorageItem(accountsKey);
    const stored = getSafeLocalStorageItem(accountsKey) === value;
    setAccountStorageError(
      stored ? "" : "Could not update saved accounts in this browser.",
    );
    if (stored) setAccounts(next);
    return stored;
  }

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
  function clearHistory() {
    removeSafeLocalStorageItem(historyKey);
    setHistory(updateWithdrawalHistory(history, { type: "clear" }));
  }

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
    if (!bankName) {
      setError("Select your bank.");
      return;
    }
    if (!isNuban(bank, accountNo)) {
      setError("Enter a valid 10-digit NUBAN for the selected bank.");
      return;
    }
    if (pending.current) return;
    pending.current = true;
    setSaved(false);
    const id = crypto.randomUUID();
    const attempt: WithdrawalAttempt = {
      id,
      amount: String(n),
      bank,
      time: Date.now(),
      token: config.tokenSymbol,
      status: "processing",
    };
    const started = updateWithdrawalHistory(
      getSafeLocalStorageItem(historyKey) === null
        ? history
        : loadList<WithdrawalAttempt>(historyKey),
      { type: "start", attempt },
    );
    setSafeLocalStorageItem(historyKey, JSON.stringify(started));
    setHistory(started);
    setStage("processing");

    // Allow the simulated settlement to finish even if the user changes pages.
    setTimeout(() => {
      const current = loadList<WithdrawalAttempt>(historyKey);
      const settled = updateWithdrawalHistory(current, {
        type: "status",
        id,
        status: "succeeded",
      });
      if (settled.some((item) => item.id === id)) {
        setSafeLocalStorageItem(historyKey, JSON.stringify(settled));
      }
      setHistory((previous) =>
        updateWithdrawalHistory(previous, {
          type: "status",
          id,
          status: "succeeded",
        }),
      );
      setRef(`PL-${id.slice(0, 8).toUpperCase()}`);
      setStage("done");
      pending.current = false;
    }, MOCK_SETTLEMENT_MS);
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
              {formatNaira(naira)} simulated payout to {bankName}, account
              ending {accountNo.slice(-4)}.
            </p>
          </div>
          <div className="rounded-lg bg-ink-900/60 p-3 text-sm">
            <span className="text-slate-500">Reference</span>{" "}
            <span className="font-mono">{ref}</span>
          </div>
          <button
            type="button"
            className="btn-ghost w-full"
            disabled={saved}
            onClick={() => {
              setSaved(
                storeAccounts(
                  rememberAccount(loadList<SavedAccount>(accountsKey), {
                    bank,
                    number: accountNo,
                  }),
                ),
              );
            }}
          >
            {saved ? "Account saved" : "Save this account on this device"}
          </button>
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

          {accounts.length > 0 && (
            <fieldset disabled={stage === "processing"} className="space-y-2">
              <legend className="label">Recent bank accounts</legend>
              {accounts.map((account) => (
                <div
                  key={`${account.bank}:${account.number}`}
                  className="flex flex-wrap justify-between gap-2"
                >
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => {
                      if (
                        !bankByCode(account.bank) ||
                        !isNuban(account.bank, account.number)
                      ) {
                        setError(
                          "This saved account no longer passes the NUBAN check.",
                        );
                        return;
                      }
                      setError(null);
                      setBank(account.bank);
                      setAccountNo(account.number);
                    }}
                  >
                    {bankByCode(account.bank)?.name}{" "}
                    {maskAccount(account.number)}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    aria-label={`Remove ${bankByCode(account.bank)?.name} account ending ${account.number.slice(-4)}`}
                    onClick={() =>
                      storeAccounts(accounts.filter((item) => item !== account))
                    }
                  >
                    Remove
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="btn-ghost"
                onClick={() => storeAccounts([])}
              >
                Clear all saved accounts
              </button>
            </fieldset>
          )}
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
            <input
              id="acct"
              className="input"
              inputMode="numeric"
              placeholder="10-digit account number"
              value={accountNo}
              onChange={(e) => setAccountNo(e.target.value.replace(/\D/g, ""))}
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
      {accountStorageError && <Alert kind="error">{accountStorageError}</Alert>}
      {address && (
        <section className="card space-y-3" aria-label="Withdrawal history">
          <h2 className="font-semibold">Withdrawal history</h2>
          {history.length ? (
            <ul className="space-y-2 text-sm">
              {history.map((attempt) => (
                <li
                  key={attempt.id}
                  className="flex flex-wrap justify-between gap-x-2"
                >
                  <span>
                    {attempt.amount} {attempt.token} ·{" "}
                    {bankByCode(attempt.bank)?.name ?? attempt.bank}
                  </span>
                  <span className="capitalize">{attempt.status}</span>
                  <time
                    dateTime={new Date(attempt.time).toISOString()}
                    className="w-full text-xs text-slate-400"
                  >
                    {new Date(attempt.time).toLocaleString()}
                  </time>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-400">
              No withdrawal attempts on this device.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              className="btn-ghost"
              disabled={!history.length}
              onClick={clearHistory}
            >
              Clear history
            </button>
            <button
              className="btn-ghost"
              onClick={() => {
                clearHistory();
                storeAccounts([]);
                setSaved(false);
                if (stage === "form") setAccountNo("");
              }}
            >
              Clear local data
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
