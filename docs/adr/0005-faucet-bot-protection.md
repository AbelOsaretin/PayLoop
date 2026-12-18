# ADR 0005: Faucet bot protection with Cloudflare Turnstile

- Status: Accepted
- Date: 2026-12-17
- Issues: #294

## Context

The testnet faucet in `/api/faucet` mints demo USDC from a server-held issuer
key. Per-IP and per-wallet rate limits exist, but a distributed script can
rotate both IPs and wallet addresses and still drain the issuer account. The
rate limiter alone cannot tell a human demo user from a script. We need a
challenge that is cheap for legitimate users and expensive for automated
drains, with the token checked on the server before any mint is submitted.

## Decision

Use **Cloudflare Turnstile** in managed mode, verified server-side through the
`siteverify` API before the faucet checks rate limits or builds a mint
transaction.

The browser renders a Turnstile widget (`web/components/FaucetButton.tsx`)
using the public `NEXT_PUBLIC_TURNSTILE_SITE_KEY`. The resulting token is sent
with the faucet request. The route calls
`verifyTurnstileToken` (`web/lib/turnstile.ts`), which posts the token and the
server-only `TURNSTILE_SECRET_KEY` to Cloudflare. A mint is attempted only when
Cloudflare reports `success: true` and the token hostname is in
`TURNSTILE_ALLOWED_HOSTNAME` when that variable is set. Tokens are single-use as
enforced by Cloudflare; the app does not need its own replay cache.

Both keys must be configured for the faucet to operate. If the secret is
missing the route returns 503, matching the existing behavior for a missing
issuer secret.

## Alternatives considered

### Proof of work (rejected)

A client-side PoW challenge needs no third party, but it is a poor fit here:

- The threat is distributed scripts, and a botnet has abundant CPU. Raising
  difficulty punishes legitimate users on phones while barely slowing an
  attacker with many machines.
- It drains battery and adds latency to a demo flow whose whole purpose is a
  quick, frictionless test balance.
- It proves that work was done, not that a person is present, so it does not
  address faucet abuse by coordinated human farmers either.

### Cloudflare Turnstile (chosen)

- Free for this use case and non-interactive in managed mode for most visitors.
- Single-use tokens and server-side verification remove the client from the
  trust boundary.
- Privacy-friendly for demo users: no cookies or cross-site tracking.
- Cost is an external dependency on Cloudflare's availability and the need to
  provision keys. A siteverify outage fails closed with 503, so no funds are
  minted while verification is unavailable.

## Consequences

- A Cloudflare account and a Turnstile widget are required to run the faucet.
- The faucet fails closed when the token is missing, invalid, or unverifiable.
- IP and wallet rate limits remain as a second layer; bot protection does not
  replace them.
- The issuer key is still only read on the server and is never sent to the
  browser.
