# ADR 0005: Passkey / smart-account wallet support (Spike)

- **Status**: Proposed (Spike complete — awaiting maintainer discussion before production rollout)
- **Issue**: #357
- **Prototype**: [`web/lib/wallet/passkey-prototype.ts`](../../web/lib/wallet/passkey-prototype.ts)

## Context

Installing Freighter, saving a 12-word recovery phrase, funding an account with XLM for gas, and creating a USDC trustline is the single biggest drop-off for non-crypto clients paying a PayLoop invoice.

Stellar Protocol 21+ (CAP-0051) added native `secp256r1` (`P-256`) signature verification to the Soroban host, making WebAuthn passkeys (Face ID, Touch ID, Windows Hello, YubiKey) first-class signers for Soroban **smart accounts** (`C...` contract addresses implementing `__check_auth`).

This spike evaluates the current Stellar passkey/smart-account ecosystem, prototypes signing PayLoop's `fund_invoice` call with a WebAuthn passkey, identifies risks and required changes, and makes a go/no-go recommendation.

## Research Findings

### 1. Current Stellar smart-account / passkey options

| Option | Architecture | Pros | Cons / Trade-offs |
| --- | --- | --- | --- |
| **Passkey Kit (`passkey-kit` / `smart-wallet`)** | Factory-deployed Soroban `C...` account contract with `secp256r1` `__check_auth`, paired with **Launchtube** for fee sponsorship. | Battle-tested on Stellar testnet/mainnet; handles WebAuthn DER-to-compact low-S conversion, counterfactual `C...` deployment, and multi-signer policies out of the box. | Couples UX to a third-party relayer (Launchtube) unless self-hosted; SDK API has evolved rapidly across Soroban protocol upgrades. |
| **OpenZeppelin Stellar Smart Accounts** | Audited modular Soroban smart-account contracts (`Account`, WebAuthn/secp256r1 verifier, policy modules, session keys). | High audit pedigree, modular recovery/guardian patterns, long-term ecosystem standard. | Requires more frontend glue (relayer + bundler/sponsor endpoint) than `passkey-kit`. |
| **Freighter / Classic `G...` accounts (status quo)** | Browser extension signing ed25519 classic transactions. | Zero relayer infrastructure; user pays own XLM fees; full wallet portability. | High onboarding friction (extension install, seed phrase, XLM reserve, classic trustline). |

### 2. Compatibility with PayLoop's existing invoice contract

- **Good news — no contract redeploy is required for basic `C...` support**:
  - `Invoice.client` and `Invoice.freelancer` are Soroban `Address` values, which already represent both classic `G...` accounts and smart-account `C...` contracts.
  - `fund_invoice` calls `invoice.client.require_auth()` and `token_client.transfer(&invoice.client, &invoice.freelancer, &invoice.amount)`. Soroban's authorization framework automatically invokes `__check_auth` on a `C...` client address for both the top-level `fund_invoice` invocation and the nested `token.transfer` sub-invocation in a **single** passkey prompt.
  - **No classic trustline needed for `C...` smart accounts**: Stellar Asset Contracts (SACs) hold balances for `C...` contract addresses in Soroban persistent storage without requiring a classic `changeTrust` operation or XLM base reserve.
- **Important constraint**:
  - A `C...` smart account **cannot** be the classic outer transaction `sourceAccount` and cannot pay XLM network fees directly. A **fee-sponsoring relayer** (Launchtube or a PayLoop `/api/sponsor` endpoint) must wrap, fee-bump, and submit the transaction.

### 3. Prototype summary

The prototype in [`web/lib/wallet/passkey-prototype.ts`](../../web/lib/wallet/passkey-prototype.ts) demonstrates the complete client-side signing flow with zero new runtime dependencies:

1. `registerPasskeyPrototype`: creates a WebAuthn ES256 (`-7`) credential and extracts the 65-byte uncompressed `secp256r1` public key.
2. `prototypeSignFundInvoiceWithPasskey`: builds `fund_invoice(invoice_id)`, simulates via Soroban RPC to obtain the `SorobanAuthorizationEntry` tree (covering `fund_invoice` + nested `token.transfer`), computes the `HashIdPreimageSorobanAuthorization` digest, signs it with WebAuthn (`derSignatureToCompactLowS` normalizes to low-S 64-byte compact format for CAP-0051), attaches the signature `ScVal`, and returns the relayer-ready transaction XDR.

