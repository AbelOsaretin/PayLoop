# Troubleshooting

Each entry lists what you see, why it happens and what to do. Error texts come
from `web/lib/errors.ts`, `web/lib/faucet.ts` and the contract error codes.

## Wallet and account

### "The receiving wallet hasn't enabled this token yet"

- **Cause:** the wallet has no trustline for USDC.
- **Fix:** that wallet opens the Dashboard, clicks **Enable USDC** and approves.

### "Switch Freighter to Testnet" banner, or "wrong network"

- **Cause:** the wallet is on a different network from the app. Create and Pay
  stay disabled until they match.
- **Fix:** in Freighter, open Settings, then Network, and pick **Test Net**.

### "Your wallet account isn't active on this network yet"

- **Cause:** the address has never received XLM on this network.
- **Fix:** fund it with Friendbot, then retry.

### "Your wallet doesn't have enough XLM to cover the network fee"

- **Cause:** the fee is paid in XLM, separately from the USDC amount.
- **Fix:** add test XLM with Friendbot.

### "We couldn't reach your wallet"

- **Cause:** the wallet extension is locked, not installed or not responding.
- **Fix:** install or unlock it, then reload the page.

### "You declined the request in your wallet"

- **Cause:** the signature request was rejected or closed. Nothing was sent.
- **Fix:** try again and approve.

## Payments

### "Your wallet doesn't hold enough of this token" (contract error #8)

- **Cause:** the payer's token balance is lower than the invoice amount.
- **Fix:** get test USDC from the Dashboard faucet, then pay again.

### "This invoice has already been paid" (contract error #4)

- **Cause:** the invoice is already Paid, possibly by an earlier attempt that
  confirmed late.
- **Fix:** nothing to pay. Check the explorer for the payment transaction.

### "This token isn't accepted for invoices" (contract error #9)

- **Cause:** the token is not on the contract's allowlist.
- **Fix:** choose another token, or have the admin call `add_allowed_token`.

### "Your transaction was sent, but we haven't been able to confirm it yet"

- **Cause:** the RPC node did not report a result before the timeout. The
  transaction may still succeed.
- **Fix:** check the hash on the explorer **before** retrying, so you do not pay
  twice.

## Network and tooling

### "We couldn't reach the network" or "The network is busy"

- **Cause:** RPC or Horizon is unreachable, timing out or returned
  `TRY_AGAIN_LATER`. Nothing was sent.
- **Fix:** check your connection and `NEXT_PUBLIC_RPC_URL`, wait, then retry.
  `GET /api/health` shows whether RPC and the contract respond.

### "Bad union switch"

- **Cause:** `@stellar/stellar-sdk` does not match the network's protocol
  version.
- **Fix:** follow "Upgrading the Stellar SDK" in
  [`web/README.md`](../web/README.md). Keep the version pinned exactly.

### Faucet says this wallet must enable USDC (HTTP 409)

- **Cause:** the faucet checks for a trustline before minting.
- **Fix:** click **Enable USDC**, then request funds again.

### "Faucet already dispensed to this wallet recently" (HTTP 429)

- **Cause:** the faucet limits mints per wallet and per IP, per hour.
- **Fix:** wait for the time shown before retrying.

### `npm ci` fails: package.json and package-lock.json are not in sync

- **Cause:** a dependency changed without the lockfile being regenerated.
- **Fix:** run `npm install` in `web/` and commit `package-lock.json`.

## Still stuck?

Open an issue with the exact error text and, if a transaction was sent, its
hash. See [CONTRIBUTING.md](../CONTRIBUTING.md).
