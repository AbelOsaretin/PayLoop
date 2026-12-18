# Secret rotation and compromise runbook

Use this when a secret is exposed, or suspected to be. The server-side secrets
are listed in [`web/.env.example`](../../web/.env.example); public
`NEXT_PUBLIC_*` values in [`CONFIGURATION.md`](../CONFIGURATION.md) are not
secrets and need no rotation.

## First steps, for any secret

1. **Revoke first, investigate second.** An exposed value stays usable until it
   is revoked, even after the commit or log line is deleted.
2. If someone reported it, follow [SECURITY.md](../../SECURITY.md): keep the
   discussion in the private security advisory, not a public issue.
3. Record when it was exposed, where, and what it can do.

## `USDC_ISSUER_SECRET` (faucet, test USDC admin)

- **Detect:** unexpected mints or account operations for the issuer on
  stellar.expert (testnet); the key appearing in a repository or log.
- **Impact:** unlimited minting of test USDC and control of the issuer account.
- **Revoke and rotate:**
  1. Create and fund a new account:
     `stellar keys generate faucet-admin --network testnet --fund`
  2. Move the token contract's admin to it, signing with the old key. Do this
     quickly: whoever holds the old key can do the same.
     ```bash
     stellar contract invoke --id <TOKEN_ID> --source <old-key> --network testnet \
       -- set_admin --new_admin "$(stellar keys address faucet-admin)"
     ```
  3. Stop the old key issuing the classic asset by setting its master weight to
     0: `stellar tx new set-options --source <old-key> --master-weight 0
     --network testnet`. **This is permanent** and the issuer account can never
     be changed again. Skip it only if you accept that the old key can still
     issue the asset.
- **Redeploy:** set `USDC_ISSUER_SECRET` to the new secret in Vercel, redeploy.
- **Verify:** request from the faucet once; confirm a mint signed by the old key
  through `mint` now fails.
- **If the attacker changed the admin first:** the token cannot be recovered.
  Issue a new asset and redeploy the contract (the default token is immutable).

## `FEEDBACK_WEBHOOK_URL`

- **Detect:** spam in the destination channel.
- **Revoke:** delete the webhook in Slack, Discord or the automation tool.
- **Rotate:** create a new webhook, update the variable, redeploy.
- **Verify:** submit feedback once and check it arrives; the old URL returns an
  error.

## `UPSTASH_REDIS_REST_TOKEN` / `KV_REST_API_TOKEN`

- **Detect:** unexplained commands or keys, faucet limits being reset.
- **Revoke and rotate:** reset the database token in the Upstash or Vercel
  dashboard. This invalidates the old token.
- **Redeploy:** update the token (and URL if it changed), redeploy.
- **Verify:** two faucet requests for one wallet within an hour: the second
  returns 429. A request with the old token is rejected.

## `SENTRY_AUTH_TOKEN`

- **Detect:** unexpected releases or source map uploads in Sentry.
- **Revoke and rotate:** revoke it in Sentry's auth token settings and create a
  new one with the least scope that uploads source maps.
- **Redeploy:** update the variable, redeploy.
- **Verify:** the build log shows source maps uploading; the old token is gone
  from the list.

## Sentry DSN (`NEXT_PUBLIC_SENTRY_DSN`)

The DSN ships in the browser bundle, so it is not confidential. Rotate it only
if it is being abused to send junk events.

- **Detect:** a spike of events from unknown origins.
- **Revoke:** disable the old client key in Sentry project settings.
- **Rotate:** create a new key, update the variable, **rebuild** (the value is
  inlined at build time).
- **Verify:** a test error arrives under the new key.

## `VERCEL_TOKEN` (GitHub Actions secret)

`VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` are identifiers, not credentials.

- **Detect:** deployments you did not start, in Vercel's activity log.
- **Revoke:** delete the token in Vercel account settings.
- **Rotate:** create a token scoped to the project's team, update the repository
  secret.
- **Verify:** run the *Deploy (CD)* workflow manually. Review recent deployments
  and project environment variables; if any were read or changed, rotate every
  other secret above.

## Afterwards

Remove the secret from wherever it leaked, note what changed in the advisory and
disclose as described in [SECURITY.md](../../SECURITY.md).