## Risks

1. **Fee sponsorship & abuse**: Sponsoring XLM fees for smart-account payments requires a funded relayer account (or Launchtube credits) plus strict rate limiting and allowlisting (sponsoring only `fund_invoice` / smart-account deploy calls on PayLoop's contract ID) to prevent fee-drain attacks.
2. **Account recovery & device loss**: Single-device passkeys without synced iCloud/Google Password Manager or a secondary recovery signer can lock a user out of funds held in their `C...` smart account.
3. **Browser & platform fragmentation**: Older browsers, embedded webviews (e.g. in-app Telegram/Instagram browsers), and some Linux desktop setups have inconsistent WebAuthn/PRF support. Freighter must remain a first-class fallback.
4. **Funding the smart account with USDC**: A passkey removes extension + trustline friction, but the client still needs USDC in their `C...` address (via an on-ramp, testnet faucet, or transfer from an exchange/wallet). Some centralized exchanges do not yet support withdrawing USDC directly to `C...` contract addresses.
5. **Storage TTL / rent**: Smart-account contract instances and SAC balances live in Soroban persistent storage and can archive if unused; the relayer/frontend must handle automatic footprint restoration (`restoreFootprint`).

## Required Changes (if approved)

### Contract changes
- **v1 Invoice Contract**: **None required** for `C...` smart-account compatibility (`Address` and SAC `transfer` already work with `C...` addresses).
- **Optional future enhancement (v2)**: Add a `fund_invoice_as_payer(invoice_id, payer)` entrypoint if we want a client who received an invoice addressed to a `G...` account (or blank/any payer) to pay from a freshly created `C...` passkey smart account without re-issuing the invoice. (Requires a separate ADR and new contract deployment per ADR 0004.)

### Web / Backend changes
1. **Wallet abstraction (`web/lib/wallet/`)**: Refactor `web/lib/wallet.ts` callers (`WalletContext`, `PayClient`, `CreatePage`, `contract.ts`) to consume a provider-agnostic `WalletAdapter` (`"freighter" | "passkey"`).
2. **Smart-account SDK integration**: Adopt either OpenZeppelin Stellar Smart Accounts or `passkey-kit` behind `NEXT_PUBLIC_ENABLE_PASSKEY_WALLET`.
3. **Fee-sponsoring relayer (`web/app/api/sponsor/route.ts` or Launchtube)**: Add a strictly scoped, rate-limited sponsor endpoint that verifies the inner operation targets only `config.contractId::fund_invoice` (or smart-account deployment) before signing as fee-source and submitting.
4. **Trustline check bypass for `C...` addresses**: Update `hasTokenTrustline` / `PayClient.tsx` to skip classic Horizon `loadAccount` / `changeTrust` prompts when the connected address starts with `C`.
5. **Faucet support for `C...` addresses**: Verify `/api/faucet` minting directly to `C...` addresses (already supported by `Address.fromString` + SAC `mint`).
6. **Recovery & export UX**: Prompt users to add a backup passkey or classic `G...` guardian signer before holding meaningful balances.

## Decision / Recommendation

**Recommendation: Conditional Go (Phased Rollout)**

- **Phase 1 (Testnet beta, feature-flagged)**: Proceed with passkey smart-account support for **client-side `fund_invoice` on testnet** behind `NEXT_PUBLIC_ENABLE_PASSKEY_WALLET`, using Freighter as the default/fallback. No invoice contract redeploy is needed.
- **Phase 2 (Mainnet readiness gate)**: Do **not** enable on mainnet until maintainers agree on:
  1. Smart-account contract vendor (OpenZeppelin vs `passkey-kit`) and audit posture.
  2. Fee-sponsorship budget, relayer architecture (Launchtube vs self-hosted `/api/sponsor`), and abuse controls.
  3. Account recovery UX (multi-passkey / guardian signer) and on-ramp flow for funding `C...` addresses with USDC.
  4. Whether `fund_invoice_as_payer` is needed in a future v2 contract deployment so invoices addressed to a `G...` address can be settled from a `C...` passkey wallet.

## Consequences

- Non-crypto testnet demo clients can pay invoices with biometrics in seconds without installing Freighter or establishing a classic trustline.
- Existing Freighter users and the deployed v1 invoice contract remain 100% unaffected.
- Production/mainnet exposure is gated behind explicit maintainer sign-off on sponsorship and recovery.
