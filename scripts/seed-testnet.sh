#!/usr/bin/env bash
# Seed Stellar Testnet with a funded freelancer/client pair and a handful of
# sample invoices in Pending, Paid and Overdue states, so new contributors
# have data to develop the web UI against without building the full flow
# by hand (issue #322).
#
# Idempotent: re-running reuses existing local identities (`stellar keys
# generate` is a no-op if the name already exists) and always creates a
# *new* set of invoices, so running it twice just adds more sample data
# rather than failing or duplicating state incorrectly.
#
# Refuses to run against anything but testnet, since it mints test funds and
# authorizes contract calls that would be real money on mainnet.
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
manifest_path="${1:-$repository_root/contracts/deployment.testnet.json}"

network="testnet"

# ---------------------------------------------------------------------------
# Safety: refuse anything but testnet.
# ---------------------------------------------------------------------------
if [[ "${STELLAR_NETWORK:-testnet}" != "testnet" ]]; then
  echo "This script only seeds Testnet. STELLAR_NETWORK is set to '${STELLAR_NETWORK:-}'." >&2
  echo "Unset STELLAR_NETWORK or set it to 'testnet' and try again." >&2
  exit 2
fi

if ! command -v stellar >/dev/null 2>&1; then
  echo "The Stellar CLI is required. Install it: https://developers.stellar.org/docs/tools/cli" >&2
  exit 2
fi

if [[ ! -f "$manifest_path" ]]; then
  echo "Deployment manifest not found: $manifest_path" >&2
  exit 2
fi

read_manifest_field() {
  sed -nE "s/^[[:space:]]*\"$1\"[[:space:]]*:[[:space:]]*\"([^\"]*)\"[,]?\$/\1/p" "$manifest_path" | head -n 1
}

contract_id="$(read_manifest_field contractId)"
token_id="$(read_manifest_field tokenId)"
token_symbol="$(read_manifest_field tokenSymbol)"
usdc_issuer="$(read_manifest_field usdcIssuer)"

for field_name in contract_id token_id token_symbol usdc_issuer; do
  if [[ -z "${!field_name}" ]]; then
    echo "Could not read a non-empty value from $manifest_path for: $field_name" >&2
    exit 2
  fi
done

echo "Seeding against:"
echo "  network:     $network"
echo "  contract:    $contract_id"
echo "  token:       $token_symbol ($token_id)"
echo

# ---------------------------------------------------------------------------
# Identities. Re-running reuses the same local "seed-freelancer"/"seed-client"
# identities instead of generating new ones each time, so their test-USDC
# trustlines and balances persist across runs instead of being abandoned.
# ---------------------------------------------------------------------------
echo "==> Creating/funding local identities"
generate_and_fund_if_missing() {
  local identity_name="$1"
  if stellar keys address "$identity_name" >/dev/null 2>&1; then
    echo "  $identity_name already exists, reusing it"
  else
    stellar keys generate "$identity_name" --network "$network" --fund
  fi
}
generate_and_fund_if_missing seed-freelancer
generate_and_fund_if_missing seed-client

freelancer_address="$(stellar keys address seed-freelancer)"
client_address="$(stellar keys address seed-client)"

echo "  freelancer: $freelancer_address"
echo "  client:     $client_address"
echo

# ---------------------------------------------------------------------------
# Trustlines + test USDC. The client needs a trustline and a balance to be
# able to pay an invoice; the freelancer only needs a trustline to receive
# payment. $USDC_ISSUER_SECRET is never printed or committed; it must be
# exported by the caller (see CONTRIBUTING.md), and is read only to sign the
# mint payment below.
# ---------------------------------------------------------------------------
echo "==> Enabling the $token_symbol trustline for both identities"
stellar tx new change-trust \
  --source-account seed-freelancer \
  --network "$network" \
  --line "$token_symbol:$usdc_issuer" \
  --limit 1000000000000 >/dev/null

