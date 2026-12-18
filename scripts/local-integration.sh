#!/usr/bin/env bash
# End-to-end check against a local Stellar network: deploy the built wasm with
# its constructor, then create and fund one invoice with a real token transfer.
#
# Needs Docker, Stellar CLI and jq. Run from anywhere:
#   bash scripts/local-integration.sh
# Set KEEP_NETWORK=1 to leave the container running afterwards.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CONTAINER=payloop-integration
NET=local
AMOUNT=125000000 # 12.5 USDC at 7 decimals

# Throwaway identities live in a temp dir, not in your CLI config.
export STELLAR_CONFIG_HOME="$(mktemp -d)"

cleanup() {
  rm -rf "$STELLAR_CONFIG_HOME"
  if [ "${KEEP_NETWORK:-0}" != "1" ]; then
    docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

assert_eq() {
  if [ "$1" != "$2" ]; then
    echo "FAIL: $3: expected '$2', got '$1'" >&2
    exit 1
  fi
  echo "ok: $3"
}

docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
docker run -d --name "$CONTAINER" -p 8000:8000 stellar/quickstart:latest --local >/dev/null

stellar keys generate deployer
echo "Waiting for the network and friendbot..."
for attempt in $(seq 1 60); do
  if stellar keys fund deployer --network "$NET" >/dev/null 2>&1; then break; fi
  if [ "$attempt" = 60 ]; then
    echo "FAIL: network did not become ready" >&2
    docker logs --tail 50 "$CONTAINER" >&2
    exit 1
  fi
  sleep 5
done

for name in issuer freelancer client; do
  stellar keys generate "$name" --network "$NET" --fund
done
DEPLOYER="$(stellar keys address deployer)"
ISSUER="$(stellar keys address issuer)"
FREELANCER="$(stellar keys address freelancer)"
CLIENT="$(stellar keys address client)"
ASSET="USDC:$ISSUER"

(cd "$ROOT/contracts" && stellar contract build --locked)

TOKEN="$(stellar contract asset deploy --asset "$ASSET" --source deployer --network "$NET")"
for name in freelancer client; do
  stellar tx new change-trust --source "$name" --line "$ASSET" --network "$NET" >/dev/null
done

token() {
  stellar contract invoke --id "$TOKEN" --source issuer --network "$NET" -- "$@"
}
token mint --to "$CLIENT" --amount "$AMOUNT" >/dev/null

CONTRACT="$(stellar contract deploy \
  --wasm "$ROOT/contracts/target/wasm32v1-none/release/payloop_invoice.wasm" \
  --source deployer --network "$NET" \
  -- --admin "$DEPLOYER" --payment_token "$TOKEN")"

invoice() {
  local source="$1"
  shift
  stellar contract invoke --id "$CONTRACT" --source "$source" --network "$NET" -- "$@"
}

ID="$(invoice freelancer create_invoice \
  --freelancer "$FREELANCER" --client "$CLIENT" \
  --amount "$AMOUNT" --description "Integration test" --due_date 0 | tr -d '"')"
assert_eq "$ID" 1 "first invoice id"
assert_eq "$(invoice deployer get_invoice --invoice_id "$ID" | jq -r .status)" 0 "status is Pending"

invoice client fund_invoice --invoice_id "$ID" >/dev/null

assert_eq "$(invoice deployer get_invoice --invoice_id "$ID" | jq -r .status)" 1 "status is Paid"
assert_eq "$(token balance --id "$FREELANCER" | tr -d '"')" "$AMOUNT" "freelancer received the amount"
assert_eq "$(token balance --id "$CLIENT" | tr -d '"')" 0 "client was debited"
echo "Integration test passed."
