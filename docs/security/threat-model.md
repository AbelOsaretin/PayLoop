# Threat model

Scope: the invoice contract, web app, API routes, wallet integration, faucet and
CI, as deployed on Stellar testnet. See also [`SECURITY.md`](../../SECURITY.md),
[`AUDIT.md`](../../AUDIT.md), the [ADRs](../adr/README.md) and
[`headers.md`](headers.md).

## Assets

| Asset | Why it matters |
| --- | --- |
| Payer funds (tokens and XLM) | a wrong or forged transaction moves money |
| Invoice records on chain | proof of work billed and paid |
| Faucet issuer key | mints the default token |
| Deployment and CI credentials | control what users are served |
| User data in browser storage and feedback | wallet addresses, free text |

## Trust boundaries

1. **Browser to wallet:** the app builds transactions; only the wallet signs.
2. **Browser to RPC and Horizon:** responses are trusted for display and
   simulation.
3. **Browser to API routes:** unauthenticated public input.
4. **API routes to secrets:** the faucet holds the issuer key.
5. **Anyone to the contract:** callable directly, without the web app.
6. **Contributors to CI and production:** merged code is deployed.

## STRIDE

| Area | Category | Threat | Current mitigation | Open risk and tracking |
| --- | --- | --- | --- | --- |
| Contract | Spoofing | acting as another freelancer or client | `require_auth` on create and fund, covered by `MockAuth` tests | restricting payers: [#242](https://github.com/Yormee-103/PayLoop/issues/242) |
| Contract | Tampering | hostile token re-enters or misbehaves on transfer | token allowlist | state ordering and hostile-token test [#244](https://github.com/Yormee-103/PayLoop/issues/244); validate tokens [#241](https://github.com/Yormee-103/PayLoop/issues/241) |
| Contract | Information disclosure | invoice descriptions are public | none in the contract | warn users [#253](https://github.com/Yormee-103/PayLoop/issues/253) |
| Contract | Denial of service | unsolicited invoices bloat a client's history | the freelancer pays fees | [#250](https://github.com/Yormee-103/PayLoop/issues/250), [#251](https://github.com/Yormee-103/PayLoop/issues/251), [#236](https://github.com/Yormee-103/PayLoop/issues/236) |
| Web app | Tampering | injected script alters a transaction | security headers, CSP report-only by default | [#286](https://github.com/Yormee-103/PayLoop/issues/286), [#287](https://github.com/Yormee-103/PayLoop/issues/287) |
| Web app | Spoofing | phishing link to a look-alike invoice | pay page shows on-chain details | confirmation summary [#276](https://github.com/Yormee-103/PayLoop/issues/276) |
| API routes | Spoofing | cross-site requests from another origin | none on `main` | origin check [#298](https://github.com/Yormee-103/PayLoop/issues/298) |
| API routes | Denial of service | oversized or flooding requests | feedback size cap and rate limit; faucet rate limit | faucet body checks [#299](https://github.com/Yormee-103/PayLoop/issues/299) |
| Wallet | Tampering | the signed transaction differs from what was shown | wallet shows the transaction before signing | verify before sending to the wallet [#293](https://github.com/Yormee-103/PayLoop/issues/293) |
| Wallet | Repudiation | unclear whether a payment was sent | transaction hash known before submission; timeouts reported as unconfirmed | recovery [#259](https://github.com/Yormee-103/PayLoop/issues/259) |
| Faucet | Elevation of privilege | issuer key leaks | server-only variable, testnet-only guard | [rotation runbook](secret-rotation.md) |
| Faucet | Denial of service | bots drain the daily allowance | per-IP and per-wallet limits, shared store optional | bot protection [#294](https://github.com/Yormee-103/PayLoop/issues/294) |
| CI | Tampering | compromised action or dependency | minimal `permissions`, lockfile with `npm ci` | [#289](https://github.com/Yormee-103/PayLoop/issues/289), [#297](https://github.com/Yormee-103/PayLoop/issues/297), [#292](https://github.com/Yormee-103/PayLoop/issues/292), [#288](https://github.com/Yormee-103/PayLoop/issues/288) |
| CI | Information disclosure | a secret is committed | `.env*` ignored | secret scanning [#291](https://github.com/Yormee-103/PayLoop/issues/291); static analysis [#290](https://github.com/Yormee-103/PayLoop/issues/290) |

## Open risks to settle before mainnet

The mainnet checklist was tracked in [#31](https://github.com/Yormee-103/PayLoop/issues/31). At minimum: remove or gate the faucet, enforce
the full CSP (`CSP_ENFORCE=true`), and commission an independent contract review.

Update this file when a tracked item lands or a new trust boundary is added.