stellar tx new change-trust \
  --source-account seed-client \
  --network "$network" \
  --line "$token_symbol:$usdc_issuer" \
  --limit 1000000000000 >/dev/null

if [[ -n "${USDC_ISSUER_SECRET:-}" ]]; then
  echo "==> Minting 500 test $token_symbol to the client"
  stellar tx new payment \
    --source-account "$USDC_ISSUER_SECRET" \
    --network "$network" \
    --destination "$client_address" \
    --asset "$token_symbol:$usdc_issuer" \
    --amount 5000000000 >/dev/null
else
  echo "==> Skipping test-USDC mint: USDC_ISSUER_SECRET is not set."
  echo "    The client needs a $token_symbol balance to pay the sample invoices below."
  echo "    Export USDC_ISSUER_SECRET (the issuer's secret key, never committed) and re-run,"
  echo "    or fund the client manually before testing payment."
fi
echo

# ---------------------------------------------------------------------------
# Sample invoices: one left Pending, one Paid, one Overdue (Pending with a
# due_date already in the past -- the contract has no separate Overdue
# status; overdue is derived client-side from status + due_date, matching
# web/lib/invoice-helpers.ts::isOverdue).
# ---------------------------------------------------------------------------
now_seconds="$(date +%s)"
future_due_date=$((now_seconds + 7 * 24 * 60 * 60))   # 7 days from now
past_due_date=$((now_seconds - 3 * 24 * 60 * 60))     # 3 days ago

create_invoice() {
  local description="$1"
  local amount="$2"
  local due_date="$3"

  stellar contract invoke \
    --id "$contract_id" \
    --source-account seed-freelancer \
    --network "$network" \
    -- create_invoice \
    --freelancer "$freelancer_address" \
    --client "$client_address" \
    --amount "$amount" \
    --description "$description" \
    --due_date "$due_date"
}

echo "==> Creating a Pending invoice (due in 7 days)"
pending_id="$(create_invoice "Website design - pending" 1000000000 "$future_due_date")"
echo "  invoice id: $pending_id"

echo "==> Creating an invoice to mark Paid"
paid_id="$(create_invoice "Logo design - paid" 500000000 "$future_due_date")"
echo "  invoice id: $paid_id"

echo "==> Creating an Overdue invoice (due 3 days ago, left unpaid)"
overdue_id="$(create_invoice "Copywriting - overdue" 250000000 "$past_due_date")"
echo "  invoice id: $overdue_id"
echo

if [[ -n "${USDC_ISSUER_SECRET:-}" ]]; then
  echo "==> Paying invoice $paid_id as the client"
  stellar contract invoke \
    --id "$contract_id" \
    --source-account seed-client \
    --network "$network" \
    -- fund_invoice \
    --invoice_id "$paid_id" >/dev/null
  echo "  invoice $paid_id is now Paid"
else
  echo "==> Skipping the Paid-invoice payment: USDC_ISSUER_SECRET was not set,"
  echo "    so the client has no $token_symbol balance to pay with. Invoice $paid_id"
  echo "    stays Pending until you fund the client and pay it manually:"
  echo "      stellar contract invoke --id $contract_id --source-account seed-client \\"
  echo "        --network $network -- fund_invoice --invoice_id $paid_id"
fi
echo

cat <<SUMMARY
Done. Sample invoices on testnet contract $contract_id:
  Pending:  $pending_id (due $(date -r "$future_due_date" 2>/dev/null || date -d "@$future_due_date"))
  Paid:     $paid_id (target state; see note above if USDC_ISSUER_SECRET was unset)
  Overdue:  $overdue_id (was due $(date -r "$past_due_date" 2>/dev/null || date -d "@$past_due_date"))

Freelancer: $freelancer_address
Client:     $client_address

Import either identity's secret into Freighter (Settings -> Network -> Test Net)
to view these invoices in the app:
  stellar keys show seed-freelancer
  stellar keys show seed-client
SUMMARY
